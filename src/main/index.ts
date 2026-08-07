import { app, BrowserWindow, ipcMain, screen, dialog } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import mammoth from 'mammoth'
import {
  DEFAULT_SETTINGS,
  MAX_IMPORT_BYTES,
  MAX_TEXT_LENGTH,
  type ImportResult,
  type PrompterState,
  type DisplayInfo,
  type ScrollReport
} from '../shared/types'

// ---------------------------------------------------------------------------
// Персистентное хранилище: JSON-файл в userData
// ---------------------------------------------------------------------------
const STORE_PATH = path.join(app.getPath('userData'), 'prompter-state.json')
const STORE_TMP = `${STORE_PATH}.tmp`
const STORE_BAK = `${STORE_PATH}.bak`

const FALLBACK_STATE: PrompterState = {
  text: '',
  settings: { ...DEFAULT_SETTINGS },
  playing: false,
  scrollPx: 0,
  maxScroll: 0,
  prompterOpen: false
}

function parseStateFile(filePath: string): unknown {
  try {
    if (!fs.existsSync(filePath)) return null
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'))
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
    return parsed
  } catch (err) {
    console.error('Не удалось прочитать состояние:', err)
    return null
  }
}

// Сохранённый файл может быть подправлен/повреждён — прогоняем его через ту же
// валидацию, что и IPC-патчи (белый список, диапазоны, hex), чтобы отравленное
// состояние (огромные fontSize/wpm/scrollPx) не попадало на старте в state.
function loadState(): PrompterState {
  const raw = parseStateFile(STORE_PATH) ?? parseStateFile(STORE_BAK) // при повреждении основного файла — из резервной копии
  if (!raw) return { ...FALLBACK_STATE }
  const p = sanitizePatch(raw, DEFAULT_SETTINGS)
  return { ...FALLBACK_STATE, ...p, settings: { ...DEFAULT_SETTINGS, ...(p.settings ?? {}) } }
}

// Атомарная запись: сначала во временный файл, затем rename (перезапись
// атомарна на той же файловой системе) — состояние не потеряется при сбое.
function writeStateAtomically(filePath: string, data: string): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  fs.writeFileSync(STORE_TMP, data, 'utf8')
  fs.renameSync(STORE_TMP, filePath)
}

// Persist с дебаунсом: настройки меняются часто (слайдеры), писать на каждый
// тик дорого. Пишем не чаще раза в 300 мс + при выходе из приложения.
let persistTimer: ReturnType<typeof setTimeout> | null = null
let dirty = false

function persist(state: PrompterState): void {
  dirty = true
  if (persistTimer) return
  persistTimer = setTimeout(() => {
    persistTimer = null
    if (!dirty) return
    dirty = false
    try {
      const data = JSON.stringify(state, null, 2)
      if (fs.existsSync(STORE_PATH)) {
        fs.copyFileSync(STORE_PATH, STORE_BAK)
      }
      writeStateAtomically(STORE_PATH, data)
    } catch (err) {
      console.error('Не удалось сохранить состояние:', err)
    }
  }, 300)
}

function flushPersist(): void {
  if (persistTimer) {
    clearTimeout(persistTimer)
    persistTimer = null
  }
  if (!dirty) return
  dirty = false
  try {
    writeStateAtomically(STORE_PATH, JSON.stringify(state, null, 2))
  } catch (err) {
    console.error('Не удалось сохранить состояние:', err)
  }
}

// ---------------------------------------------------------------------------
// Единый источник состояния (single source of truth)
// ---------------------------------------------------------------------------
// Внимание: state инициализируется ПОСЛЕ объявления sanitizePatch/sanitizeSettings
// (см. ниже) — loadState гоняет сохранённый файл через валидацию, а она ссылается
// на константы SETTINGS_RANGES/MAX_SCROLL_PX, иначе был бы TDZ ReferenceError.

let operatorWindow: BrowserWindow | null = null
let prompterWindow: BrowserWindow | null = null
let selectedDisplayId: number | null = null

function broadcast(): void {
  const snapshot = { ...state }
  for (const win of [operatorWindow, prompterWindow]) {
    if (win && !win.isDestroyed()) {
      win.webContents.send('state', snapshot)
    }
  }
}

