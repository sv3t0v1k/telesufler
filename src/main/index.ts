import { app, BrowserWindow, ipcMain, screen, dialog, utilityProcess } from 'electron';
import { autoUpdater } from 'electron-updater';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import {
  DEFAULT_SETTINGS,
  MAX_IMPORT_BYTES,
  MAX_TEXT_LENGTH,
  type FormattedSegment,
  type ImportResult,
  type PrompterState,
  type DisplayInfo,
  type ScrollReport,
} from '../shared/types';
import { sanitizePatch } from '../shared/validate';

// ---------------------------------------------------------------------------
// Простой файловый логгер (append, ротация не требуется для тестовых целей)
// ---------------------------------------------------------------------------
const LOG_PATH = path.join(app.getPath('userData'), 'telesufler.log');
function logLine(level: 'INFO' | 'WARN' | 'ERROR', message: string): void {
  const line = `[${new Date().toISOString()}] [${level}] ${message}\n`;
  try {
    fs.appendFileSync(LOG_PATH, line);
  } catch {
    // ignore
  }
}

// ---------------------------------------------------------------------------
// Персистентное хранилище: JSON-файл в userData
// ---------------------------------------------------------------------------
const STORE_PATH = path.join(app.getPath('userData'), 'prompter-state.json');
const STORE_TMP = `${STORE_PATH}.tmp`;
const STORE_BAK = `${STORE_PATH}.bak`;

const FALLBACK_STATE: PrompterState = {
  text: '',
  seekId: 0,
  settings: { ...DEFAULT_SETTINGS },
  playing: false,
  reverse: false,
  scrollPx: 0,
  maxScroll: 0,
  prompterOpen: false,
  prompterMode: 'fullscreen',
  countdown: null,
  locked: false,
  scriptPositions: {},
};

function parseStateFile(filePath: string): unknown {
  try {
    if (!fs.existsSync(filePath)) return null;
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return parsed;
  } catch (err) {
    console.error('Не удалось прочитать состояние:', err);
    return null;
  }
}

// Сохранённый файл может быть подправлен/повреждён — прогоняем его через ту же
// валидацию, что и IPC-патчи (белый список, диапазоны, hex), чтобы отравленное
// состояние (огромные fontSize/wpm/scrollPx) не попадало на старте в state.
let validPrimary = false;
function loadState(): PrompterState {
  const primary = parseStateFile(STORE_PATH);
  validPrimary = primary !== null;
  const raw = primary ?? parseStateFile(STORE_BAK); // при повреждении основного файла — из резервной копии
  if (!raw) return { ...FALLBACK_STATE };
  const p = sanitizePatch(raw, DEFAULT_SETTINGS);
  return { ...FALLBACK_STATE, ...p, settings: { ...DEFAULT_SETTINGS, ...(p.settings ?? {}) } };
}

// Атомарная запись: сначала во временный файл, затем rename (перезапись
// атомарна на той же файловой системе) — состояние не потеряется при сбое.
function writeStateAtomically(filePath: string, data: string): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(STORE_TMP, data, 'utf8');
  fs.renameSync(STORE_TMP, filePath);
  validPrimary = true;
}

// Persist с дебаунсом: настройки меняются часто (слайдеры), писать на каждый
// тик дорого. Пишем не чаще раза в 300 мс + при выходе из приложения.
let persistTimer: ReturnType<typeof setTimeout> | null = null;
let dirty = false;
let lastSavedAt = Date.now();

function persist(): void {
  dirty = true;
  if (persistTimer) return;
  persistTimer = setTimeout(() => {
    persistTimer = null;
    if (!dirty) return;
    dirty = false;
    try {
      const data = JSON.stringify(state, null, 2);
      if (validPrimary && fs.existsSync(STORE_PATH)) {
        fs.copyFileSync(STORE_PATH, STORE_BAK);
      }
      writeStateAtomically(STORE_PATH, data);
      lastSavedAt = Date.now();
    } catch (err) {
      console.error('Не удалось сохранить состояние:', err);
    }
  }, 300);
}

function flushPersist(): void {
  if (persistTimer) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
  if (!dirty) return;
  dirty = false;
  try {
    writeStateAtomically(STORE_PATH, JSON.stringify(state, null, 2));
  } catch (err) {
    console.error('Не удалось сохранить состояние:', err);
  }
}

