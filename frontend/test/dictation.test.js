// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Brian Lantz

import { describe, expect, it, vi } from 'vitest';
import {
  CHUNK_SAMPLES,
  Dictation,
  Resampler,
  WORKLET,
  dictationBlocker,
  dictationUrl,
  fetchTicket,
  joinWords,
} from '../src/dictation.js';

describe('Resampler', () => {
  it('averages 48 kHz down to 16 kHz across pushes, as 16-bit samples', () => {
    const r = new Resampler(48000);
    expect(Array.from(r.push(Float32Array.from([0.5, 0.5, 0.5, -1, -1])))).toEqual([16384]);
    expect(Array.from(r.push(Float32Array.from([-1, 2, 2, 2])))).toEqual([-32768, 32767]);
  });

  it('handles a rate that does not divide evenly', () => {
    const r = new Resampler(44100);
    const n = r.push(new Float32Array(441)).length + r.push(new Float32Array(441)).length;
    expect(n).toBeGreaterThanOrEqual(319);
    expect(n).toBeLessThanOrEqual(320);
    expect(new Resampler(16000).push(Float32Array.from([0, 1])).length).toBe(2);
  });

  it('is in the worklet source with the processor', () => {
    expect(WORKLET).toMatch(/^const Resampler = class/);
    expect(WORKLET).toContain("registerProcessor('pcm16', Pcm16)");
    expect(WORKLET).toContain(`new Int16Array(${CHUNK_SAMPLES})`);
  });
});

