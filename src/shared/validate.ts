import type { PrompterState } from './types';
import { DEFAULT_SETTINGS, MAX_WPM } from './types';

export const SETTINGS_RANGES: Record<string, [number, number]> = {
  wpm: [1, MAX_WPM],
  fontSize: [18, 140],
  lineHeight: [1.1, 2.2],
  readingLinePos: [20, 90],
  topMargin: [0, 40],
  bottomMargin: [0, 60],
};
export const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

export function sanitizeSettings(
  settings: unknown,
  base: PrompterState['settings'],
): PrompterState['settings'] {
  const out: Record<string, unknown> = { ...base };
  if (!settings || typeof settings !== 'object' || Array.isArray(settings))
    return out as unknown as PrompterState['settings'];
  const s = settings as Record<string, unknown>;
  for (const [key, [min, max]] of Object.entries(SETTINGS_RANGES)) {
    if (typeof s[key] === 'number' && Number.isFinite(s[key])) {
      out[key] = Math.min(max, Math.max(min, s[key] as number));
    }
  }
  for (const key of ['mirror', 'highlightLine', 'showReadingLine', 'alwaysOnTop']) {
    if (typeof s[key] === 'boolean') out[key] = s[key];
  }
  if (typeof s.countdown === 'number' && [0, 3, 5].includes(s.countdown)) {
    out.countdown = s.countdown;
  }
  if (typeof s.textColor === 'string' && HEX_COLOR_RE.test(s.textColor))
    out.textColor = s.textColor;
  if (typeof s.backgroundColor === 'string' && HEX_COLOR_RE.test(s.backgroundColor))
    out.backgroundColor = s.backgroundColor;
  if (typeof s.fontFamily === 'string' && s.fontFamily.length > 0 && s.fontFamily.length <= 200) {
    out.fontFamily = s.fontFamily;
  }
  return out as unknown as PrompterState['settings'];
}

export const MAX_SCROLL_PX = 1e8;

export function sanitizePatch(
  patch: unknown,
  baseSettings: PrompterState['settings'] = DEFAULT_SETTINGS,
): Partial<PrompterState> {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return {};
  const p = patch as Record<string, unknown>;
  const out: Partial<PrompterState> = {};
  if (typeof p.text === 'string') {
    out.text = p.text.slice(0, 200_000);
  } else if (Array.isArray(p.text)) {
    out.text = p.text.slice(0, 200_000);
  }
  if (typeof p.reverse === 'boolean') out.reverse = p.reverse;
  if (typeof p.playing === 'boolean') out.playing = p.playing;
  if (typeof p.locked === 'boolean') out.locked = p.locked;
  if (p.scriptPositions !== undefined && p.scriptPositions !== null) {
    const sp = p.scriptPositions as Record<string, unknown>;
    if (typeof sp === 'object' && !Array.isArray(sp)) {
      const cleaned: Record<string, number> = {};
      for (const [key, val] of Object.entries(sp)) {
        if (typeof val === 'number' && Number.isFinite(val) && val >= 0) {
          cleaned[key] = Math.round(val);
        }
      }
      out.scriptPositions = cleaned;
    }
  }
  if (p.countdown === null || (typeof p.countdown === 'number' && p.countdown >= 0)) {
    out.countdown = p.countdown;
  }
  if (typeof p.scrollPx === 'number' && Number.isFinite(p.scrollPx)) {
    out.scrollPx = Math.min(MAX_SCROLL_PX, Math.max(0, p.scrollPx));
  }
  if (typeof p.maxScroll === 'number' && Number.isFinite(p.maxScroll)) {
    out.maxScroll = Math.min(MAX_SCROLL_PX, Math.max(0, p.maxScroll));
  }
  if (p.settings !== undefined) {
    out.settings = sanitizeSettings(p.settings, baseSettings);
  }
  if (p.prompterMode === 'fullscreen' || p.prompterMode === 'window') {
    out.prompterMode = p.prompterMode;
  }
  if (p.prompterWindowBounds !== undefined && p.prompterWindowBounds !== null) {
    const b = p.prompterWindowBounds as Record<string, unknown>;
    if (
      typeof b.x === 'number' &&
      typeof b.y === 'number' &&
      typeof b.width === 'number' &&
      typeof b.height === 'number'
    ) {
      const bounds = {
        x: Math.round(b.x),
        y: Math.round(b.y),
        width: Math.min(10000, Math.max(200, Math.round(b.width))),
        height: Math.min(10000, Math.max(150, Math.round(b.height))),
      };
      if (
        Number.isFinite(bounds.x) &&
        Number.isFinite(bounds.y) &&
        Number.isFinite(bounds.width) &&
        Number.isFinite(bounds.height)
      ) {
        out.prompterWindowBounds = bounds;
      }
    }
  }
  return out;
}
