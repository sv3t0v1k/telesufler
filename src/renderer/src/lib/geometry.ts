// Единая геометрия окна суфлера. Используется и суфлером, и превью оператора,
// чтобы перенос строк, активная строка и maxScroll совпадали в обоих окнах.
//
// Раскладка строк (CSS):
//   .prompter-lines / .preview-lines: left:4%; right:4%  → контейнер = 92% окна
//   .line: padding: 0 1% (1% ширины контейнера с каждой стороны), width:100%
//   letter-spacing: 0.02em учитывается при замере (canvas ctx.letterSpacing)
// Контентная ширина = 0.92·W · (1 − 0.02) = 0.9016·W.

export const WINDOW_INSET = 0.04 // left/right отступ контейнера (доля окна)
export const LINE_PADDING = 0.01 // горизонтальный паддинг строки (доля контейнера)
export const LETTER_SPACING_EM = 0.02 // letter-spacing строк суфлера
export const BUFFER = 4 // буфер виртуализации выше/ниже видимой области
export const PREVIEW_SCALE_FALLBACK = 0.42 // масштаб превью, когда суфлер закрыт

// Контентная ширина текста в px при ширине окна windowWidth.
export function textWidthForWindow(windowWidth: number): number {
  const container = windowWidth * (1 - 2 * WINDOW_INSET)
  return Math.max(0, container * (1 - 2 * LINE_PADDING))
}

export const clamp = (v: number, min: number, max: number): number => Math.min(max, Math.max(min, v))

// maxScroll: первая строка внизу, последняя — на уровне верхнего поля
export function computeMaxScroll(totalH: number, bottomStart: number, topGap: number, lineH: number): number {
  return Math.max(0, totalH + bottomStart - topGap - lineH)
}

// Индекс строки, пересекающей линию чтения
export function activeLineIndex(
  readingY: number,
  bottomStart: number,
  pos: number,
  lineH: number,
  lineCount: number
): number {
  if (lineCount <= 0) return 0
  return clamp(Math.floor((readingY - (bottomStart - pos)) / lineH), 0, lineCount - 1)
}

// Видимый диапазон строк вокруг активной (для виртуализации)
export function visibleLineRange(
  idx: number,
  readingY: number,
  bottomStart: number,
  topGap: number,
  lineH: number,
  lineCount: number
): { first: number; last: number } {
  const lastIdx = Math.max(0, lineCount - 1)
  if (lineCount <= 0) return { first: 0, last: 0 }
  const linesAbove = Math.ceil((bottomStart - readingY) / lineH)
  const linesBelow = Math.ceil((readingY - topGap) / lineH)
  return {
    first: clamp(idx - linesAbove - BUFFER, 0, lastIdx),
    last: clamp(idx + linesBelow + BUFFER, 0, lastIdx)
  }
}

// Близко ли фоновый цвет к тёмному (для выбора цвета подсветки строки)
export function isDarkColor(hex: string): boolean {
  const m = /^#([0-9a-f]{6})$/i.exec(hex ?? '')
  if (!m) return true
  const n = parseInt(m[1], 16)
  const r = (n >> 16) & 255
  const g = (n >> 8) & 255
  const b = n & 255
  return 0.299 * r + 0.587 * g + 0.114 * b < 140
}

// Полупрозрачный фон-подсветка активной строки, читабельный на любом фоне
export function highlightBackground(bgColor: string): string {
  return isDarkColor(bgColor) ? 'rgba(255,255,255,0.12)' : 'rgba(0,0,0,0.12)'
}