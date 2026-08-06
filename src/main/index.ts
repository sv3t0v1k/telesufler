import { app, BrowserWindow, ipcMain, screen, dialog } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import mammoth from 'mammoth'
import { DEFAULT_SETTINGS, type PrompterState, type DisplayInfo, type ScrollReport } from '../shared/types'

// ---------------------------------------------------------------------------
// Персистентное хранилище: JSON-файл в userData
// ---------------------------------------------------------------------------
const STORE_PATH = path.join(app.getPath('userData'), 'prompter-state.json')

function loadState(): PrompterState {
  const fallback: PrompterState = {
    text: '',
    settings: { ...DEFAULT_SETTINGS },
    playing: false,
    scrollPx: 0,
    maxScroll: 0,
    prompterOpen: false
  }
  try {
    if (fs.existsSync(STORE_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(STORE_PATH, 'utf8'))
      return {
        ...fallback,
        ...parsed,
        settings: { ...DEFAULT_SETTINGS, ...(parsed.settings ?? {}) }
      }
    }
  } catch (err) {
    console.error('Не удалось прочитать состояние:', err)
  }
  return fallback
}

function persist(state: PrompterState): void {
  try {
    fs.mkdirSync(path.dirname(STORE_PATH), { recursive: true })
    fs.writeFileSync(STORE_PATH, JSON.stringify(state, null, 2), 'utf8')
  } catch (err) {
    console.error('Не удалось сохранить состояние:', err)
  }
}

// ---------------------------------------------------------------------------
// Единый источник состояния (single source of truth)
// ---------------------------------------------------------------------------
let state: PrompterState = loadState()

let operatorWindow: BrowserWindow | null = null
let prompterWindow: BrowserWindow | null = null
let selectedDisplayId: number | null = null

function broadcast(): void {
  for (const win of [operatorWindow, prompterWindow]) {
    if (win && !win.isDestroyed()) {
      win.webContents.send('state', state)
    }
  }
}

function updateState(patch: Partial<PrompterState>): void {
  if (patch.text !== undefined && patch.text !== state.text) {
    // При смене текста сбрасываем транспорт в начало
    state = { ...state, text: patch.text, scrollPx: 0, maxScroll: 0, playing: false }
  } else {
    state = { ...state, ...patch }
  }
  persist(state)
  broadcast()
}

// ---------------------------------------------------------------------------
// Окна
// ---------------------------------------------------------------------------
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
      sandbox: false
    }
  })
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
  const { x, y, width, height } = display.bounds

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
      sandbox: false
    }
  })
  prompterWindow = win
  win.setAlwaysOnTop(true, 'screen-saver')
  win.setMenu(null)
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
  const buffer = fs.readFileSync(filePath)

  switch (ext) {
    case '.docx': {
      const result = await mammoth.extractRawText({ buffer })
      return result.value ?? ''
    }
    case '.pdf': {
      const { PDFParse } = await import('pdf-parse')
      const parser = new PDFParse({ data: buffer })
      try {
        const data = await parser.getText()
        return data.text ?? ''
      } finally {
        await parser.destroy()
      }
    }
    case '.rtf':
      return rtfToText(buffer.toString('utf8'))
    default:
      // TXT/MD/SRT: читаем как UTF-8, при искажении пробуем Windows-1251/CP866
      let text = buffer.toString('utf8')
      if (text.includes('\uFFFD')) {
        const win1251 = decodeWindows1251(buffer)
        text = win1251.includes('\uFFFD') ? text : win1251
      }
      return text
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

function registerIpc(): void {
  ipcMain.handle('state:get', () => state)
  ipcMain.handle('displays:list', () => listDisplays())
  ipcMain.handle('window:kind', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    return win === prompterWindow ? 'prompter' : 'operator'
  })
  ipcMain.handle('import:txt', async () => {
    const result = await dialog.showOpenDialog(operatorWindow!, {
      title: 'Импорт сценария',
      properties: ['openFile'],
      filters: [
        { name: 'Документы', extensions: ['docx', 'pdf', 'rtf', 'txt', 'md', 'srt'] },
        { name: 'Word', extensions: ['docx'] },
        { name: 'PDF', extensions: ['pdf'] },
        { name: 'Текстовые файлы', extensions: ['txt', 'md', 'markdown'] },
        { name: 'Субтитры', extensions: ['srt', 'vtt', 'sub'] },
        { name: 'Все файлы', extensions: ['*'] }
      ]
    })
    if (result.canceled || result.filePaths.length === 0) return null
    try {
      return await extractDocument(result.filePaths[0])
    } catch (err) {
      console.error('Ошибка чтения документа:', err)
      return null
    }
  })

  ipcMain.on('state:patch', (_event, patch: Partial<PrompterState>) => {
    updateState(patch)
  })

  ipcMain.on('prompter:open', (_event, displayId: number | null) => {
    const existing = prompterWindow && !prompterWindow.isDestroyed() ? prompterWindow : null
    if (existing) {
      if (displayId === null || displayId === selectedDisplayId) return
      existing.once('closed', () => createPrompterWindow(displayId))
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
    operatorWindow?.webContents.send('scroll-report', report)
  })
}

// ---------------------------------------------------------------------------
// Жизненный цикл приложения
// ---------------------------------------------------------------------------
app.whenReady().then(() => {
  // Окно суфлера не восстанавливается после перезапуска: сбрасываем «призрак»
  state = { ...state, prompterOpen: false }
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

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin' || !operatorWindow) {
    app.quit()
  }
})
