// Общие функции для расчёта переноса строк и скорости — используются
// и окном суфлера, и превью в окне оператора (единая геометрия).

// Один измерительный контекст на весь рендер (создание контекста дорого)
let measureCtx: CanvasRenderingContext2D | null = null
function getMeasureCtx(): CanvasRenderingContext2D {
  if (!measureCtx) measureCtx = document.createElement('canvas').getContext('2d')!
  return measureCtx
}

// Разбивка текста на видимые строки с учётом переносов по ширине
export function breakLines(text: string, fontSize: number, fontFamily: string, width: number): string[] {
  const ctx = getMeasureCtx()
  ctx.font = `${fontSize}px ${fontFamily}`
  const lines: string[] = []
  for (const paragraph of text.split(/\r?\n/)) {
    const words = paragraph.split(/\s+/).filter(Boolean)
    let line = ''
    for (const word of words) {
      const candidate = line ? `${line} ${word}` : word
      if (line && ctx.measureText(candidate).width > width) {
        lines.push(line)
        line = word
      } else {
        line = candidate
      }
    }
    lines.push(line)
  }
  return lines
}

// Средняя ширина "слова + пробел" в px — конвертация WPM → px/сек
export function measureWordPx(lines: string[], fontSize: number, fontFamily: string): number {
  const ctx = getMeasureCtx()
  ctx.font = `${fontSize}px ${fontFamily}`
  const words = lines.flatMap((l) => l.split(/\s+/)).filter(Boolean)
  if (words.length === 0) return fontSize * 0.55
  const total = words.reduce((sum, w) => sum + ctx.measureText(w + ' ').width, 0)
  return total / words.length
}
