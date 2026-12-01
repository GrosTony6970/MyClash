import { describe, expect, it } from 'vitest';

import { createSentryScrubbers } from './sentry-data-collection';

// Synthetic marker only: a plain string, never shaped like a real token.
const M = 'probe-marker-1';

const server = createSentryScrubbers({
  ownHosts: [],
  domain: 'example.test',
  runtime: 'server',
});

const scrubbed = (message: string): string => {
  const event = { message };
  server.beforeSend(event);
  return event.message;
};

describe('a URL quoted in a text', () => {
  // One letter, one letter then 40 digits, 50 letters, a digit last, upper case, glued to a word.
  it.each(['a', `a${'1'.repeat(40)}`, 'a'.repeat(50), 's3', 'HTTPS', 'xhttps'])(
    'is scrubbed whatever its scheme, and the text glued to it stays: %s',
    (scheme) => {
      expect(scrubbed(`see 1+${scheme}://u:${M}@push.other.test/send/${M}?t=${M}#${M}, and`)).toBe(
        `see 1+${scheme}://push.other.test and`,
      );
      expect(scrubbed(`(${scheme}://app.example.test/p?t=${M})`)).toBe(
        `(${scheme}://app.example.test/p)`,
      );
    },
  );

  it('needs a letter before its separator, as it always did', () => {
    expect(scrubbed('12://app.example.test/p?t=kept')).toBe('12://app.example.test/p?t=kept');
  });
});

describe('a URL with a line break after its path', () => {
  const span = (attributes: Record<string, unknown>) =>
    server.beforeSendSpan({ name: 'GET', attributes }).attributes;

  it.each(['\n', '\r\n', '\r', '\u2028', '\u2029'])('is cut as one without: %j', (br) => {
    const foreign = `https://u:${M}@push.other.test/send/${M}${br}${M}`;
    expect(server.scrubUrl(foreign)).toBe('https://push.other.test');
    expect(server.scrubUrl(`${foreign}?t=${M}`)).toBe('https://push.other.test');
    expect(span({ 'url.full': foreign })['url.full']).toBe('https://push.other.test');
    const own = `https://u:${M}@app.example.test/a${br}b?t=${M}`;
    expect(server.scrubUrl(own)).toBe(`https://app.example.test/a${br}b`);
  });

  it('is read for its host: ours keeps the path of its span, another loses it', () => {
    const path = { 'url.path': '/a' };
    expect(span({ 'url.full': 'https://app.example.test/a\nb', ...path })['url.path']).toBe('/a');
    expect(span({ 'url.full': 'https://push.other.test/a\nb', ...path })).not.toHaveProperty([
      'url.path',
    ]);
  });
});

describe('a span name or a transaction', () => {
  const spanName = (name: string) => server.beforeSendSpan({ name, attributes: {} }).name;
  const transaction = (text: string) => {
    const event = { transaction: text };
    server.beforeSend(event);
    return event.transaction;
  };

  it.each(['\n', '\r\n', '\t', "'", '(', '<', 'x=', '/to/'])(
    'holds a scrubbed URL after %j, as after a space',
    (before) => {
      for (const read of [spanName, transaction]) {
        expect(read(`GET${before}https://u:${M}@push.other.test/${M}?t=${M} end`)).toBe(
          `GET${before}https://push.other.test end`,
        );
        expect(read(`GET${before}https://u:${M}@app.example.test/p?t=${M} end`)).toBe(
          `GET${before}https://app.example.test/p end`,
        );
      }
    },
  );

  it('holds one after a quote, and after a URL of ours', () => {
    for (const read of [spanName, transaction]) {
      expect(read(`GET"https://u:${M}@push.other.test/${M}`)).toBe('GET"https://push.other.test');
      expect(read(`https://app.example.test/p\thttps://u:${M}@push.other.test/${M}`)).toBe(
        'https://app.example.test/p\thttps://push.other.test',
      );
    }
  });

  it('keeps its spaces, and loses the query of each word', () => {
    expect(spanName(`  GET  /a?t=${M}   /b#${M} `)).toBe('  GET  /a   /b ');
  });

  it.each([' ', 'a ', '(', 'a://b ', '"a://b'])(
    'of 100,000 characters of %j is read at once',
    (unit) => {
      const text = unit.repeat(100_000 / unit.length);
      const start = performance.now();
      spanName(text);
      transaction(text);
      expect(performance.now() - start).toBeLessThan(1000);
    },
  );
});

describe('100,000 characters of one kind, where each was read again from each character', () => {
  const long = 100_000;
  const timed = (work: () => void): number => {
    const start = performance.now();
    work();
    return performance.now() - start;
  };

  // A base64 text, a hash, or what a visitor typed, quoted in an error. Old pattern: 8.5 s.
  it.each(['a', 'a1', 'a.'])('a text of "%s" is scrubbed in under a second', (unit) => {
    const text = unit.repeat(long / unit.length);
    expect(timed(() => expect(scrubbed(text)).toBe(text))).toBeLessThan(1000);
  });

  // A line break after the path made the old pattern try every length of the host: 7.5 s.
  it.each(['"', 'é'])('a host of %s and a line break are read in under a second', (unit) => {
    const url = `a://${unit.repeat(long)}/\n`;
    const origin = url.slice(0, -2);
    expect(timed(() => expect(server.scrubUrl(url)).toBe(origin))).toBeLessThan(1000);
    const span = { name: 'GET', attributes: { 'url.full': url } };
    expect(timed(() => server.beforeSendSpan(span))).toBeLessThan(1000);
  });
});