function updateState(patch: Partial<PrompterState>): void {
  if (patch.text !== undefined && patch.text !== state.text) {
    // При смене текста сбрасываем транспорт в начало, остальные поля патча
    // (например, settings) применяем целиком — не теряем их.
    const { text, ...rest } = patch
    state = { ...state, ...rest, text, scrollPx: 0, maxScroll: 0, playing: false }
  } else {
    state = { ...state, ...patch }
  }
  persist(state)
  broadcast()
}

// ---------------------------------------------------------------------------
// Валидация входящих патчей из рендера: белый список полей, типы и диапазоны.
// Защита от поломки состояния, некорректных значений и прототип-поллюции.
// ---------------------------------------------------------------------------
const SETTINGS_RANGES: Record<string, [number, number]> = {
  wpm: [20, 400],
  fontSize: [18, 140],
  lineHeight: [1.1, 2.2],
  readingLinePos: [20, 90],
  topMargin: [0, 40],
  bottomMargin: [0, 60]
}
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/

function sanitizeSettings(settings: unknown, base: PrompterState['settings']): PrompterState['settings'] {
  const out: Record<string, unknown> = { ...base }
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return out as unknown as PrompterState["settings"]
  const s = settings as Record<string, unknown>
  for (const [key, [min, max]] of Object.entries(SETTINGS_RANGES)) {
    if (typeof s[key] === 'number' && Number.isFinite(s[key])) {
      out[key] = Math.min(max, Math.max(min, s[key] as number))
    }
  }
  for (const key of ['mirror', 'highlightLine', 'showReadingLine']) {
    if (typeof s[key] === 'boolean') out[key] = s[key]
  }
  if (typeof s.textColor === 'string' && HEX_COLOR_RE.test(s.textColor)) out.textColor = s.textColor
  if (typeof s.backgroundColor === 'string' && HEX_COLOR_RE.test(s.backgroundColor)) out.backgroundColor = s.backgroundColor
  if (typeof s.fontFamily === 'string' && s.fontFamily.length > 0 && s.fontFamily.length <= 200) {
    out.fontFamily = s.fontFamily
  }
  return out as unknown as PrompterState["settings"]
}

// Верхний предел прокрутки: текст ограничен MAX_TEXT_LENGTH, строки — максимумом
// fontSize*lineHeight. Запас 1e8 px исключает мусорные 1e308 при сохранении OOM-логики.
const MAX_SCROLL_PX = 1e8

function sanitizePatch(patch: unknown, baseSettings: PrompterState['settings'] = state.settings): Partial<PrompterState> {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return {}
  const p = patch as Record<string, unknown>
  const out: Partial<PrompterState> = {}
  if (typeof p.text === 'string') {
    out.text = p.text.slice(0, MAX_TEXT_LENGTH)
  }
  if (typeof p.playing === 'boolean') out.playing = p.playing
  if (typeof p.scrollPx === 'number' && Number.isFinite(p.scrollPx)) {
    out.scrollPx = Math.min(MAX_SCROLL_PX, Math.max(0, Math.round(p.scrollPx)))
  }
  if (typeof p.maxScroll === 'number' && Number.isFinite(p.maxScroll)) {
    out.maxScroll = Math.min(MAX_SCROLL_PX, Math.max(0, Math.round(p.maxScroll)))
  }
  if (p.settings !== undefined) {
    out.settings = sanitizeSettings(p.settings, baseSettings)
  }
  return out
}

let state: PrompterState = loadState()

// ---------------------------------------------------------------------------
// Окна
// ---------------------------------------------------------------------------
function hardenWindow(win: BrowserWindow): void {
  // Запрещаем уводить окно на посторонние URL и всплывающие окна.
  // Навигация в приложении не используется (loadFile/loadURL на старте
  // событие will-navigate НЕ порождают) — блокируем всё.
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (event) => {
    event.preventDefault()
  })
}

function loadRenderer(win: BrowserWindow, page: string): void {
  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (devUrl) {
    win.loadURL(`${devUrl}/${page}.html`)
  } else {
    win.loadFile(path.join(__dirname, `../renderer/${page}.html`))
  }
}

function createOperatorWindow(): void {
  operatorWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 940,
    minHeight: 600,
    title: 'Телесуфлер — оператор',
    backgroundColor: '#101318',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true
    }
  })
  hardenWindow(operatorWindow)
  loadRenderer(operatorWindow, 'operator')

  operatorWindow.on('closed', () => {
    operatorWindow = null
    if (prompterWindow) prompterWindow.close()
    if (process.platform !== 'darwin') app.quit()
  })
}