// ---------------------------------------------------------------------------
// Единый источник состояния (single source of truth)
// ---------------------------------------------------------------------------
// Внимание: state инициализируется ПОСЛЕ объявления sanitizePatch/sanitizeSettings
// (см. ниже) — loadState гоняет сохранённый файл через валидацию, а она ссылается
// на константы SETTINGS_RANGES/MAX_SCROLL_PX, иначе был бы TDZ ReferenceError.

let operatorWindow: BrowserWindow | null = null;
let prompterWindow: BrowserWindow | null = null;
let prompterWindowMode: 'fullscreen' | 'window' | null = null;
let selectedDisplayId: number | null = null;
let lastReport: ScrollReport | null = null;

function broadcast(): void {
  const snapshot = { ...state };
  for (const win of [operatorWindow, prompterWindow]) {
    if (win && !win.isDestroyed()) {
      win.webContents.send('state', snapshot);
    }
  }
}

function updateState(patch: Partial<PrompterState>): void {
  const changedText = patch.text !== undefined && patch.text !== state.text;
  if (changedText || patch.scrollPx !== undefined) {
    patch.seekId = state.seekId + 1;
  }
  if (patch.scrollPx !== undefined) {
    patch.playing = false;
    patch.countdown = null;
  }
  if (changedText && patch.text !== undefined) {
    // При смене текста сбрасываем транспорт в начало, остальные поля патча
    // (например, settings) применяем целиком — не теряем их.
    const { text, ...rest } = patch;

    // Сохраняем позицию текущего скрипта перед переключением
    const prevKey = textKey(state.text);
    const positions: Record<string, number> = Object.fromEntries(
      Object.entries(state.scriptPositions)
        .filter(([id]) => /^[a-f0-9]{64}$/.test(id))
        .slice(-255),
    );
    if (prevKey) {
      delete positions[prevKey];
      positions[prevKey] = state.scrollPx;
    }

    // Восстанавливаем позицию нового скрипта
    const newKey = textKey(text);
    const restoredScroll = newKey && positions[newKey] ? positions[newKey] : 0;

    state = {
      ...state,
      ...rest,
      text,
      scrollPx: restoredScroll,
      maxScroll: 0,
      reverse: false,
      playing: patch.playing ?? false,
      countdown: patch.countdown ?? null,
      scriptPositions: positions,
    };
  } else {
    state = { ...state, ...patch };
  }
  if (!state.prompterOpen) {
    state = { ...state, playing: false, countdown: null };
  }
  persist();
  broadcast();
}

// Два выпуска одинаковой длины могут иметь одну и ту же заставку.
function textKey(text: string | FormattedSegment[]): string | null {
  const raw = typeof text === 'string' ? text : text.map((s) => s.text).join('');
  if (!raw) return null;
  return createHash('sha256').update(raw).digest('hex');
}

// ---------------------------------------------------------------------------
// Валидация входящих патчей из рендера: белый список полей, типы и диапазоны.
// Защита от поломки состояния, некорректных значений и прототип-поллюции.
// ---------------------------------------------------------------------------

let state: PrompterState = loadState();

// ---------------------------------------------------------------------------
// Окна
// ---------------------------------------------------------------------------
function hardenWindow(win: BrowserWindow): void {
  // Запрещаем уводить окно на посторонние URL и всплывающие окна.
  // Навигация в приложении не используется (loadFile/loadURL на старте
  // событие will-navigate НЕ порождают) — блокируем всё.
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event) => {
    event.preventDefault();
  });
}

function loadRenderer(win: BrowserWindow, page: string): void {
  const devUrl = process.env['ELECTRON_RENDERER_URL'];
  if (devUrl) {
    win.loadURL(`${devUrl}/${page}.html`);
  } else {
    win.loadFile(path.join(__dirname, `../renderer/${page}.html`));
  }
}

function createOperatorWindow(): void {
  operatorWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 940,
    minHeight: 600,
    title: 'Телесуфлер — оператор',
    backgroundColor: '#090c12',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
    },
  });
  hardenWindow(operatorWindow);
  loadRenderer(operatorWindow, 'operator');

  operatorWindow.on('closed', () => {
    operatorWindow = null;
    if (prompterWindow) prompterWindow.close();
    if (process.platform !== 'darwin') app.quit();
  });
}

function sendPrompterViewport(win: BrowserWindow): void {
  if (win.isDestroyed()) return;
  try {
    const b = win.getContentBounds();
    win.webContents.send('prompter:viewport', { w: b.width, h: b.height });
  } catch {
    // окно может быть в процессе закрытия
  }
}

