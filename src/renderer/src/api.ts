import { DEFAULT_SETTINGS } from '../../shared/types';
import type { PrompterState, DisplayInfo, ScrollReport, ImportResult } from '@shared/types';

declare global {
  interface Window {
    __prompterDebug?: {
      local: PrompterState;
      patchState: (patch: Partial<PrompterState>) => void;
    };
  }
}

// Заглушка на случай запуска в обычном браузере (без Electron preload):
// окна полностью работоспособны, но не синхронизированы между собой.
// Fallback строится один раз на страницу (singleton), чтобы состояние
// переживало повторные рендеры.
let cachedSingleton: ReturnType<typeof buildFallback> | null = null;

function buildFallback() {
  const local: PrompterState = {
    text: '',
    seekId: 0,
    settings: { ...DEFAULT_SETTINGS },
    playing: false,
    reverse: false,
    scrollPx: 0,
    maxScroll: 0,
    prompterOpen: true,
    prompterMode: 'fullscreen',
    countdown: null,
    locked: false,
    scriptPositions: {},
  };

  const listeners: Array<(s: PrompterState) => void> = [];
  const scrollListeners: Array<(r: ScrollReport) => void> = [];

  const patchState = (patch: Partial<PrompterState>): void => {
    if (patch.text !== undefined && patch.text !== local.text) {
      Object.assign(local, { scrollPx: 0, maxScroll: 0, playing: false, countdown: null });
      local.seekId++;
    }
    Object.assign(local, patch);
    if (patch.scrollPx !== undefined) {
      local.seekId++;
      local.playing = false;
      local.countdown = null;
    }
    listeners.forEach((cb) => cb({ ...local }));
  };

  window.__prompterDebug = { local, patchState };

  return {
    getState: (): Promise<PrompterState> => Promise.resolve({ ...local }),
    patchState,
    onState: (cb: (s: PrompterState) => void): (() => void) => {
      listeners.push(cb);
      return () => {
        const i = listeners.indexOf(cb);
        if (i >= 0) listeners.splice(i, 1);
      };
    },
    onScrollReport: (cb: (r: ScrollReport) => void): (() => void) => {
      scrollListeners.push(cb);
      return () => {
        const i = scrollListeners.indexOf(cb);
        if (i >= 0) scrollListeners.splice(i, 1);
      };
    },
    onDisplaysChanged: (): (() => void) => () => undefined,
    onPrompterViewport: (): (() => void) => () => undefined,
    listDisplays: (): Promise<DisplayInfo[]> =>
      Promise.resolve([
        {
          id: 1,
          label: 'Основной',
          primary: true,
          bounds: { x: 0, y: 0, width: 1920, height: 1080 },
          scaleFactor: 1,
        },
      ]),
    openPrompter: (): void => undefined,
    closePrompter: (): void => undefined,
    importText: (): Promise<ImportResult> =>
      Promise.resolve({ ok: false, error: 'Импорт доступен только в приложении' }),
    reportScroll: (r: ScrollReport): void => scrollListeners.forEach((cb) => cb(r)),
    getWindowKind: (): Promise<string> => Promise.resolve('operator'),
    checkForUpdates: (): Promise<void> => Promise.resolve(),
    onUpdateAvailable: (): (() => void) => () => undefined,
    onUpdateNotAvailable: (): (() => void) => () => undefined,
    onUpdateError:
      (_cb: (message: string) => void): (() => void) =>
      () =>
        undefined,
    onUpdateProgress: (): (() => void) => () => undefined,
  };
}

export function getApi() {
  const real = window.prompterApi;
  if (real) return real;

  if (!cachedSingleton) {
    cachedSingleton = buildFallback();
  }
  return cachedSingleton;
}