function createPrompterWindow(displayId: number | null): void {
  const displays = screen.getAllDisplays()
  const display =
    displays.find((d) => d.id === displayId) ?? displays.find((d) => d.id === selectedDisplayId) ?? screen.getPrimaryDisplay()

  selectedDisplayId = display.id
  // Используем workArea: macOS не даёт перекрыть строку меню, из-за чего окно
  // со bounds дисплея (y=0..height) сдвигается вниз и теряет ~39px снизу.
  // workArea исключает меню/док — окно полностью помещается в видимую область.
  const { x, y, width, height } = display.workArea

  const win = new BrowserWindow({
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
      webSecurity: true
    }
  })
  prompterWindow = win
  win.setAlwaysOnTop(true, 'screen-saver')
  win.setMenu(null)
  hardenWindow(win)
  loadRenderer(win, 'prompter')

  win.on('closed', () => {
    // Закрываем только если это всё ещё текущее окно (защита от гонок)
    if (prompterWindow === win) {
      prompterWindow = null
      state = { ...state, prompterOpen: false }
      persist(state)
      broadcast()
    }
  })

  state = { ...state, prompterOpen: true }
  persist(state)
  broadcast()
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
    scaleFactor: d.scaleFactor
  }))
}

// ---------------------------------------------------------------------------
// Импорт документов: DOCX (mammoth), PDF (pdf-parse), RTF, TXT/MD/SRT
// ---------------------------------------------------------------------------

async function extractDocument(filePath: string): Promise<string> {
  const ext = path.extname(filePath).toLowerCase()

  switch (ext) {
    case '.docx': {
      const buffer = fs.readFileSync(filePath)
      const result = await mammoth.extractRawText({ buffer })
      return result.value ?? ''
    }
    case '.pdf': {
      const buffer = fs.readFileSync(filePath)
      const { PDFParse } = await import('pdf-parse')
      const parser = new PDFParse({ data: buffer })
      try {
        const data = await parser.getText()
        return data.text ?? ''
      } finally {
        await parser.destroy()
      }
    }
    case '.rtf': {
      const buffer = fs.readFileSync(filePath, 'utf8')
      return rtfToText(buffer)
    }
    default: {
      // TXT/MD/SRT: читаем как UTF-8, при искажении пробуем Windows-1251/CP866
      const buffer = fs.readFileSync(filePath)
      let text = buffer.toString('utf8')
      if (text.includes('\uFFFD')) {
        const win1251 = decodeWindows1251(buffer)
        text = win1251.includes('\uFFFD') ? text : win1251
      }
      return text
    }
  }
}

