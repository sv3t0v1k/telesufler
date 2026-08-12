// Общие функции для расчёта переноса строк и скорости — используются
// и окном суфлера, и превью в окне оператора (единая геометрия).
import { LETTER_SPACING_EM } from './geometry'

// Один измерительный контекст на весь рендер (создание контекста дорого)
let measureCtx: CanvasRenderingContext2D | null = null
function getMeasureCtx(): CanvasRenderingContext2D {
  if (!measureCtx) measureCtx = document.createElement('canvas').getContext('2d')!
  return measureCtx
}

// Применяем тот же letter-spacing, что и в CSS строк суфлера — иначе
// measureText занижает ширину и строки обрезаются по правому краю.
function withLetterSpacing<T>(fn: () => T): T {
  const ctx = getMeasureCtx()
  const prev = ctx.letterSpacing
  ctx.letterSpacing = `${LETTER_SPACING_EM}em`
  try {
    return fn()
  } finally {
    ctx.letterSpacing = prev
  }
}

// Небольшой кэш переноса строк: геометрия меняется редко (текст/шрифт/ширина),
// а breakLines вызывается в useMemo каждого окна на каждый рендер.
const MAX_CACHE_ENTRIES = 12
const cache = new Map<string, string[]>()

function withCache(key: string, compute: () => string[]): string[] {
  const hit = cache.get(key)
  if (hit) return hit
  if (cache.size >= MAX_CACHE_ENTRIES) cache.clear()
  const value = compute()
  cache.set(key, value)
  return value
}

// Быстрый хэш FNV-1a — ключ кэша не должен зависеть только от длины текста
function hashText(text: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(36)
}

// Разбивка текста на видимые строки с учётом переносов по ширине
export function breakLines(text: string, fontSize: number, fontFamily: string, width: number): string[] {
  const key = `${hashText(text)}:${text.length}:${fontSize}:${fontFamily}:${Math.round(width * 10)}`
  return withCache(key, () => {
    const ctx = getMeasureCtx()
    ctx.font = `bold ${fontSize}px ${fontFamily}`
    const lines: string[] = []
    for (const paragraph of text.split(/\r?\n/)) {
      const words = paragraph.split(/\s+/).filter(Boolean)
      let line = ''
      for (const word of words) {
        const candidate = line ? `${line} ${word}` : word
        if (line && withLetterSpacing(() => ctx.measureText(candidate).width) > width - 4) {
          lines.push(line)
          line = word
        } else {
          line = candidate
        }
      }
      lines.push(line)
    }
    return lines
  })
}

// Средняя ширина "слова + пробел" в px — конвертация WPM → px/сек
export function measureWordPx(lines: string[], fontSize: number, fontFamily: string): number {
  const ctx = getMeasureCtx()
  ctx.font = `${fontSize}px ${fontFamily}`
  const words = lines.flatMap((l) => l.split(/\s+/)).filter(Boolean)
  if (words.length === 0) return fontSize * 0.55
  const total = words.reduce((sum, w) => sum + withLetterSpacing(() => ctx.measureText(w + ' ').width), 0)
  return total / words.length
}