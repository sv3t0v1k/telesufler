export interface AppSettings {
  wpm: number;
  fontSize: number;
  fontFamily: string;
  lineHeight: number;
  mirror: boolean;
  highlightLine: boolean;
  showReadingLine: boolean;
  readingLinePos: number;
  topMargin: number;
  bottomMargin: number;
  textColor: string;
  backgroundColor: string;
  alwaysOnTop: boolean;
}

export const DEFAULT_SETTINGS: AppSettings = {
  wpm: 120,
  fontSize: 46,
  fontFamily: 'Georgia, "Times New Roman", serif',
  lineHeight: 1.6,
  mirror: false,
  highlightLine: true,
  showReadingLine: false,
  readingLinePos: 60,
  topMargin: 12,
  bottomMargin: 30,
  textColor: '#ffffff',
  backgroundColor: '#000000',
  alwaysOnTop: false,
};

export interface FormattedSegment {
  text: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  stress?: boolean;
  align?: 'left' | 'center' | 'right';
}

export function toSegments(text: unknown): FormattedSegment[] {
  if (Array.isArray(text)) {
    return text.map((s) => ({
      text: String((s as FormattedSegment).text ?? ''),
      bold: !!(s as FormattedSegment).bold,
      italic: !!(s as FormattedSegment).italic,
      underline: !!(s as FormattedSegment).underline,
      stress: !!(s as FormattedSegment).stress,
      align: (s as FormattedSegment).align ?? 'left',
    }));
  }
  const raw = typeof text === 'string' ? text : '';
  return raw ? [{ text: raw }] : [];
}

export function segmentsToRaw(segments: FormattedSegment[]): string {
  return segments.map((s) => s.text).join('');
}

export interface PrompterState {
  text: string | FormattedSegment[];
  settings: AppSettings;
  playing: boolean;
  scrollPx: number;
  maxScroll: number;
  prompterOpen: boolean;
  prompterMode: 'fullscreen' | 'window';
  prompterWindowBounds?: { x: number; y: number; width: number; height: number };
}

export interface DisplayInfo {
  id: number;
  label: string;
  primary: boolean;
  bounds: { x: number; y: number; width: number; height: number };
  scaleFactor: number;
}

export const MAX_TEXT_LENGTH = 200_000;
export const MAX_IMPORT_BYTES = 25 * 1024 * 1024;

export interface ScrollReport {
  scrollPx: number;
  maxScroll: number;
  viewportW: number;
}

export type ImportResult = { ok: true; text: string } | { ok: false; error: string };

export interface ViewportBounds {
  w: number;
  h: number;
}

export interface PrompterApi {
  getState: () => Promise<PrompterState>;
  patchState: (patch: Partial<PrompterState>) => void;
  onState: (cb: (state: PrompterState) => void) => () => void;
  listDisplays: () => Promise<DisplayInfo[]>;
  openPrompter: (displayId: number, mode: 'fullscreen' | 'window') => void;
  closePrompter: () => void;
  importText: () => Promise<ImportResult>;
  reportScroll: (report: ScrollReport) => void;
  getWindowKind: () => string;
  onPrompterViewport: (cb: (viewport: ViewportBounds) => void) => () => void;
  checkForUpdates: () => Promise<void>;
  onUpdateAvailable: (cb: () => void) => () => void;
  onUpdateNotAvailable: (cb: () => void) => () => void;
  onUpdateError: (cb: (message: string) => void) => () => void;
  onUpdateProgress: (cb: () => void) => () => void;
}
