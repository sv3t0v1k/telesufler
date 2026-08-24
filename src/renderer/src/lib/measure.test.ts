// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { breakLines, measureWordPx, fmtClass } from './measure';
import type { FormattedSegment } from '@shared/types';

describe('breakLines', () => {
  it('returns one empty line for empty input', () => {
    const result = breakLines([], 46, 'Georgia', 800);
    expect(result).toEqual([{ text: '', align: 'left', words: [] }]);
  });

  it('breaks long lines by width', () => {
    const segments: FormattedSegment[] = [
      {
        text: 'Hello world this is a very long line that should break',
        bold: false,
        italic: false,
        underline: false,
        stress: false,
        align: 'left',
      },
    ];
    const result = breakLines(segments, 20, 'Arial', 100);
    expect(result.length).toBeGreaterThan(1);
    result.forEach((line) => {
      expect(line.text.length).toBeGreaterThan(0);
    });
  });

  it('handles newlines in segments', () => {
    const segments: FormattedSegment[] = [{ text: 'Line one\nLine two\nLine three' }];
    const result = breakLines(segments, 20, 'Arial', 800);
    expect(result.length).toBeGreaterThanOrEqual(3);
    const texts = result.map((l) => l.text);
    expect(texts).toContain('Line one');
    expect(texts).toContain('Line two');
    expect(texts).toContain('Line three');
  });

  it('respects segment alignment', () => {
    const segments: FormattedSegment[] = [
      { text: 'Hi', align: 'left' },
      { text: 'There', align: 'center' },
      { text: 'Now', align: 'right' },
    ];
    const result = breakLines(segments, 20, 'Arial', 30);
    const leftLine = result.find((l) => l.text === 'Hi');
    const centerLine = result.find((l) => l.text === 'There');
    const rightLine = result.find((l) => l.text === 'Now');
    expect(leftLine?.align).toBe('left');
    expect(centerLine?.align).toBe('center');
    expect(rightLine?.align).toBe('right');
  });
});

describe('measureWordPx', () => {
  it('returns positive value', () => {
    const segments: FormattedSegment[] = [{ text: 'Hello world' }];
    const result = measureWordPx(segments, 20, 'Arial');
    expect(result).toBeGreaterThan(0);
  });

  it('falls back for empty input', () => {
    const result = measureWordPx([], 20, 'Arial');
    expect(result).toBeCloseTo(20 * 0.55, 0);
  });
});

describe('fmtClass', () => {
  it('returns empty string for plain', () => {
    expect(fmtClass({ text: 'hello' })).toBe('');
  });

  it('returns classes for bold/italic/underline/stress', () => {
    expect(fmtClass({ text: 'hello', bold: true })).toBe('fmt-bold');
    expect(fmtClass({ text: 'hello', italic: true })).toBe('fmt-italic');
    expect(fmtClass({ text: 'hello', underline: true })).toBe('fmt-underline');
    expect(fmtClass({ text: 'hello', stress: true })).toBe('fmt-stress');
    expect(fmtClass({ text: 'hello', bold: true, italic: true })).toBe('fmt-bold fmt-italic');
  });
});
