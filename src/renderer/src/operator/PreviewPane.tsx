import { useEffect, useMemo, useRef, useState } from 'react'
import type { PrompterState, ScrollReport } from '@shared/types'
import { breakLines } from '../lib/measure'

// Масштаб шрифта в превью относительно окна суфлера
const PREVIEW_SCALE = 0.42
const BUFFER = 3
const clamp = (v: number, min: number, max: number): number => Math.min(max, Math.max(min, v))

// Живое зеркало окна суфлера: та же геометрия (перенос строк, линия чтения,
// поля), позиция синхронизирована с отчётами суфлера. Колесо мыши и
// перетаскивание по превью перематывают суфлер (onSeek — в px суфлера).
export function PreviewPane({
  state,
  scroll,
  onSeek
}: {
  state: PrompterState
  scroll: ScrollReport
  onSeek: (scrollPx: number) => void
}) {
  const boxRef = useRef<HTMLDivElement>(null)
  const screenRef = useRef<HTMLDivElement>(null)
  const [box, setBox] = useState({ w: 0, h: 0 })
  const [dragging, setDragging] = useState(false)
  const dragRef = useRef<{ y: number; pos: number } | null>(null)
  const seekRef = useRef(onSeek)
  seekRef.current = onSeek
  // Актуальные значения для обработчиков колеса/перетаскивания (без re-subscribe)
  const ratioRef = useRef(0)
  const posRef = useRef(0)
  posRef.current = scroll.scrollPx
  const maxScrollRef = useRef(0)
  maxScrollRef.current = scroll.maxScroll

  useEffect(() => {
    const el = boxRef.current
    if (!el) return
    const measure = (): void => {
      const r = el.getBoundingClientRect()
      setBox({ w: r.width, h: r.height })
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const { settings, text } = state
  const fontSize = settings.fontSize * PREVIEW_SCALE
  const lineH = fontSize * settings.lineHeight

  // Экран превью: 16:9 внутри доступного пространства
  let sw = box.w
  let sh = (box.w * 9) / 16
  if (sh > box.h) {
    sh = box.h
    sw = (box.h * 16) / 9
  }

  const lines = useMemo(
    () => breakLines(text, fontSize, settings.fontFamily, sw * 0.94),
    [text, fontSize, settings.fontFamily, sw]
  )

  const totalH = lines.length * lineH
  const topGap = (sh * settings.topMargin) / 100
  const bottomStart = sh - (sh * settings.bottomMargin) / 100
  const readingY = (sh * settings.readingLinePos) / 100
  const maxScroll = Math.max(0, totalH + bottomStart - topGap - lineH)

  // Позиция суфлера (в его пикселях) → пиксели превью
  const ratio = scroll.maxScroll > 0 ? maxScroll / scroll.maxScroll : 0
  ratioRef.current = ratio
  const pos = clamp(scroll.scrollPx * ratio, 0, maxScroll)

  // Активная строка и видимый диапазон — та же формула, что в суфлере
  const idx = clamp(Math.floor((readingY - (bottomStart - pos)) / lineH), 0, Math.max(0, lines.length - 1))
  const linesAbove = Math.ceil((bottomStart - readingY) / lineH)
  const linesBelow = Math.ceil((readingY - topGap) / lineH)
  const first = clamp(idx - linesAbove - BUFFER, 0, Math.max(0, lines.length - 1))
  const last = clamp(idx + linesBelow + BUFFER, 0, Math.max(0, lines.length - 1))

  // Колесо мыши: прокрутка перематывает суфлер (native-слушатель, чтобы
  // срабатывал preventDefault — страница не скроллится)
  useEffect(() => {
    const el = screenRef.current
    if (!el) return
    const onWheel = (e: WheelEvent): void => {
      e.preventDefault()
      const r = ratioRef.current
      if (r <= 0) return
      const next = clamp((posRef.current / r) + e.deltaY / r, 0, maxScrollRef.current)
      seekRef.current(Math.round(next))
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [])

  const onPointerDown = (e: React.PointerEvent): void => {
    dragRef.current = { y: e.clientY, pos: scroll.scrollPx }
    setDragging(true)
    ;(e.target as HTMLElement).setPointerCapture?.(e.pointerId)
  }
  const onPointerMove = (e: React.PointerEvent): void => {
    const d = dragRef.current
    if (!d) return
    const r = ratioRef.current
    if (r <= 0) return
    const next = clamp(d.pos - (e.clientY - d.y) / r, 0, maxScrollRef.current)
    seekRef.current(Math.round(next))
  }
  const endDrag = (): void => {
    dragRef.current = null
    setDragging(false)
  }

  if (box.w === 0) return <div ref={boxRef} className="preview" />

  return (
    <div ref={boxRef} className="preview">
      {text.trim() === '' ? (
        <div className="preview-empty">Примените текст — здесь появится превью суфлера</div>
      ) : (
        <div
          ref={screenRef}
          className={dragging ? 'preview-screen dragging' : 'preview-screen'}
          style={{ width: sw, height: sh, background: settings.backgroundColor }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          title="Прокрутите колесом или перетащите текст — суфлер перемотается"
        >
          {settings.showReadingLine && (
            <div
              className="preview-reading-line"
              style={{ top: `${settings.readingLinePos}%`, borderColor: settings.textColor }}
            />
          )}
          <div
            className="preview-lines"
            style={{
              transform: `translate3d(0, ${bottomStart - pos}px, 0)`,
              color: settings.textColor
            }}
          >
            {Array.from({ length: last - first + 1 }, (_, o) => {
              const i = first + o
              const lineText = lines[i]
              const isEmpty = lineText.length === 0
              return (
                <div
                  key={i}
                  className={i === idx ? 'preview-line active' : 'preview-line'}
                  style={{
                    top: i * lineH,
                    height: lineH,
                    fontSize,
                    lineHeight: `${settings.lineHeight}`,
                    fontFamily: settings.fontFamily
                  }}
                  data-empty={isEmpty}
                >
                  {isEmpty ? '\u00A0' : lineText}
                </div>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}
