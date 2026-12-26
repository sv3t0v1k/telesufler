// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import {
  clamp,
  computeMaxScroll,
  activeLineIndex,
  visibleLineRange,
  charAnchorAtLines,
  scrollPosForAnchor,
  textWidthForWindow,
  highlightBackground,
  isDarkColor,
} from './geometry';

describe('clamp', () => {
  it('clamps within range', () => {
    expect(clamp(5, 0, 10)).toBe(5);
    expect(clamp(-5, 0, 10)).toBe(0);
    expect(clamp(15, 0, 10)).toBe(10);
  });
});

describe('computeMaxScroll', () => {
  it('returns 0 when content fits', () => {
    expect(computeMaxScroll(10, 500, 500, 20)).toBe(0);
  });

  it('computes scroll distance', () => {
    expect(computeMaxScroll(1000, 500, 50, 20)).toBe(1000 + 500 - 50 - 20);
  });
});

describe('activeLineIndex', () => {
  it('returns 0 for empty', () => {
    expect(activeLineIndex(400, 500, 0, 20, 0)).toBe(0);
  });

  it('returns clamped index', () => {
    expect(activeLineIndex(400, 500, 0, 20, 5)).toBe(0);
    expect(activeLineIndex(400, 500, 500, 20, 5)).toBe(4);
  });
});

describe('visibleLineRange', () => {
  it('returns valid range', () => {
    const result = visibleLineRange(10, 400, 500, 50, 20, 100);
    expect(result.first).toBeGreaterThanOrEqual(0);
    expect(result.last).toBeLessThanOrEqual(99);
    expect(result.first).toBeLessThanOrEqual(result.last);
  });
});

describe('charAnchorAtLines / scrollPosForAnchor round-trip', () => {
  it('round-trips on deterministic lines', () => {
    const lines = [
      { text: 'Hello world' },
      { text: 'This is a test' },
      { text: 'Of the anchor system' },
    ];
    const lineH = 20;
    const readingY = 400;
    const bottomStart = 500;
    const pos = 149;

    const anchor = charAnchorAtLines(lines, lineH, readingY, bottomStart, pos);
    const newPos = scrollPosForAnchor(anchor, lines, lineH, readingY, bottomStart, 1000);

    expect(newPos).toBeCloseTo(pos, 0);
  });
});

describe('textWidthForWindow', () => {
  it('computes content width', () => {
    expect(textWidthForWindow(1000)).toBeCloseTo(1000 * 0.92 * 0.98, 0);
  });

  it('never negative', () => {
    expect(textWidthForWindow(0)).toBe(0);
  });
});

describe('isDarkColor', () => {
  it('detects dark colors', () => {
    expect(isDarkColor('#000000')).toBe(true);
    expect(isDarkColor('#ffffff')).toBe(false);
    expect(isDarkColor('#ff0000')).toBe(true);
  });
});

describe('highlightBackground', () => {
  it('returns rgba for dark bg', () => {
    expect(highlightBackground('#000000')).toBe('rgba(255,255,255,0.12)');
  });

  it('returns rgba for light bg', () => {
    expect(highlightBackground('#ffffff')).toBe('rgba(0,0,0,0.12)');
  });
});

it('includes the full reading area above and below an off-centre reading line', () => {
  const low = visibleLineRange(100, 800, 900, 100, 20, 200);
  expect(low.first).toBeLessThanOrEqual(65);
  const high = visibleLineRange(100, 200, 900, 100, 20, 200);
  expect(high.last).toBeGreaterThanOrEqual(135);
});