function createPrompterWindow(displayId: number | null, mode: 'fullscreen' | 'window'): void {
  const displays = screen.getAllDisplays();
  const display =
    displays.find((d) => d.id === displayId) ??
    displays.find((d) => d.id === selectedDisplayId) ??
    screen.getPrimaryDisplay();

  selectedDisplayId = display.id;

  const isWindow = mode === 'window';
  prompterWindowMode = mode;

  // Снапшот размеров окна — снимаем в 'close' (окно ещё цело), сохраняем в 'closed'.
  let windowBoundsOnClose: { x: number; y: number; width: number; height: number } | null = null;

  let win: BrowserWindow;

  if (isWindow) {
    const savedBounds = state.prompterWindowBounds;
    const w = savedBounds?.width && savedBounds.width >= 200 ? savedBounds.width : 1280;
    const h = savedBounds?.height && savedBounds.height >= 150 ? savedBounds.height : 720;
    // Центрируем на выбранном дисплее, если нет сохранённой позиции; если есть —
    // восстанавливаем, но только если она попадает хотя бы частично на выбранный экран.
    const allBounds = [display.workArea];
    const onScreen =
      savedBounds &&
      allBounds.some((area) => {
        const x = savedBounds.x,
          y = savedBounds.y;
        return (
          x < area.x + area.width &&
          x + savedBounds.width > area.x &&
          y < area.y + area.height &&
          y + savedBounds.height > area.y
        );
      });
    const x = onScreen
      ? savedBounds.x
      : Math.round(display.workArea.x + (display.workArea.width - w) / 2);
    const y = onScreen
      ? savedBounds.y
      : Math.round(display.workArea.y + (display.workArea.height - h) / 2);

    win = new BrowserWindow({
      x,
      y,
      width: w,
      height: h,
      minWidth: 480,
      minHeight: 270,
      frame: true,
      resizable: true,
      movable: true,
      minimizable: true,
      maximizable: true,
      fullscreenable: false,
      alwaysOnTop: state.settings.alwaysOnTop,
      skipTaskbar: false,
      backgroundColor: state.settings.backgroundColor,
      title: 'Телесуфлер',
      webPreferences: {
        preload: path.join(__dirname, '../preload/index.js'),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webSecurity: true,
      },
    });

    // Снимаем размеры в 'close' — окно ещё живо
    win.on('close', () => {
      try {
        const b = win.getBounds();
        windowBoundsOnClose = { x: b.x, y: b.y, width: b.width, height: b.height };
      } catch {
        /* окно может быть уже невалидно */
      }
    });
  } else {
    const { x, y, width, height } = display.bounds;
    win = new BrowserWindow({
      x,
      y,
      width,
      height,
      frame: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      alwaysOnTop: true,
      skipTaskbar: true,
      backgroundColor: state.settings.backgroundColor,
      title: 'Телесуфлер',
      webPreferences: {
        preload: path.join(__dirname, '../preload/index.js'),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webSecurity: true,
      },
    });
    win.setAlwaysOnTop(true, 'screen-saver');
    win.setMenu(null);
    if (process.platform === 'darwin') {
      win.setSimpleFullScreen(true);
    }
  }

  prompterWindow = win;
  hardenWindow(win);
  loadRenderer(win, 'prompter');

  // Отправляем актуальные content bounds в рендерер после загрузки
  // и при любом изменении размера/полноэкранного состояния.
  const syncViewport = (): void => sendPrompterViewport(win);
  win.webContents.on('render-process-gone', (_event, details) => {
    if (prompterWindow !== win || win.isDestroyed()) return;
    logLine('ERROR', 'Сбой окна суфлера ' + details.reason);
    win.destroy();
  });
  win.webContents.on('did-finish-load', syncViewport);
  win.on('resize', syncViewport);
  win.on('enter-full-screen', syncViewport);
  win.on('leave-full-screen', syncViewport);

  win.on('closed', () => {
    if (prompterWindow === win) {
      prompterWindow = null;
      lastReport = null;
      prompterWindowMode = null;
      const patch: Partial<PrompterState> = {
        prompterOpen: false,
        playing: false,
        countdown: null,
      };
      if (windowBoundsOnClose) patch.prompterWindowBounds = windowBoundsOnClose;
      state = { ...state, ...patch };
      persist();
      broadcast();
    }
  });

  state = { ...state, prompterOpen: true };
  persist();
  broadcast();
}

// ---------------------------------------------------------------------------
// IPC
// ---------------------------------------------------------------------------
function listDisplays(): DisplayInfo[] {
  return screen.getAllDisplays().map((d) => ({
    id: d.id,
    label: d.label || `Дисплей ${d.bounds.width}x${d.bounds.height}`,
    primary: d.id === screen.getPrimaryDisplay().id,
    bounds: { ...d.bounds },
    scaleFactor: d.scaleFactor,
  }));
}

