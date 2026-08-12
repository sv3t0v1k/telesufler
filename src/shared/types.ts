export interface AppSettings {
  // Скорость прокрутки в словах в минуту (профессиональная метрика темпа речи)
  wpm: number
  fontSize: number
  fontFamily: string
  lineHeight: number
  // Горизонтальное зеркалирование (для отражающих стеклянных панелей / прайзеров)
  mirror: boolean
  // Подсветка текущей строки у линии чтения
  highlightLine: boolean
  // Тонкая линия-ориентир на экране суфлера
  showReadingLine: boolean
  // Позиция линии чтения в % высоты окна суфлера (сверху)
  readingLinePos: number
  // Пустое поле сверху в % высоты окна — текст исчезает там
  topMargin: number
  // Пустое поле снизу в % высоты окна — текст появляется там
  bottomMargin: number
  textColor: string
  backgroundColor: string
  // Поверх всех окон в оконном режиме суфлера
  alwaysOnTop: boolean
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
  alwaysOnTop: false
}

export interface PrompterState {
  text: string
  settings: AppSettings
  playing: boolean
  // Текущая позиция скролла в px (прогресс)
  scrollPx: number
  maxScroll: number
  // Открыто ли окно суфлера
  prompterOpen: boolean
  // Режим открытия окна суфлера: во весь экран или в обычном окне
  prompterMode: 'fullscreen' | 'window'
  // Последние координаты и размер окна суфлера в оконном режиме
  prompterWindowBounds?: { x: number; y: number; width: number; height: number }
}

export interface DisplayInfo {
  id: number
  label: string
  primary: boolean
  bounds: { x: number; y: number; width: number; height: number }
  scaleFactor: number
}

// Лимиты, общие для main (валидация/импорт) и рендера (подсказки)
export const MAX_TEXT_LENGTH = 200_000
export const MAX_IMPORT_BYTES = 25 * 1024 * 1024

export interface ScrollReport {
  scrollPx: number
  maxScroll: number
  // Ширина вьюпорта окна суфлера — нужна превью, чтобы считать переносы
  // строк в реальном масштабе (без расхождения из-за масштабирования шрифта)
  viewportW: number
}

export type ImportResult = { ok: true; text: string } | { ok: false; error: string }

export interface PrompterApi {
  getState: () => Promise<PrompterState>
  patchState: (patch: Partial<PrompterState>) => void
  onState: (cb: (state: PrompterState) => void) => () => void
  listDisplays: () => Promise<DisplayInfo[]>
  openPrompter: (displayId: number, mode: 'fullscreen' | 'window') => void
  closePrompter: () => void
  importText: () => Promise<ImportResult>
  // Отчёт позиции из окна суфлера (scale 1x supervisor и 1x prompter)
  reportScroll: (report: ScrollReport) => void
  getWindowKind: () => string
}