describe('helpers', () => {
  it('builds the socket URL on the page host', () => {
    expect(dictationUrl({ protocol: 'https:', host: 'spock.lan:8443' })).toBe('wss://spock.lan:8443/api/stt');
    expect(dictationUrl({ protocol: 'http:', host: 'localhost:8083' })).toBe('ws://localhost:8083/api/stt');
    expect(dictationUrl({ protocol: 'http:', host: 'h', pathname: '/index.html' })).toBe('ws://h/api/stt');
    expect(dictationUrl({ protocol: 'https:', host: 'example.com', pathname: '/spock/' }))
      .toBe('wss://example.com/spock/api/stt');
  });

  it('says why dictation cannot start', () => {
    expect(dictationBlocker({ isSecureContext: false })).toMatch(/HTTPS/);
    expect(dictationBlocker({ isSecureContext: true, navigator: {} })).toMatch(/can't record/);
    const ok = { isSecureContext: true, navigator: { mediaDevices: { getUserMedia() {} } }, AudioWorkletNode() {} };
    expect(dictationBlocker(ok)).toBeNull();
  });

  it('joins words with a space only where needed', () => {
    expect(joinWords('Hello', ' world ')).toBe(' world');
    expect(joinWords('Hello ', 'world')).toBe('world');
    expect(joinWords('', 'Hi')).toBe('Hi');
    expect(joinWords('x', '  ')).toBe('');
  });
});

function fakes({ micError, addModuleError, ticketError } = {}) {
  const sockets = [];
  const track = { stop: vi.fn() };
  const contexts = [];
  const nodes = [];
  class FakeSocket {
    constructor(url) {
      this.url = url;
      this.readyState = 0;
      this.sent = [];
      sockets.push(this);
    }
    send(d) {
      this.sent.push(d);
    }
    close() {
      this.readyState = 3;
      this.onclose?.();
    }
    open() {
      this.readyState = 1;
      this.onopen?.();
    }
    message(m) {
      this.onmessage?.({ data: typeof m === 'string' ? m : JSON.stringify(m) });
    }
  }
  class AudioContext {
    constructor() {
      this.destination = {};
      this.audioWorklet = {
        addModule: vi.fn(async () => {
          if (addModuleError) throw addModuleError;
        }),
      };
      this.close = vi.fn(async () => {});
      this.source = { connect: vi.fn() };
      contexts.push(this);
    }
    createMediaStreamSource() {
      return this.source;
    }
  }
  class AudioWorkletNode {
    constructor() {
      this.port = {};
      this.connect = vi.fn();
      nodes.push(this);
    }
  }
  const win = {
    location: { protocol: 'http:', host: 'localhost:8083' },
    isSecureContext: true,
    navigator: {
      mediaDevices: {
        getUserMedia: vi.fn(async () => {
          if (micError) throw micError;
          return { getTracks: () => [track] };
        }),
      },
    },
    AudioContext,
    AudioWorkletNode,
    URL: { createObjectURL: () => 'blob:w', revokeObjectURL: vi.fn() },
  };
  const getTicket = vi.fn(async () => {
    if (ticketError) throw ticketError;
    return 't k';
  });
  const dictation = new Dictation({
    win,
    createSocket: (url) => new FakeSocket(url),
    getTicket,
    stopWait: 20,
  });
  return { dictation, sockets, track, contexts, nodes, win, getTicket };
}

const handlers = () => ({ onPartial: vi.fn(), onFinal: vi.fn(), onError: vi.fn(), onEnd: vi.fn() });

describe('Dictation', () => {
  it('streams the microphone and passes the words on, then ends after "end"', async () => {
    const f = fakes();
    const h = handlers();
    await f.dictation.start(h);
    expect(f.dictation.listening).toBe(true);
    const [socket] = f.sockets;
    expect(socket.url).toBe('ws://localhost:8083/api/stt?ticket=t%20k');
    const [node] = f.nodes;
    expect(f.contexts[0].source.connect).toHaveBeenCalledWith(node);
    node.port.onmessage({ data: 'early' });
    socket.open();
    expect(socket.sent).toEqual(['early']);
    node.port.onmessage({ data: 'pcm' });
    expect(socket.sent).toEqual(['early', 'pcm']);

    socket.message({ type: 'ready' });
    socket.message({ type: 'partial', text: 'hel' });
    socket.message({ type: 'partial' });
    socket.message({ type: 'final', text: 'Hello.' });
    socket.message({ type: 'final' });
    socket.message('not json');
    expect(h.onPartial.mock.calls).toEqual([['hel'], ['']]);
    expect(h.onFinal.mock.calls).toEqual([['Hello.'], ['']]);

    f.dictation.stop();
    f.dictation.stop();
    expect(f.track.stop).toHaveBeenCalled();
    expect(socket.sent.at(-1)).toBe('end');
    node.port.onmessage({ data: 'late' });
    expect(socket.sent.at(-1)).toBe('end');
    socket.message({ type: 'final', text: 'Last words.' });
    expect(h.onFinal).toHaveBeenLastCalledWith('Last words.');
    socket.close();
    expect(h.onEnd).toHaveBeenCalledTimes(1);
    expect(f.dictation.listening).toBe(false);
    f.dictation.stop();
    f.dictation.cancel();
  });

  it('sends "end" once the socket opens if stopped before, and gives up after a while', async () => {
    const f = fakes();
    const h = handlers();
    await f.dictation.start(h);
    f.dictation.stop();
    const [socket] = f.sockets;
    socket.open();
    expect(socket.sent).toEqual(['end']);
    await new Promise((r) => setTimeout(r, 40));
    expect(h.onEnd).toHaveBeenCalledTimes(1);
  });

  it('reports the server error and a refused or broken socket', async () => {
    const f = fakes();
    const h = handlers();
    await f.dictation.start(h);
    f.sockets[0].message({ type: 'error', message: "Dictation isn't available." });
    expect(h.onError).toHaveBeenCalledWith("Dictation isn't available.");
    expect(h.onEnd).toHaveBeenCalledTimes(1);

    const h2 = handlers();
    await f.dictation.start(h2);
    f.sockets[1].message({ type: 'error' });
    expect(h2.onError).toHaveBeenCalledWith('Dictation failed.');

    const h3 = handlers();
    await f.dictation.start(h3);
    f.sockets[2].onerror();
    expect(h3.onError).toHaveBeenCalledWith(expect.stringMatching(/didn't answer/));
  });

  it('says when the microphone is refused or fails', async () => {
    const denied = Object.assign(new Error('no'), { name: 'NotAllowedError' });
    const f = fakes({ micError: denied });
    const h = handlers();
    await f.dictation.start(h);
    expect(h.onError).toHaveBeenCalledWith(expect.stringMatching(/not allowed/));
    expect(h.onEnd).toHaveBeenCalled();

    const g = fakes({ addModuleError: new Error('worklet blocked') });
    const h2 = handlers();
    await g.dictation.start(h2);
    expect(h2.onError).toHaveBeenCalledWith("The microphone couldn't start: worklet blocked");
    expect(g.track.stop).toHaveBeenCalled();
    expect(g.contexts[0].close).toHaveBeenCalled();

    const k = fakes({ micError: 'odd' });
    const h3 = handlers();
    await k.dictation.start(h3);
    expect(h3.onError).toHaveBeenCalledWith("The microphone couldn't start: odd");
  });

  it('cancel drops what is still to come, and a new start cancels the old one', async () => {
    const f = fakes();
    const h = handlers();
    const starting = f.dictation.start(h);
    await new Promise((r) => setTimeout(r, 0));
    f.dictation.cancel();
    await starting;
    expect(f.track.stop).toHaveBeenCalled();
    f.sockets[0].message({ type: 'final', text: 'ignored' });
    expect(h.onFinal).not.toHaveBeenCalled();
    expect(h.onEnd).toHaveBeenCalledTimes(1);

    // Cancelled while the ticket is on its way: no socket is ever opened.
    const early = fakes();
    const he = handlers();
    const waiting = early.dictation.start(he);
    early.dictation.cancel();
    await waiting;
    expect(early.sockets).toHaveLength(0);
    expect(he.onEnd).toHaveBeenCalledTimes(1);
    expect(he.onError).not.toHaveBeenCalled();

    const g = fakes({});
    const h1 = handlers();
    await g.dictation.start(h1);
    g.win.navigator.mediaDevices.getUserMedia = vi.fn(async () => ({ getTracks: () => [] }));
    const h2 = handlers();
    const second = g.dictation.start(h2);
    expect(h1.onEnd).toHaveBeenCalled();
    expect(h1.onError).not.toHaveBeenCalled();
    await second;
    expect(g.dictation.listening).toBe(true);
  });

  it('stops cleanly when cancelled while the worklet loads', async () => {
    const f = fakes();
    let release;
    const h = handlers();
    const origin = f.win.AudioContext;
    f.win.AudioContext = class extends origin {
      constructor() {
        super();
        this.audioWorklet.addModule = () => new Promise((r) => (release = r));
      }
    };
    const starting = f.dictation.start(h);
    await new Promise((r) => setTimeout(r, 0));
    f.dictation.cancel();
    release();
    await starting;
    expect(f.nodes).toHaveLength(0);
  });

  it('opens the socket with the ticket Spock gave, and says so when it gives none', async () => {
    const f = fakes();
    await f.dictation.start(handlers());
    expect(f.getTicket).toHaveBeenCalledWith(f.win.location);
    expect(f.sockets[0].url).toBe('ws://localhost:8083/api/stt?ticket=t%20k');

    const g = fakes({ ticketError: new Error('ticket: 401') });
    const h = handlers();
    await g.dictation.start(h);
    expect(g.sockets).toHaveLength(0);
    expect(h.onError).toHaveBeenCalledWith(
      "Dictation isn't available: Spock didn't let this page start it.",
    );
    expect(h.onEnd).toHaveBeenCalledTimes(1);
    expect(g.dictation.listening).toBe(false);
  });

  it('asks for a ticket in the folder the page is served in', async () => {
    const fetchFn = vi.fn(async () => ({ ok: true, json: async () => ({ ticket: 'abc' }) }));
    expect(await fetchTicket({ pathname: '/spock/index.html' }, fetchFn)).toBe('abc');
    expect(fetchFn).toHaveBeenCalledWith('/spock/api/dictation/ticket', { method: 'POST' });
    expect(await fetchTicket({}, fetchFn)).toBe('abc');
    expect(fetchFn).toHaveBeenLastCalledWith('/api/dictation/ticket', { method: 'POST' });
    const refused = vi.fn(async () => ({ ok: false, status: 401 }));
    await expect(fetchTicket({ pathname: '/' }, refused)).rejects.toThrow('ticket: 401');
  });

  it('uses the browser by default', () => {
    expect(new Dictation().listening).toBe(false);
  });
});
