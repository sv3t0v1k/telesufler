import type { FormattedSegment } from '@shared/types';
import { LETTER_SPACING_EM } from './geometry';

let measureCtx: CanvasRenderingContext2D | null = null;
function getMeasureCtx(): CanvasRenderingContext2D {
  if (!measureCtx) measureCtx = document.createElement('canvas').getContext('2d')!;
  return measureCtx;
}

function withLetterSpacing<T>(fn: () => T): T {
  const ctx = getMeasureCtx();
  const prev = ctx.letterSpacing;
  ctx.letterSpacing = `${LETTER_SPACING_EM}em`;
  try {
    return fn();
  } finally {
    ctx.letterSpacing = prev;
  }
}

const MAX_CACHE_ENTRIES = 12;
const cache = new Map<string, LineInfo[]>();
function withCache(key: string, compute: () => LineInfo[]): LineInfo[] {
  const hit = cache.get(key);
  if (hit) return hit;
  if (cache.size >= MAX_CACHE_ENTRIES) cache.clear();
  const value = compute();
  cache.set(key, value);
  return value;
}

function hashSegments(segments: FormattedSegment[]): string {
  const text = segments.map((s) => s.text).join('');
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

function measureWordWidth(word: string, fontSize: number, fontFamily: string): number {
  const ctx = getMeasureCtx();
  ctx.font = `${fontSize}px ${fontFamily}`;
  return withLetterSpacing(() => ctx.measureText(word + ' ').width);
}

export interface LineInfo {
  text: string;
  words: Array<{ word: string; segIndex: number }>;
}

export function breakLines(
  segments: FormattedSegment[],
  fontSize: number,
  fontFamily: string,
  width: number,
): LineInfo[] {
  const key = `${hashSegments(segments)}:${fontSize}:${fontFamily}:${Math.round(width * 10)}`;
  return withCache(key, () => {
    if (segments.length === 0) return [{ text: '', words: [] }];

    const lines: LineInfo[] = [];
    let lineWords: Array<{ word: string; segIndex: number }> = [];

    for (let segIdx = 0; segIdx < segments.length; segIdx++) {
      const seg = segments[segIdx];
      const parts = seg.text.split(/\r?\n/);

      for (let p = 0; p < parts.length; p++) {
        const words = parts[p].split(/\s+/).filter(Boolean);

        for (const word of words) {
          const candidateWords =
            lineWords.length > 0
              ? [...lineWords, { word, segIndex: segIdx }]
              : [{ word, segIndex: segIdx }];

          const candidateWidth = candidateWords.reduce((sum, w) => {
            return sum + measureWordWidth(w.word, fontSize, fontFamily);
          }, 0);

          if (lineWords.length > 0 && candidateWidth > width - Math.max(1, fontSize * 0.02)) {
            lines.push({
              text: lineWords.map((w) => w.word).join(' '),
              words: lineWords.map((w) => ({ word: w.word, segIndex: w.segIndex })),
            });
            lineWords = [{ word, segIndex: segIdx }];
          } else {
            lineWords.push({ word, segIndex: segIdx });
          }
        }

        if (p < parts.length - 1) {
          if (lineWords.length > 0) {
            lines.push({
              text: lineWords.map((w) => w.word).join(' '),
              words: lineWords.map((w) => ({ word: w.word, segIndex: w.segIndex })),
            });
            lineWords = [];
          }
          if (parts[p + 1].length === 0) {
            lines.push({ text: '', words: [] });
          }
        }
      }
    }

    if (lineWords.length > 0) {
      lines.push({
        text: lineWords.map((w) => w.word).join(' '),
        words: lineWords.map((w) => ({ word: w.word, segIndex: w.segIndex })),
      });
    }

    return lines;
  });
}

export function measureWordPx(
  segments: FormattedSegment[],
  fontSize: number,
  fontFamily: string,
): number {
  const flatWords: string[] = [];
  for (let segIdx = 0; segIdx < segments.length; segIdx++) {
    const parts = segments[segIdx].text.split(/\r?\n/);
    for (let p = 0; p < parts.length; p++) {
      const words = parts[p].split(/\s+/).filter(Boolean);
      for (const w of words) {
        flatWords.push(w);
      }
    }
  }
  if (flatWords.length === 0) return fontSize * 0.55;
  const total = flatWords.reduce((sum, w) => sum + measureWordWidth(w, fontSize, fontFamily), 0);
  return total / flatWords.length;
}

export function fmtClass(_seg: FormattedSegment): string {
  return '';
}
