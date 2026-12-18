// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Brian Lantz

// Dictation (spock#13): the microphone at 16 kHz, streamed to Spock's /api/stt socket, which
// relays it to Apple's on-device recognizer (stt-serve) on defiant; the words come back as
// partials (the phrase so far) and finals (a finished phrase). Nothing here sends a prompt.

/** The rate stt-serve takes: 16-bit mono PCM. */
export const SAMPLE_RATE = 16000;

/** Samples per message sent: 100 ms. */
export const CHUNK_SAMPLES = 1600;

/**
 * Turns the browser's float samples (at its own rate) into 16 kHz 16-bit PCM, averaging the
 * samples each output one stands for. Also runs inside the audio worklet (see {@link WORKLET}).
 */
export class Resampler {
  constructor(from, to = 16000) {
    this.step = from / to;
    this.pos = 0;
    this.rest = new Float32Array(0);
  }

  push(input) {
    const data = new Float32Array(this.rest.length + input.length);
    data.set(this.rest);
    data.set(input, this.rest.length);
    const out = [];
    let pos = this.pos;
    while (pos + this.step <= data.length) {
      const a = Math.floor(pos);
      const b = Math.max(a + 1, Math.floor(pos + this.step));
      let sum = 0;
      for (let k = a; k < b; k++) sum += data[k];
      const v = Math.max(-1, Math.min(1, sum / (b - a)));
      out.push(v < 0 ? Math.round(v * 0x8000) : Math.round(v * 0x7fff));
      pos += this.step;
    }
    const used = Math.floor(pos);
    this.rest = data.slice(used);
    this.pos = pos - used;
    return Int16Array.from(out);
  }
}

/**
 * The audio worklet: resamples the microphone and posts 100 ms of PCM at a time. The resampler is
 * the class above as a class expression, since the production build renames or drops its name.
 */
export const WORKLET = `const Resampler = ${Resampler.toString()};
class Pcm16 extends AudioWorkletProcessor {
  constructor() {
    super();
    this.resampler = new Resampler(sampleRate, ${SAMPLE_RATE});
    this.buffer = new Int16Array(${CHUNK_SAMPLES});
    this.filled = 0;
  }
  process(inputs) {
    const channel = inputs[0] && inputs[0][0];
    if (!channel) return true;
    const pcm = this.resampler.push(channel);
    for (let i = 0; i < pcm.length; i++) {
      this.buffer[this.filled++] = pcm[i];
      if (this.filled === this.buffer.length) {
        this.port.postMessage(this.buffer.buffer, [this.buffer.buffer]);
        this.buffer = new Int16Array(${CHUNK_SAMPLES});
        this.filled = 0;
      }
    }
    return true;
  }
}
registerProcessor('pcm16', Pcm16);
`;

/** The page's dictation socket, on the page's own host and in the folder the page is served in. */
export function dictationUrl(location) {
  const folder = (location.pathname || '/').replace(/[^/]*$/, '');
  return `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${folder}api/stt`;
}

/**
 * Asks Spock for a ticket for one dictation socket (spock#19). The socket itself can't carry a
 * reverse proxy's sign-in, but this request does, so only a signed-in page gets a ticket.
 */
export async function fetchTicket(location, fetchFn = fetch) {
  const folder = (location.pathname || '/').replace(/[^/]*$/, '');
  const res = await fetchFn(`${folder}api/dictation/ticket`, { method: 'POST' });
  if (!res.ok) throw new Error(`ticket: ${res.status}`);
  return (await res.json()).ticket;
}

/** Why dictation can't start on this page, or null when it can. */
export function dictationBlocker(win) {
  if (!win.isSecureContext) {
    return 'Dictation needs the microphone, which browsers allow only on an HTTPS page (or localhost).';
  }
  if (!win.navigator?.mediaDevices?.getUserMedia || !win.AudioWorkletNode) {
    return "This browser can't record from the microphone here.";
  }
  return null;
}

/** Joins dictated words onto the text before them, with a space where one is needed. */
export function joinWords(before, words) {
  const text = words.trim();
  if (!text) return '';
  return before && !/\s$/.test(before) ? ` ${text}` : text;
}