// RTF → текст: снимаем управляющие группы и коды (достаточно для сценариев Word)
function rtfToText(rtf: string): string {
  return rtf
    .replace(/{\\fonttbl[^}]*}/g, '')
    .replace(/{\\colortbl[^}]*}/g, '')
    .replace(/{\\stylesheet[^}]*}/g, '')
    .replace(/{\\info[^}]*}/g, '')
    .replace(/\\par[d]?/g, '\n')
    .replace(/\\tab/g, '\t')
    .replace(/\\u(-?\d+)\s?/g, (_m, n) => String.fromCharCode(Number(n)))
    .replace(/\\'([0-9a-fA-F]{2})/g, (_m, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\[a-z]+-?\d* ?/g, '')
    .replace(/[{}\\*]/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

// Декодирование Windows-1251 для старых TXT (важно для русских сценариев).
const win1251Decoder = new TextDecoder('windows-1251')

function decodeWindows1251(buf: Buffer): string {
  return win1251Decoder.decode(buf)
}

const IMPORTABLE_EXTENSIONS = new Set(['.docx', '.pdf', '.rtf', '.txt', '.md', '.markdown', '.srt', '.vtt', '.sub'])

function registerIpc(): void {
  ipcMain.handle('state:get', () => state)
  ipcMain.handle('displays:list', () => listDisplays())
  ipcMain.handle('window:kind', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    return win === prompterWindow ? 'prompter' : 'operator'
  })
  ipcMain.handle('import:txt', async (): Promise<ImportResult> => {
    const owner = operatorWindow
    if (!owner) return { ok: false, error: 'Окно оператора не готово' }
    const result = await dialog.showOpenDialog(owner, {
      title: 'Импорт сценария',
      properties: ['openFile'],
      filters: [
        { name: 'Документы', extensions: ['docx', 'pdf', 'rtf', 'txt', 'md', 'srt', 'vtt', 'sub'] },
        { name: 'Word', extensions: ['docx'] },
        { name: 'PDF', extensions: ['pdf'] },
        { name: 'Текстовые файлы', extensions: ['txt', 'md', 'markdown'] },
        { name: 'Субтитры', extensions: ['srt', 'vtt', 'sub'] }
      ]
    })
    if (result.canceled || result.filePaths.length === 0) return { ok: false, error: 'Отменено' }

    const filePath = result.filePaths[0]

    // Лимит размера — защита от гигантских файлов (в т.ч. zip-бомб в DOCX)
    try {
      const info = fs.statSync(filePath)
      if (!info.isFile()) return { ok: false, error: 'Выбран не файл' }
      if (info.size > MAX_IMPORT_BYTES) {
        return { ok: false, error: `Файл слишком большой (${(info.size / 1024 / 1024).toFixed(1)} МБ, лимит 25 МБ)` }
      }
      const ext = path.extname(filePath).toLowerCase()
      if (!IMPORTABLE_EXTENSIONS.has(ext)) {
        return { ok: false, error: 'Неподдерживаемый формат файла' }
      }
    } catch {
      return { ok: false, error: 'Не удалось прочитать файл' }
    }

    try {
      const raw = await extractDocument(filePath)
      const text = raw.slice(0, MAX_TEXT_LENGTH)
      if (text.trim().length === 0) return { ok: false, error: 'В файле нет текста' }
      return { ok: true, text }
    } catch (err) {
      console.error('Ошибка чтения документа:', err)
      return { ok: false, error: 'Не удалось разобрать файл' }
    }
  })

  ipcMain.on('state:patch', (_event, patch) => {
    updateState(sanitizePatch(patch))
  })

  ipcMain.on('prompter:open', (_event, displayId: number | null) => {
    const existing = prompterWindow && !prompterWindow.isDestroyed() ? prompterWindow : null
    if (existing) {
      if (displayId === null || displayId === selectedDisplayId) return
      existing.once('closed', () => {
        // Повторная проверка: окно могло быть пересоздано другим вызовом
        if (!prompterWindow || prompterWindow.isDestroyed()) createPrompterWindow(displayId)
      })
      existing.close()
      return
    }
    createPrompterWindow(displayId)
  })

  ipcMain.on('prompter:close', () => {
    prompterWindow?.close()
  })

  ipcMain.on('prompter:scroll', (_event, report: ScrollReport) => {
    // Отчёт идёт только в операторское окно (прогресс-бар), НЕ в общее состояние:
    // иначе эхо-цикл дёргал бы позицию при каждом тике движка.
    if (report && typeof report === 'object') {
      operatorWindow?.webContents.send('scroll-report', {
        scrollPx: Number.isFinite(report.scrollPx) ? report.scrollPx : 0,
        maxScroll: Number.isFinite(report.maxScroll) ? report.maxScroll : 0,
        viewportW: Number.isFinite(report.viewportW) ? report.viewportW : 0
      })
    }
  })
}

// ---------------------------------------------------------------------------
// Жизненный цикл приложения
// ---------------------------------------------------------------------------
const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (operatorWindow) {
      if (operatorWindow.isMinimized()) operatorWindow.restore()
      operatorWindow.focus()
    }
  })

  app.whenReady().then(() => {
    // Окно суфлера и воспроизведение не восстанавливаются после перезапуска:
    // сбрасываем «призрак» окна и автозапуск прокрутки.
    state = { ...state, prompterOpen: false, playing: false }
    persist(state)

    registerIpc()
    createOperatorWindow()

    screen.on('display-added', () => {
      broadcast()
      operatorWindow?.webContents.send('displays:changed')
    })
    screen.on('display-removed', () => {
      if (prompterWindow && !prompterWindow.isDestroyed()) {
        const still = screen.getAllDisplays().some((d) => d.id === selectedDisplayId)
        if (!still) prompterWindow.close()
      }
      broadcast()
      operatorWindow?.webContents.send('displays:changed')
    })

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createOperatorWindow()
    })
  })

  app.on('before-quit', () => {
    flushPersist()
  })
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin' || !operatorWindow) {
    app.quit()
  }
})