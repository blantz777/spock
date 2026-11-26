import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  SILENCE,
  Speaker,
  settledSpeech,
  speakable,
  speechChunks,
  speechRequest,
  speechText,
  wantsSpeech,
} from '../src/speech.js';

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
    await tick();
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

describe('wantsSpeech', () => {
  it.each([
    'Explain DNS. Read it to me.',
    'what is a quark? say it out loud',
    'Tell me aloud what time zones are',
    'speak the answer please',
    'Summarize this and read the answer back to me',
    'read me a short poem about rivers',
    'Answer out loud: why is the sky blue?',
    'reply by voice',
    'Speak it.',
    'How do I say hello in French? Read it to me.',
  ])('asks for speech: %s', (prompt) => expect(wantsSpeech(prompt)).toBe(true));

  it.each([
    'How do I say thank you in French?',
    'how would you pronounce "quinoa" out loud?',
    'Explain the read-aloud feature of Safari',
    'What does "out loud" mean?',
    'read the file and tell me what it does',
    'Speak to the design: is it sound?',
    '',
    undefined,
  ])('does not: %s', (prompt) => expect(wantsSpeech(prompt)).toBe(false));
});

describe('speakable and settledSpeech', () => {
  it('drops unpaired emphasis marks', () => {
    expect(speakable('The **router is up')).toBe('The router is up');
  });

  it('keeps only finished sentences, not a list number or an open code block', () => {
    expect(settledSpeech('One. Two is being wri')).toBe('One.');
    expect(settledSpeech('No sentence yet')).toBe('');
    expect(settledSpeech('Steps:\n1. Open')).toBe('');
    expect(settledSpeech('Look. Then:\n```js\nlet a = 1. ')).toBe('Look.');
    expect(settledSpeech('Done.')).toBe('');
    expect(settledSpeech(undefined)).toBe('');
  });
});

describe('Speaker live', () => {
  const settings = { baseUrl: 'http://r/v1' };
  let audios;
  const createAudio = (url) => {
    const a = { url, play: vi.fn(() => Promise.resolve()), pause: vi.fn() };
    audios.push(a);
    return a;
  };
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const inputs = (fetchFn) => fetchFn.mock.calls.map(([, init]) => JSON.parse(init.body).input);

  beforeEach(() => {
    audios = [];
    let n = 0;
    vi.stubGlobal('URL', { createObjectURL: () => `blob:${++n}`, revokeObjectURL: vi.fn() });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('speaks finished sentences as the answer grows, then the rest at the end', async () => {
    const fetchFn = vi.fn(async () => ({ ok: true, blob: async () => new Blob(['a']) }));
    const speaker = new Speaker({ fetchFn, createAudio });
    const live = speaker.live(settings);
    live.push('The sky');
    await tick();
    expect(fetchFn).not.toHaveBeenCalled();
    live.push('The sky is blue. It sc');
    await tick();
    expect(inputs(fetchFn)).toEqual(['The sky is blue.']);
    audios[0].onended();
    live.push('The sky is blue. It scatters light. And');
    await tick();
    const done = live.end('The sky is blue. It scatters light. And that is all');
    await tick();
    audios[1].onended();
    await tick();
    audios[2].onended();
    await done;
    expect(inputs(fetchFn)).toEqual(['The sky is blue.', 'It scatters light.', 'And that is all']);
    expect(speaker.speaking).toBe(false);
  });

  it('when the settled text changes, goes on from the sentence after the change', async () => {
    const fetchFn = vi.fn(async () => ({ ok: true, blob: async () => new Blob(['a']) }));
    const speaker = new Speaker({ fetchFn, createAudio });
    const live = speaker.live(settings);
    live.push('Use the **fast. Then wait. ');
    await tick();
    live.push('Use the fast. Then wait. ');
    live.push('Use the fast route. Then wait. More. ');
    await tick();
    audios[0].onended();
    await tick();
    audios[1].onended();
    await live.end();
    expect(inputs(fetchFn)).toEqual(['Use the fast. Then wait.', 'Then wait. More.']);
    live.push('ignored after the end. ');
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it('skips a changed text with no sentence end after the change', async () => {
    const fetchFn = vi.fn(async () => ({ ok: true, blob: async () => new Blob(['a']) }));
    const speaker = new Speaker({ fetchFn, createAudio });
    const live = speaker.live(settings);
    live.push('Alpha. ');
    await tick();
    audios[0].onended();
    await live.end('Alphabet soup');
    expect(inputs(fetchFn)).toEqual(['Alpha.']);
  });

  it('stops while waiting for the next sentence', async () => {
    const fetchFn = vi.fn();
    const speaker = new Speaker({ fetchFn, createAudio });
    const live = speaker.live(settings);
    expect(speaker.speaking).toBe(true);
    speaker.stop();
    await live.done;
    live.push('Late. ');
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('unlocks audio once and plays every piece on that element', async () => {
    const fetchFn = vi.fn(async () => ({ ok: true, blob: async () => new Blob(['a']) }));
    const speaker = new Speaker({ fetchFn, createAudio });
    speaker.unlock();
    speaker.unlock();
    expect(audios).toHaveLength(1);
    expect(audios[0].url).toBe(SILENCE);
    const done = speaker.speak(settings, 'One. Two.');
    await tick();
    expect(audios[0].src).toBe('blob:1');
    audios[0].onended();
    await done;
    expect(audios).toHaveLength(1);
    expect(audios[0].onended).toBeNull();
  });

  it('keeps going without the shared element when it cannot be made or is refused', async () => {
    const refusing = new Speaker({
      fetchFn: vi.fn(),
      createAudio: () => ({ play: () => Promise.reject(new Error('NotAllowedError')) }),
    });
    refusing.unlock();
    await tick();
    expect(refusing.audio).not.toBeNull();
    const broken = new Speaker({
      fetchFn: vi.fn(),
      createAudio: () => {
        throw new Error('no Audio');
      },
    });
    broken.unlock();
    expect(broken.audio).toBeNull();
  });
});