// ---------------------------------------------------------------------------
// Импорт документов: разбор выполняется в изолированном utilityProcess
// (см. importWorker.ts) с лимитами распаковки/страниц и таймаутом — zip-бомба
// или патологический PDF не могут уронить главный процесс.
// ---------------------------------------------------------------------------
const IMPORT_WORKER_PATH = path.join(__dirname, 'importWorker.js');
const IMPORT_TIMEOUT_MS = 20_000;

function parseWithWorker(filePath: string): Promise<ImportResult> {
  return new Promise((resolve) => {
    try {
      const worker = utilityProcess.fork(IMPORT_WORKER_PATH, [], {
        serviceName: 'telesufler-import',
        // Жёсткий потолок памяти на разбор; при превышении worker падает сам.
        execArgv: ['--max-old-space-size=256'],
        stdio: 'ignore',
      });
      let settled = false;
      const finish = (result: ImportResult): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try {
          worker.kill();
        } catch {
          // уже завершён
        }
        resolve(result);
      };
      const timer = setTimeout(() => {
        finish({ ok: false, error: 'Файл слишком сложный для разбора' });
      }, IMPORT_TIMEOUT_MS);
      worker.on('message', (message) => {
        const msg = message as { id?: number; result?: ImportResult } | null;
        if (msg && msg.id === 1 && msg.result) finish(msg.result);
      });
      worker.on('exit', () => {
        finish({ ok: false, error: 'Не удалось разобрать файл' });
      });
      worker.postMessage({ id: 1, filePath });
    } catch {
      resolve({ ok: false, error: 'Не удалось запустить чтение файла' });
    }
  });
}

const IMPORTABLE_EXTENSIONS = new Set([
  '.docx',
  '.pdf',
  '.rtf',
  '.txt',
  '.md',
  '.markdown',
  '.srt',
  '.vtt',
  '.sub',
]);

function registerIpc(): void {
  ipcMain.handle('state:get', (event) => {
    if (event.sender === operatorWindow?.webContents && lastReport?.seekId === state.seekId) {
      event.sender.send('scroll-report', lastReport);
    }
    return state;
  });
  ipcMain.handle('displays:list', () => listDisplays());
  ipcMain.handle('window:kind', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    return win === prompterWindow ? 'prompter' : 'operator';
  });
  ipcMain.handle('import:txt', async (): Promise<ImportResult> => {
    const owner = operatorWindow;
    if (!owner) return { ok: false, error: 'Окно оператора не готово' };
    const result = await dialog.showOpenDialog(owner, {
      title: 'Импорт сценария',
      properties: ['openFile'],
      filters: [
        { name: 'Документы', extensions: ['docx', 'pdf', 'rtf', 'txt', 'md', 'srt', 'vtt', 'sub'] },
        { name: 'Word', extensions: ['docx'] },
        { name: 'PDF', extensions: ['pdf'] },
        { name: 'Текстовые файлы', extensions: ['txt', 'md', 'markdown'] },
        { name: 'Субтитры', extensions: ['srt', 'vtt', 'sub'] },
      ],
    });
    if (result.canceled || result.filePaths.length === 0) return { ok: false, error: 'Отменено' };

    const filePath = result.filePaths[0];

    // Лимит размера — защита от гигантских файлов (в т.ч. zip-бомб в DOCX)
    try {
      const info = fs.statSync(filePath);
      if (!info.isFile()) return { ok: false, error: 'Выбран не файл' };
      if (info.size > MAX_IMPORT_BYTES) {
        return {
          ok: false,
          error: `Файл слишком большой (${(info.size / 1024 / 1024).toFixed(1)} МБ, лимит 25 МБ)`,
        };
      }
      const ext = path.extname(filePath).toLowerCase();
      if (!IMPORTABLE_EXTENSIONS.has(ext)) {
        return { ok: false, error: 'Неподдерживаемый формат файла' };
      }
    } catch {
      return { ok: false, error: 'Не удалось прочитать файл' };
    }

    try {
      const raw = await parseWithWorker(filePath);
      if (!raw.ok) return raw;
      return { ok: true, text: raw.text.slice(0, MAX_TEXT_LENGTH) };
    } catch (err) {
      console.error('Ошибка чтения документа:', err);
      return { ok: false, error: 'Не удалось разобрать файл' };
    }
  });

  ipcMain.on('state:patch', (event, patch) => {
    if (
      event.sender !== operatorWindow?.webContents &&
      event.sender !== prompterWindow?.webContents
    )
      return;
    const clean = sanitizePatch(patch, state.settings);
    if (clean.text !== undefined && (state.playing || state.countdown !== null || state.locked))
      return;
    updateState(clean);
    if (
      clean.settings &&
      prompterWindowMode === 'window' &&
      prompterWindow?.isAlwaysOnTop() !== state.settings.alwaysOnTop
    ) {
      prompterWindow?.setAlwaysOnTop(state.settings.alwaysOnTop);
    }
  });

  ipcMain.on(
    'prompter:open',
    (_event, displayId: number | null, mode?: 'fullscreen' | 'window') => {
      const resolvedMode = mode === 'fullscreen' || mode === 'window' ? mode : state.prompterMode;
      const existing = prompterWindow && !prompterWindow.isDestroyed() ? prompterWindow : null;
      if (existing) {
        if (displayId === selectedDisplayId && resolvedMode === prompterWindowMode) return;
        existing.once('closed', () => {
          if (!prompterWindow || prompterWindow.isDestroyed())
            createPrompterWindow(displayId, resolvedMode);
        });
        existing.close();
        return;
      }
      createPrompterWindow(displayId, resolvedMode);
    },
  );

  ipcMain.on('prompter:close', () => {
    prompterWindow?.close();
  });

  ipcMain.on('prompter:scroll', (event, report: ScrollReport) => {
    // Только текущий экран и последняя команда. Старый кадр не отменит «Стоп».
    if (event.sender !== prompterWindow?.webContents || report?.seekId !== state.seekId) return;
    if (
      ![
        report.scrollPx,
        report.maxScroll,
        report.viewportW,
        report.viewportH,
        report.pxPerSec,
      ].every(Number.isFinite)
    )
      return;
    const maxScroll = Math.max(0, report.maxScroll);
    const scrollPx = Math.max(0, Math.min(report.scrollPx, maxScroll));
    // Храним позицию для паузы, смены текста и повторного открытия без эха в движок.
    state = { ...state, scrollPx, maxScroll };
    dirty = true;
    if (state.playing && Date.now() - lastSavedAt >= 5000) persist();
    lastReport = { ...report, scrollPx, maxScroll };
    operatorWindow?.webContents.send('scroll-report', lastReport);
  });

  ipcMain.handle('updates:check', () => {
    autoUpdater.checkForUpdatesAndNotify();
  });
}

