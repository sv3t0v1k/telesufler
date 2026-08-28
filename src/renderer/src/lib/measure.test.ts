// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { breakLines, measureWordPx } from './measure';
import type { FormattedSegment } from '@shared/types';

describe('breakLines', () => {
  it('returns one empty line for empty input', () => {
    const result = breakLines([], 46, 'Georgia', 800);
    expect(result).toEqual([{ text: '', words: [] }]);
  });

  it('breaks long lines by width', () => {
    const segments: FormattedSegment[] = [
      { text: 'Hello world this is a very long line that should break' },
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
