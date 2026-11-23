// Speaking an answer aloud through the cluster router's /v1/audio/speech (cluster-build#19): the
// Markdown becomes plain sentences, sent a few at a time so the first one plays while the rest are
// made.

import { trimBaseUrl, withAuth } from './chatApi.js';

/** Longest piece sent in one request; the router accepts up to 1500 characters. */
export const CHUNK_CHARS = 400;

/**
 * The words of a Markdown answer, as they would be read aloud: code blocks and tables are left
 * out (and said to be), links and images keep their text, and the Markdown marks go.
 */
export function speechText(markdown) {
  return (markdown || '')
    .replace(/```[\s\S]*?(```|$)/g, ' (code omitted.) ')
    .replace(/^\s*\|.*\|\s*$/gm, ' ')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+[.)])\s+/gm, '')
    .replace(/(\*\*|__|\*|_|~~)(\S(?:.*?\S)?)\1/g, '$2')
    .replace(/^\s*([-*_]\s*){3,}$/gm, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * The text in pieces of whole sentences, each at most {@code max} characters; a longer sentence is
 * split at a comma or a space.
 */
export function speechChunks(text, max = CHUNK_CHARS) {
  const sentences = text.match(/[^.!?]+[.!?]+["')\]]*\s*|[^.!?]+$/g) || [];
  const pieces = sentences.flatMap((s) => split(s.trim(), max));
  const chunks = [];
  for (const piece of pieces) {
    const last = chunks.length - 1;
    if (last >= 0 && chunks[last].length + 1 + piece.length <= max) {
      chunks[last] += ` ${piece}`;
    } else {
      chunks.push(piece);
    }
  }
  return chunks.filter(Boolean);
}

function split(sentence, max) {
  const parts = [];
  let rest = sentence;
  while (rest.length > max) {
    const head = rest.slice(0, max);
    const at = Math.max(head.lastIndexOf(', '), head.lastIndexOf(' '));
    const cut = at > 0 ? at + 1 : max;
    parts.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  parts.push(rest);
  return parts;
}

/** The speech request for one piece: [url, fetch init]. */
export function speechRequest(settings, input) {
  return [
    `${trimBaseUrl(settings.baseUrl)}/audio/speech`,
    {
      method: 'POST',
      headers: withAuth(settings.apiKey, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ input, voice: 'spock' }),
    },
  ];
}

/**
 * Plays answers aloud, one at a time: {@link #speak} stops whatever is playing. Each piece is
 * fetched while the one before it plays.
 */
export class Speaker {
  constructor({ fetchFn = (...a) => fetch(...a), createAudio = (url) => new Audio(url) } = {}) {
    this.fetchFn = fetchFn;
    this.createAudio = createAudio;
    this.run = null;
  }

  /** Whether an answer is being spoken. */
  get speaking() {
    return this.run !== null;
  }

  /**
   * Speaks a Markdown answer; resolves when it has been spoken or stopped, rejects when a piece
   * can't be made or played.
   */
  async speak(settings, markdown) {
    this.stop();
    const run = { stopped: false, audio: null, finish: null };
    this.run = run;
    const chunks = speechChunks(speechText(markdown));
    let next = chunks.length ? this.fetchChunk(settings, chunks[0]) : null;
    try {
      for (let i = 0; i < chunks.length && !run.stopped; i++) {
        const blob = await next;
        next = i + 1 < chunks.length ? this.fetchChunk(settings, chunks[i + 1]) : null;
        if (!run.stopped) await this.play(run, blob);
      }
    } finally {
      next?.catch(() => {});
      if (this.run === run) this.run = null;
    }
  }

  /** Stops the answer being spoken, if any. */
  stop() {
    const run = this.run;
    if (!run) return;
    run.stopped = true;
    this.run = null;
    run.audio?.pause();
    run.finish?.();
  }

  async fetchChunk(settings, input) {
    const res = await this.fetchFn(...speechRequest(settings, input));
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.blob();
  }

  play(run, blob) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(blob);
      const audio = this.createAudio(url);
      const settle = (fn) => () => {
        run.finish = null;
        URL.revokeObjectURL(url);
        fn();
      };
      run.audio = audio;
      run.finish = settle(resolve);
      audio.onended = run.finish;
      audio.onerror = settle(() => reject(new Error('playback failed')));
      Promise.resolve(audio.play()).catch((err) => settle(() => reject(err))());
    });
  }
}
