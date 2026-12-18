// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Brian Lantz

// Speaking an answer aloud through the cluster router's /v1/audio/speech (cluster-build#19): the
// Markdown becomes plain sentences, sent a few at a time so the first one plays while the rest are
// made; the first piece is short and each after it longer, so the audio starts soon. A prompt that asks for a spoken answer has it read as it streams in (spock#14).

import { trimBaseUrl, withAuth } from './chatApi.js';

/** Longest piece sent in one request; the router accepts up to 1500 characters. */
export const CHUNK_CHARS = 400;

/**
 * Longest first piece of an answer. The speech service sends nothing until a whole piece is made,
 * about a second plus 20 ms a character, so a short first piece starts the audio sooner; each piece
 * after it may be twice as long as the one before actually was (up to {@link CHUNK_CHARS}). Speech plays about
 * twice as long as it takes to make, so the next piece is ready before the one playing ends.
 */
export const FIRST_CHARS = 80;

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
  const pieces = speechSentences(text, max);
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

/** The sentences of {@code text}, each cut to at most {@code max} characters as {@link speechChunks} cuts them. */
export function speechSentences(text, max = CHUNK_CHARS) {
  const sentences = text.match(/[^.!?]+[.!?]+["')\]]*\s*|[^.!?]+$/g) || [];
  return sentences.flatMap((s) => split(s.trim(), max)).filter(Boolean);
}

/**
 * Takes the next piece to speak off a queue of sentences: as many whole sentences as fit in
 * {@code size} characters, or the start of the first one when it alone is longer, cut where a
 * reader would pause ({@link pauseAt}). Null when the queue is empty.
 */
export function nextPiece(queue, size) {
  if (!queue.length) return null;
  const head = queue[0];
  if (head.length > size) {
    const at = pauseAt(head, size);
    if (at < head.length) {
      queue[0] = head.slice(at).trim();
      return head.slice(0, at).trim();
    }
  }
  let piece = queue.shift();
  while (queue.length && piece.length + 1 + queue[0].length <= size) piece += ` ${queue.shift()}`;
  return piece;
}

// After a comma, semicolon, colon or closing bracket, or around a dash: where a reader pauses.
const CLAUSE = /[,;:)](?=\s)|\s[—–-](?=\s)/g;
// Before a word that starts a phrase ("… 2026, | with general availability"): a softer pause.
const PHRASE =
  /\s(?=(and|but|or|nor|with|without|for|to|that|which|who|whose|where|when|while|because|since|so|as|of|in|on|at|from|by|into|onto|than|including|featuring|after|before|until|unless|although|though|if)\b)/gi;

/**
 * Where to cut a sentence longer than {@code size} characters: the last clause break in the back
 * 60% of {@code size}, else the last space before a phrase there, else the first clause break up
 * to half again past {@code size}, else the last space; never mid-phrase when a pause is near.
 */
export function pauseAt(sentence, size) {
  const breaks = (re) => [...sentence.matchAll(re)].map((m) => m.index + (m[0].trim() ? 1 : 0));
  const clauses = breaks(CLAUSE);
  const phrases = breaks(PHRASE);
  const within = (list) => list.filter((i) => i >= size * 0.4 && i <= size);
  const pick =
    within(clauses).pop() ??
    within(phrases).pop() ??
    clauses.find((i) => i > size && i <= size * 1.5) ??
    sentence.lastIndexOf(' ', size);
  return pick > 0 ? pick : size;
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
    const run = {
      stopped: false,
      audio: null,
      finish: null,
      wake: null,
      queue: [],
      size: FIRST_CHARS,
      said: '',
      ended: false,
    };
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
    // Whole sentences (only very long ones cut): each piece is cut to its size as it is taken.
    run.queue.push(...speechSentences(text.slice(from), 1000));
    run.wake?.();
  }

  /** The next piece to speak, waiting for one; null when the answer has ended or stopped. */
  take(run) {
    return new Promise((resolve) => {
      const check = () => {
        if (run.stopped || (run.ended && !run.queue.length)) resolve(null);
        else if (run.queue.length) resolve(this.piece(run));
        else
          run.wake = () => {
            run.wake = null;
            check();
          };
      };
      check();
    });
  }

  /**
   * The next piece of the run's queue ({@link nextPiece}). The one after it may be twice as long as
   * this one actually is (not as its limit was), so it is made before this one finishes playing.
   */
  piece(run) {
    const piece = nextPiece(run.queue, run.size);
    // Plus a little, so pieces of whole sentences grow even when two don't quite fit in twice one.
    if (piece) run.size = Math.min(CHUNK_CHARS, Math.max(FIRST_CHARS, piece.length * 2 + 20));
    return piece;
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
        next = run.queue.length ? this.fetchChunk(settings, this.piece(run)) : null;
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
