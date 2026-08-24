import { contextBridge, ipcRenderer } from 'electron';
import type { PrompterState, DisplayInfo, ScrollReport, ImportResult } from '../shared/types';

const api = {
  getState: (): Promise<PrompterState> => ipcRenderer.invoke('state:get'),
  patchState: (patch: Partial<PrompterState>): void => {
    ipcRenderer.send('state:patch', patch);
  },
  onState: (cb: (state: PrompterState) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, state: PrompterState): void => cb(state);
    ipcRenderer.on('state', listener);
    return () => {
      ipcRenderer.removeListener('state', listener);
    };
  },
  onScrollReport: (cb: (report: ScrollReport) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, report: ScrollReport): void => cb(report);
    ipcRenderer.on('scroll-report', listener);
    return () => {
      ipcRenderer.removeListener('scroll-report', listener);
    };
  },
  onDisplaysChanged: (cb: () => void): (() => void) => {
    const listener = (): void => cb();
    ipcRenderer.on('displays:changed', listener);
    return () => {
      ipcRenderer.removeListener('displays:changed', listener);
    };
  },
  onPrompterViewport: (cb: (viewport: { w: number; h: number }) => void): (() => void) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      viewport: { w: number; h: number },
    ): void => cb(viewport);
    ipcRenderer.on('prompter:viewport', listener);
    return () => ipcRenderer.removeListener('prompter:viewport', listener);
  },
  listDisplays: (): Promise<DisplayInfo[]> => ipcRenderer.invoke('displays:list'),
  openPrompter: (displayId: number, mode: 'fullscreen' | 'window'): void => {
    ipcRenderer.send('prompter:open', displayId, mode);
  },
  closePrompter: (): void => {
    ipcRenderer.send('prompter:close');
  },
  importText: (): Promise<ImportResult> => ipcRenderer.invoke('import:txt'),
  reportScroll: (report: ScrollReport): void => {
    ipcRenderer.send('prompter:scroll', report);
  },
  getWindowKind: (): Promise<string> => ipcRenderer.invoke('window:kind'),
  checkForUpdates: (): Promise<void> => ipcRenderer.invoke('updates:check'),
  onUpdateAvailable: (cb: () => void): (() => void) => {
    const listener = (): void => cb();
    ipcRenderer.on('updates:available', listener);
    return () => {
      ipcRenderer.removeListener('updates:available', listener);
    };
  },
  onUpdateNotAvailable: (cb: () => void): (() => void) => {
    const listener = (): void => cb();
    ipcRenderer.on('updates:not-available', listener);
    return () => {
      ipcRenderer.removeListener('updates:not-available', listener);
    };
  },
  onUpdateError: (cb: (message: string) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, message: string): void => cb(message);
    ipcRenderer.on('updates:error', listener);
    return () => {
      ipcRenderer.removeListener('updates:error', listener);
    };
  },
  onUpdateProgress: (cb: () => void): (() => void) => {
    const listener = (): void => cb();
    ipcRenderer.on('updates:progress', listener);
    return () => {
      ipcRenderer.removeListener('updates:progress', listener);
    };
  },
};

export type PrompterApi = typeof api;

contextBridge.exposeInMainWorld('prompterApi', api);
