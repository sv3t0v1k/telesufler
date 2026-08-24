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
  let h = 0x811c9dc5;
  for (let i = 0; i < segments.length; i++) {
    const s = segments[i];
    h ^= s.text.length;
    h = Math.imul(h, 0x01000193);
    if (s.bold) {
      h ^= 0x1;
      h = Math.imul(h, 0x01000193);
    }
    if (s.italic) {
      h ^= 0x2;
      h = Math.imul(h, 0x01000193);
    }
    if (s.underline) {
      h ^= 0x4;
      h = Math.imul(h, 0x01000193);
    }
    if (s.stress) {
      h ^= 0x8;
      h = Math.imul(h, 0x01000193);
    }
    if (s.align) {
      h ^= s.align.charCodeAt(0);
      h = Math.imul(h, 0x01000193);
    }
  }
  return (h >>> 0).toString(36);
}

function buildFont(s: FormattedSegment): string {
  const style = s.italic ? 'italic' : 'normal';
  const weight = s.bold ? 'bold' : 'normal';
  return `${style} ${weight}`;
}

function measureWordWidth(
  word: string,
  font: string,
  fontSize: number,
  fontFamily: string,
): number {
  const ctx = getMeasureCtx();
  ctx.font = `${font} ${fontSize}px ${fontFamily}`;
  return withLetterSpacing(() => ctx.measureText(word + ' ').width);
}

export interface LineInfo {
  text: string;
  align: 'left' | 'center' | 'right';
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
    if (segments.length === 0) return [{ text: '', align: 'left', words: [] }];

    const lines: LineInfo[] = [];
    let lineWords: Array<{ word: string; font: string; segIndex: number }> = [];
    let lineAlign: 'left' | 'center' | 'right' = 'left';

    for (let segIdx = 0; segIdx < segments.length; segIdx++) {
      const seg = segments[segIdx];
      const parts = seg.text.split(/\r?\n/);
      const font = buildFont(seg);

      for (let p = 0; p < parts.length; p++) {
        const words = parts[p].split(/\s+/).filter(Boolean);

        for (const word of words) {
          const candidateWords =
            lineWords.length > 0
              ? [...lineWords, { word, font, segIndex: segIdx }]
              : [{ word, font, segIndex: segIdx }];

          const candidateWidth = candidateWords.reduce((sum, w) => {
            return sum + measureWordWidth(w.word, w.font, fontSize, fontFamily);
          }, 0);

          if (lineWords.length > 0 && candidateWidth > width - Math.max(1, fontSize * 0.02)) {
            lines.push({
              text: lineWords.map((w) => w.word).join(' '),
              align: lineAlign,
              words: lineWords.map((w) => ({ word: w.word, segIndex: w.segIndex })),
            });
            lineWords = [{ word, font, segIndex: segIdx }];
            lineAlign = (seg.align as 'left' | 'center' | 'right') || 'left';
          } else {
            lineWords.push({ word, font, segIndex: segIdx });
            if (seg.align && seg.align !== 'left') lineAlign = seg.align as 'center' | 'right';
          }
        }

        if (p < parts.length - 1) {
          if (lineWords.length > 0) {
            lines.push({
              text: lineWords.map((w) => w.word).join(' '),
              align: lineAlign,
              words: lineWords.map((w) => ({ word: w.word, segIndex: w.segIndex })),
            });
            lineWords = [];
          }
          lines.push({ text: '', align: lineAlign, words: [] });
          lineAlign = 'left';
        }
      }
    }

    if (lineWords.length > 0) {
      lines.push({
        text: lineWords.map((w) => w.word).join(' '),
        align: lineAlign,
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
  const flatWords: Array<{ word: string; font: string }> = [];
  for (let segIdx = 0; segIdx < segments.length; segIdx++) {
    const seg = segments[segIdx];
    const parts = seg.text.split(/\r?\n/);
    const font = buildFont(seg);
    for (let p = 0; p < parts.length; p++) {
      const words = parts[p].split(/\s+/).filter(Boolean);
      for (const w of words) {
        flatWords.push({ word: w, font });
      }
    }
  }
  if (flatWords.length === 0) return fontSize * 0.55;
  const total = flatWords.reduce(
    (sum, w) => sum + measureWordWidth(w.word, w.font, fontSize, fontFamily),
    0,
  );
  return total / flatWords.length;
}

export function fmtClass(seg: FormattedSegment): string {
  const cls: string[] = [];
  if (seg.bold) cls.push('fmt-bold');
  if (seg.italic) cls.push('fmt-italic');
  if (seg.underline) cls.push('fmt-underline');
  if (seg.stress) cls.push('fmt-stress');
  return cls.join(' ');
}
