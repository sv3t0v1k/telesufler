import { describe, it, expect } from 'vitest';
import { sanitizePatch, sanitizeSettings, MAX_SCROLL_PX } from './validate';
import { DEFAULT_SETTINGS, toSegments, segmentsToRaw } from './types';

describe('sanitizeSettings', () => {
  it('clamps numeric ranges', () => {
    const result = sanitizeSettings(
      {
        wpm: 500,
        fontSize: 10,
        lineHeight: 0.5,
        readingLinePos: 5,
        topMargin: -5,
        bottomMargin: 100,
      },
      DEFAULT_SETTINGS,
    );
    expect(result.wpm).toBe(400);
    expect(result.fontSize).toBe(18);
    expect(result.lineHeight).toBe(1.1);
    expect(result.readingLinePos).toBe(20);
    expect(result.topMargin).toBe(0);
    expect(result.bottomMargin).toBe(60);
  });

  it('keeps saved slow speeds and accepts normal reading speeds', () => {
    for (const wpm of [1, 20, 120, 250]) {
      expect(sanitizeSettings({ wpm }, DEFAULT_SETTINGS).wpm).toBe(wpm);
    }
  });

  it('passes valid booleans', () => {
    const result = sanitizeSettings(
      { mirror: true, highlightLine: false, showReadingLine: true, alwaysOnTop: true },
      DEFAULT_SETTINGS,
    );
    expect(result.mirror).toBe(true);
    expect(result.highlightLine).toBe(false);
    expect(result.showReadingLine).toBe(true);
    expect(result.alwaysOnTop).toBe(true);
  });

  it('validates hex colors', () => {
    const result = sanitizeSettings(
      { textColor: '#ff0000', backgroundColor: '#00ff00' },
      DEFAULT_SETTINGS,
    );
    expect(result.textColor).toBe('#ff0000');
    expect(result.backgroundColor).toBe('#00ff00');
  });

  it('rejects invalid hex colors', () => {
    const result = sanitizeSettings(
      { textColor: 'red', backgroundColor: '#gggggg' },
      DEFAULT_SETTINGS,
    );
    expect(result.textColor).toBe(DEFAULT_SETTINGS.textColor);
    expect(result.backgroundColor).toBe(DEFAULT_SETTINGS.backgroundColor);
  });

  it('validates fontFamily length', () => {
    const result = sanitizeSettings({ fontFamily: 'Arial' }, DEFAULT_SETTINGS);
    expect(result.fontFamily).toBe('Arial');
  });

  it('rejects too long fontFamily', () => {
    const longFont = 'a'.repeat(201);
    const result = sanitizeSettings({ fontFamily: longFont }, DEFAULT_SETTINGS);
    expect(result.fontFamily).toBe(DEFAULT_SETTINGS.fontFamily);
  });
});

describe('sanitizePatch', () => {
  it('drops unknown keys', () => {
    const result = sanitizePatch({ unknown: true, text: 'hello' });
    expect(result).toEqual({ text: 'hello' });
  });

  it('clamps scrollPx', () => {
    const result = sanitizePatch({ scrollPx: -100 });
    expect(result.scrollPx).toBe(0);
    const result2 = sanitizePatch({ scrollPx: 1e20 });
    expect(result2.scrollPx).toBe(MAX_SCROLL_PX);
  });

  it('validates prompterMode', () => {
    expect(sanitizePatch({ prompterMode: 'fullscreen' }).prompterMode).toBe('fullscreen');
    expect(sanitizePatch({ prompterMode: 'window' }).prompterMode).toBe('window');
    expect(sanitizePatch({ prompterMode: 'invalid' }).prompterMode).toBeUndefined();
  });

  it('clamps prompterWindowBounds', () => {
    const result = sanitizePatch({
      prompterWindowBounds: { x: -100, y: -100, width: 50, height: 100 },
    });
    expect(result.prompterWindowBounds).toEqual({ x: -100, y: -100, width: 200, height: 150 });
  });
});

describe('toSegments / segmentsToRaw round-trip', () => {
  it('round-trips empty', () => {
    expect(segmentsToRaw(toSegments(''))).toBe('');
  });

  it('round-trips plain text', () => {
    const text = 'hello world';
    expect(segmentsToRaw(toSegments(text))).toBe(text);
  });

  it('round-trips array of segments', () => {
    const segments = [{ text: 'hello ' }, { text: 'world' }];
    expect(segmentsToRaw(toSegments(segments))).toBe('hello world');
  });
});