// ---------------------------------------------------------------------------
// Жизненный цикл приложения
// ---------------------------------------------------------------------------
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (operatorWindow) {
      if (operatorWindow.isMinimized()) operatorWindow.restore();
      operatorWindow.focus();
    }
  });

  app.whenReady().then(() => {
    // Окно суфлера и воспроизведение не восстанавливаются после перезапуска:
    // сбрасываем «призрак» окна и автозапуск прокрутки.
    state = { ...state, prompterOpen: false, playing: false, reverse: false, countdown: null };
    persist();

    registerIpc();
    createOperatorWindow();

    autoUpdater.checkForUpdatesAndNotify();

    autoUpdater.on('update-available', () => {
      logLine('INFO', 'autoUpdater: update-available');
      operatorWindow?.webContents?.send('updates:available');
    });
    autoUpdater.on('update-not-available', () => {
      logLine('INFO', 'autoUpdater: update-not-available');
      operatorWindow?.webContents?.send('updates:not-available');
    });
    autoUpdater.on('error', (err) => {
      const msg = err instanceof Error ? err.message : String(err);
      logLine('ERROR', `autoUpdater: ${msg}`);
      console.error('[autoUpdater]', msg);
      operatorWindow?.webContents?.send('updates:error', msg);
    });
    autoUpdater.on('download-progress', (_progress) => {
      logLine('INFO', 'autoUpdater: download-progress');
      operatorWindow?.webContents?.send('updates:progress');
    });

    screen.on('display-added', () => {
      broadcast();
      operatorWindow?.webContents.send('displays:changed');
    });
    screen.on('display-removed', () => {
      if (prompterWindow && !prompterWindow.isDestroyed()) {
        const still = screen.getAllDisplays().some((d) => d.id === selectedDisplayId);
        if (!still) prompterWindow.close();
      }
      broadcast();
      operatorWindow?.webContents.send('displays:changed');
    });

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createOperatorWindow();
    });
  });

  app.on('before-quit', () => {
    flushPersist();
  });
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin' || !operatorWindow) {
    app.quit();
  }
});
