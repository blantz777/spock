import { describe, expect, it } from 'vitest';
import { age, branchStatus, olderThan } from '../src/branches.js';

const NOW = Date.parse('2026-11-13T12:00:00Z');
const ago = (ms) => new Date(NOW - ms).toISOString();
const MIN = 60_000;

describe('age', () => {
  it('reads minutes, hours and days, singular and plural', () => {
    expect(age(ago(20_000), NOW)).toBe('under a minute');
    expect(age(ago(-5 * MIN), NOW)).toBe('under a minute'); // a clock ahead of ours
    expect(age(ago(MIN), NOW)).toBe('1 minute');
    expect(age(ago(5 * MIN), NOW)).toBe('5 minutes');
    expect(age(ago(60 * MIN), NOW)).toBe('1 hour');
    expect(age(ago(23 * 60 * MIN), NOW)).toBe('23 hours');
    expect(age(ago(24 * 60 * MIN), NOW)).toBe('1 day');
    expect(age(ago(12 * 24 * 60 * MIN), NOW)).toBe('12 days');
    expect(age('not a date', NOW)).toBe('');
    expect(age(new Date().toISOString())).toBe('under a minute');
  });
});

describe('branchStatus', () => {
  it('names the source and how far ahead the branch is', () => {
    expect(branchStatus({ source: null })).toBe('source unknown');
    expect(branchStatus({ source: 'dev', sourceExists: false })).toBe('dev no longer exists');
    expect(branchStatus({ source: 'main', sourceExists: true, merged: true, ahead: 0 })).toBe(
      'merged into main',
    );
    expect(branchStatus({ source: 'main', sourceExists: true, merged: false, ahead: 1 })).toBe(
      '1 commit ahead of main',
    );
    expect(branchStatus({ source: 'main', sourceExists: true, merged: false, ahead: 3 })).toBe(
      '3 commits ahead of main',
    );
  });
});

describe('olderThan', () => {
  it('keeps everything at 0 days, else only branches at least that old', () => {
    const b = { date: ago(8 * 24 * 60 * MIN) };
    expect(olderThan(b, 0, NOW)).toBe(true);
    expect(olderThan(b, 7, NOW)).toBe(true);
    expect(olderThan(b, 30, NOW)).toBe(false);
    expect(olderThan({ date: new Date().toISOString() }, 7)).toBe(false);
  });
});