/**
 * One dictation at a time: {@link #start} opens the microphone and the socket, {@link #stop}
 * stops recording and lets the last words arrive, {@link #cancel} drops them.
 */
export class Dictation {
  constructor({
    win = window,
    createSocket = (url) => new WebSocket(url),
    getTicket = fetchTicket,
    stopWait = 5000,
  } = {}) {
    this.win = win;
    this.createSocket = createSocket;
    this.getTicket = getTicket;
    this.stopWait = stopWait;
    this.active = null;
  }

  /** Whether a dictation is running. */
  get listening() {
    return this.active !== null;
  }

  /**
   * Starts dictating. {@code onPartial(text)}: the phrase so far; {@code onFinal(text)}: a finished
   * phrase; {@code onError(message)}; {@code onEnd()}: always, once, when it has ended.
   */
  async start({ onPartial, onFinal, onError, onEnd }) {
    this.cancel();
    const run = { socket: null, stream: null, context: null, queue: [], ended: false, quiet: false, timer: null };
    this.active = run;
    const finish = () => {
      if (run.ended) return;
      run.ended = true;
      clearTimeout(run.timer);
      this.release(run);
      if (this.active === run) this.active = null;
      onEnd?.();
    };
    run.finish = finish;
    const fail = (message) => {
      if (!run.quiet) onError?.(message);
      run.socket?.close();
      finish();
    };

    let ticket;
    try {
      ticket = await this.getTicket(this.win.location);
    } catch {
      return fail("Dictation isn't available: Spock didn't let this page start it.");
    }
    if (run.ended) return undefined;
    const socket = this.createSocket(
      `${dictationUrl(this.win.location)}?ticket=${encodeURIComponent(ticket)}`,
    );
    run.socket = socket;
    socket.binaryType = 'arraybuffer';
    socket.onopen = () => {
      for (const piece of run.queue) socket.send(piece);
      run.queue = [];
      if (run.stopping) socket.send('end');
    };
    socket.onmessage = (e) => {
      if (run.quiet) return;
      let msg;
      try {
        msg = JSON.parse(e.data);
      } catch {
        return;
      }
      if (msg.type === 'partial') onPartial?.(msg.text || '');
      else if (msg.type === 'final') onFinal?.(msg.text || '');
      else if (msg.type === 'error') fail(msg.message || 'Dictation failed.');
    };
    socket.onerror = () => fail("Dictation isn't available: Spock's speech service didn't answer.");
    socket.onclose = finish;

    try {
      run.stream = await this.win.navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
      });
      if (run.ended) return this.release(run);
      const context = new this.win.AudioContext();
      run.context = context;
      const url = this.win.URL.createObjectURL(new Blob([WORKLET], { type: 'text/javascript' }));
      await context.audioWorklet.addModule(url);
      this.win.URL.revokeObjectURL(url);
      if (run.ended) return this.release(run);
      const node = new this.win.AudioWorkletNode(context, 'pcm16');
      node.port.onmessage = (e) => {
        if (run.stopping) return;
        if (socket.readyState === 1) socket.send(e.data);
        else run.queue.push(e.data);
      };
      context.createMediaStreamSource(run.stream).connect(node);
      node.connect(context.destination);
    } catch (err) {
      fail(
        err?.name === 'NotAllowedError'
          ? 'The microphone was not allowed. Allow it for this site to dictate.'
          : `The microphone couldn't start: ${err?.message || err}`,
      );
    }
  }

  /** Stops recording; the words already spoken still arrive, then it ends. */
  stop() {
    const run = this.active;
    if (!run || run.stopping) return;
    run.stopping = true;
    this.release(run);
    if (run.socket.readyState === 1) run.socket.send('end');
    run.timer = setTimeout(() => {
      run.socket.close();
      run.finish();
    }, this.stopWait);
  }

  /** Stops at once, without the words still to come. */
  cancel() {
    const run = this.active;
    if (!run) return;
    run.quiet = true;
    run.socket?.close();
    run.finish();
  }

  release(run) {
    run.stream?.getTracks().forEach((t) => t.stop());
    run.stream = null;
    run.context?.close().catch(() => {});
    run.context = null;
  }
}
