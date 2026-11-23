import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Speaker, speechChunks, speechRequest, speechText } from '../src/speech.js';

describe('speechText', () => {
  it('reads Markdown as plain words', () => {
    const md = [
      '# Result',
      '',
      'The **router** is _healthy_; see [the dashboard](http://x/dash) and ![a chart](c.png).',
      '',
      '- one `node` idle',
      '2. two ~~down~~ up',
      '> quoted',
      '',
      '```java',
      'int x = 1;',
      '```',
      '| a | b |',
      '|---|---|',
      '---',
      'Done.',
    ].join('\n');
    expect(speechText(md)).toBe(
      'Result The router is healthy; see the dashboard and a chart. one node idle two down up ' +
        'quoted (code omitted.) Done.',
    );
  });

  it('handles nothing and an unclosed code block', () => {
    expect(speechText(undefined)).toBe('');
    expect(speechText('Look:\n```\nunfinished')).toBe('Look: (code omitted.)');
  });
});

describe('speechChunks', () => {
  it('groups whole sentences up to the limit', () => {
    expect(speechChunks('One. Two! Three? Four', 12)).toEqual(['One. Two!', 'Three? Four']);
    expect(speechChunks('')).toEqual([]);
  });

  it('splits a long sentence at a comma or a space, or anywhere without one', () => {
    expect(speechChunks('alpha beta, gamma delta epsilon.', 12)).toEqual([
      'alpha beta,',
      'gamma delta',
      'epsilon.',
    ]);
    expect(speechChunks('abcdefghij', 4)).toEqual(['abcd', 'efgh', 'ij']);
  });
});

describe('speechRequest', () => {
  it('posts the text to the router with the key', () => {
    const [url, init] = speechRequest({ baseUrl: 'http://r/v1/', apiKey: 'k' }, 'Hi.');
    expect(url).toBe('http://r/v1/audio/speech');
    expect(init.method).toBe('POST');
    expect(init.headers).toEqual({ 'Content-Type': 'application/json', Authorization: 'Bearer k' });
    expect(JSON.parse(init.body)).toEqual({ input: 'Hi.', voice: 'spock' });
  });
});

describe('Speaker', () => {
  const settings = { baseUrl: 'http://r/v1' };
  let audios;
  const createAudio = (url) => {
    const a = { url, play: vi.fn(() => Promise.resolve()), pause: vi.fn() };
    audios.push(a);
    return a;
  };
  const ok = (text) => ({ ok: true, blob: async () => new Blob([text]) });
  const tick = () => new Promise((r) => setTimeout(r, 0));

  beforeEach(() => {
    audios = [];
    let n = 0;
    vi.stubGlobal('URL', { createObjectURL: () => `blob:${++n}`, revokeObjectURL: vi.fn() });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('plays each piece in turn, fetching the next while one plays', async () => {
    const fetchFn = vi.fn(async (_url, init) => ok(JSON.parse(init.body).input));
    const speaker = new Speaker({ fetchFn, createAudio });
    const done = speaker.speak(settings, `${'a'.repeat(300)}. ${'b'.repeat(300)}.`);
    await tick();
    expect(speaker.speaking).toBe(true);
    expect(audios).toHaveLength(1);
    expect(fetchFn).toHaveBeenCalledTimes(2);
    audios[0].onended();
    await tick();
    expect(audios).toHaveLength(2);
    audios[1].onended();
    await done;
    expect(speaker.speaking).toBe(false);
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(2);
  });

  it('does nothing for an empty answer', async () => {
    const fetchFn = vi.fn();
    await new Speaker({ fetchFn, createAudio }).speak(settings, '   ');
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('stops: pauses, resolves, and a new answer replaces the old one', async () => {
    const fetchFn = vi.fn(async () => ok('x'));
    const speaker = new Speaker({ fetchFn, createAudio });
    speaker.stop(); // nothing playing
    const first = speaker.speak(settings, 'One. ' + 'b'.repeat(500) + '.');
    await tick();
    const second = speaker.speak(settings, 'Two.');
    await first;
    expect(audios[0].pause).toHaveBeenCalled();
    await tick();
    audios[1].onended();
    await second;
    // Two pieces of the first answer (the third is never fetched), one of the second.
    expect(fetchFn).toHaveBeenCalledTimes(3);
  });

  it('stops while a piece is being fetched', async () => {
    let release;
    const fetchFn = vi.fn(() => new Promise((r) => (release = r)));
    const speaker = new Speaker({ fetchFn, createAudio });
    const done = speaker.speak(settings, 'One.');
    speaker.stop();
    release(ok('x'));
    await done;
    expect(audios).toHaveLength(0);
  });

  it('rejects when the router refuses or playback fails', async () => {
    const refused = new Speaker({ fetchFn: async () => ({ ok: false, status: 503 }), createAudio });
    await expect(refused.speak(settings, 'One. Two.')).rejects.toThrow('HTTP 503');

    const speaker = new Speaker({ fetchFn: async () => ok('x'), createAudio });
    const done = speaker.speak(settings, 'One.');
    await tick();
    audios[0].onerror();
    await expect(done).rejects.toThrow('playback failed');

    const blocked = new Speaker({
      fetchFn: async () => ok('x'),
      createAudio: () => ({ play: () => Promise.reject(new Error('not allowed')), pause() {} }),
    });
    await expect(blocked.speak(settings, 'One.')).rejects.toThrow('not allowed');
  });

  it('uses fetch and Audio by default', async () => {
    const fetchMock = vi.fn(async () => ok('x'));
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal(
      'Audio',
      vi.fn(function Audio(url) {
        this.url = url;
        this.play = () => {
          setTimeout(() => this.onended(), 0);
          return Promise.resolve();
        };
      }),
    );
    await new Speaker().speak(settings, 'One.');
    expect(fetchMock).toHaveBeenCalledWith('http://r/v1/audio/speech', expect.any(Object));
  });
});
