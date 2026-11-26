// Speaking an answer aloud through the cluster router's /v1/audio/speech (cluster-build#19): the
// Markdown becomes plain sentences, sent a few at a time so the first one plays while the rest are
// made. A prompt that asks for a spoken answer has it read as it streams in (spock#14).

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
 * Whether a prompt asks for its answer to be spoken ("read it to me", "say it out loud", "answer
 * aloud"…), checked when it is sent (spock#14). "How do I say … out loud?" asks about saying
 * something, not for a spoken answer.
 */
export function wantsSpeech(prompt) {
  const text = (prompt || '').toLowerCase().replace(/\s+/g, ' ');
  if (/\bhow (do|would|can|should|to) (i |you |we |one )?(say|pronounce)\b/.test(text)) {
    return /\bto me\b|\bread\b/.test(text) && SPOKEN_ASKS.slice(1).some((re) => re.test(text));
  }
  return SPOKEN_ASKS.some((re) => re.test(text));
}

const SPOKEN_ASKS = [
  /\b(read|say|speak|tell|answer|reply|respond)\b(?!-)[^.?!]{0,40}(?<!-)\b(aloud|out loud)\b/,
  /\bread (it |this |that |them |(the|your) (answer|reply|response|result) )?(back |out )?to me\b/,
  /\bread me\b/,
  /\bspeak (it|(the|your) (answer|reply|response))\b/,
  /\b(answer|reply|respond)\b[^.?!]{0,20}\b(by voice|with your voice)\b/,
];

/**
 * What of a Markdown answer can be spoken: its words ({@link speechText}) without emphasis marks
 * left unpaired, which a half-written answer has.
 */
export function speakable(markdown) {
  return speechText(markdown)
    .replace(/\*\*|__|~~|`/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * The part of a half-written answer that is settled enough to speak: up to its last finished
 * sentence, before any code block still open. A full stop after a digit ("1.", a list number) or
 * at the very end doesn't end a sentence yet.
 */
export function settledSpeech(markdown) {
  let md = markdown || '';
  const fences = (md.match(/```/g) || []).length;
  if (fences % 2) md = md.slice(0, md.lastIndexOf('```'));
  const done = md.match(/^[\s\S]*[^\d\s][.!?]["')\]]*(?=\s)/);
  return done ? speakable(done[0]) : '';
}

/** A short silence, played to unlock audio while the user's send still counts as a gesture. */
export const SILENCE =
  'data:audio/wav;base64,UklGRsQAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YaAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

/**
 * Plays answers aloud, one at a time: {@link #speak} and {@link #live} stop whatever is playing.
 * Each piece is fetched while the one before it plays.
 */
export class Speaker {
  constructor({ fetchFn = (...a) => fetch(...a), createAudio = (url) => new Audio(url) } = {}) {
    this.fetchFn = fetchFn;
    this.createAudio = createAudio;
    this.run = null;
    // One element played from a user gesture ({@link #unlock}) and reused, so Safari and iOS let
    // later playback through; without it each piece gets its own element.
    this.audio = null;
  }

  /** Whether an answer is being spoken. */
  get speaking() {
    return this.run !== null;
  }

  /**
   * Lets audio play later without a gesture: call it from one (the send button, Enter). Plays a
   * short silence on the element later pieces reuse.
   */
  unlock() {
    if (this.audio) return;
    try {
      this.audio = this.createAudio(SILENCE);
      Promise.resolve(this.audio.play()).catch(() => {});
    } catch {
      this.audio = null;
    }
  }

  /**
   * Speaks a Markdown answer; resolves when it has been spoken or stopped, rejects when a piece
   * can't be made or played.
   */
  speak(settings, markdown) {
    return this.live(settings).end(markdown);
  }

  /**
   * Speaks an answer while it is written: {@code push} the whole answer so far as it grows, and
   * its finished sentences are spoken; {@code end} with the whole answer speaks the rest.
   * {@code done} (also what {@code end} returns) settles as {@link #speak} does.
   */
  live(settings) {
    this.stop();
    const run = { stopped: false, audio: null, finish: null, wake: null, queue: [], said: '', ended: false };
    this.run = run;
    const done = this.drain(settings, run);
    return {
      push: (markdown) => this.feed(run, settledSpeech(markdown)),
      end: (markdown) => {
        if (markdown !== undefined) this.feed(run, speakable(markdown));
        run.ended = true;
        run.wake?.();
        return done;
      },
      done,
    };
  }

  /** Queues what {@code text} adds to what has been queued already. */
  feed(run, text) {
    if (run.stopped || run.ended || text.length <= run.said.length) return;
    let from = run.said.length;
    if (!text.startsWith(run.said)) {
      // The settled text changed under what was queued (rare: a mark closed later): go on from the
      // sentence after the change, even if that repeats a little.
      let same = 0;
      while (text[same] === run.said[same]) same++;
      const next = text.slice(same).search(/[.!?]["')\]]*\s/);
      from = next < 0 ? text.length : same + next + 1;
    }
    run.said = text;
    run.queue.push(...speechChunks(text.slice(from)));
    run.wake?.();
  }

  /** The next piece to speak, waiting for one; null when the answer has ended or stopped. */
  take(run) {
    return new Promise((resolve) => {
      const check = () => {
        if (run.stopped || (run.ended && !run.queue.length)) resolve(null);
        else if (run.queue.length) resolve(run.queue.shift());
        else
          run.wake = () => {
            run.wake = null;
            check();
          };
      };
      check();
    });
  }

  async drain(settings, run) {
    let next = null;
    try {
      while (!run.stopped) {
        if (!next) {
          const piece = await this.take(run);
          if (piece === null) break;
          next = this.fetchChunk(settings, piece);
        }
        const blob = await next;
        next = run.queue.length ? this.fetchChunk(settings, run.queue.shift()) : null;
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
    run.wake?.();
  }

  async fetchChunk(settings, input) {
    const res = await this.fetchFn(...speechRequest(settings, input));
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.blob();
  }

  play(run, blob) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(blob);
      const audio = this.audio || this.createAudio(url);
      if (this.audio) audio.src = url;
      const settle = (fn) => () => {
        run.finish = null;
        audio.onended = null;
        audio.onerror = null;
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
