// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { breakLines } from './measure';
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

it('measures repeated words only once per layout on a long script', () => {
  const context = document.createElement('canvas').getContext('2d')!;
  const spy = vi.spyOn(Object.getPrototypeOf(context), 'measureText');
  try {
    const lines = breakLines([{ text: 'слово '.repeat(4000) }], 22, 'Arial', 1000);
    expect(lines.flatMap((l) => l.words)).toHaveLength(4000);
    expect(spy.mock.calls.length).toBeLessThan(5);
  } finally {
    spy.mockRestore();
  }
});
