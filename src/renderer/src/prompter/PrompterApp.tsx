import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { DEFAULT_SETTINGS, type PrompterState } from '@shared/types'
import { getApi } from '../api'
import { breakLines, measureWordPx } from '../lib/measure'

const clamp = (v: number, min: number, max: number): number => Math.min(max, Math.max(min, v))
const BUFFER = 4

export function PrompterApp(): React.JSX.Element {
  const api = getApi()
  const [state, setState] = useState<PrompterState>({
    text: '',
    settings: { ...DEFAULT_SETTINGS },
    playing: false,
    scrollPx: 0,
    maxScroll: 0,
    prompterOpen: true
  })
  const [viewport, setViewport] = useState({ w: window.innerWidth, h: window.innerHeight })
  const [visibleRange, setVisibleRange] = useState({ first: 0, last: 0 })
  const [activeIdx, setActiveIdx] = useState(-1)

  const contentRef = useRef<HTMLDivElement>(null)
  const jumpRef = useRef<number | null>(null)
  const activeIdxRef = useRef(-1)

  const pxPerSecRef = useRef(0)
  const maxScrollRef = useRef(0)
  const bottomStartRef = useRef(0)
  const readingYRef = useRef(0)
  const lineHRef = useRef(0)
  const topGapRef = useRef(0)
  const mirrorRef = useRef(false)
  const visibleRangeRef = useRef({ first: 0, last: 0 })

  const stateRef = useRef(state)
  stateRef.current = state

  // ------------------------------------------------------------------
  useEffect(() => {
    api.getState().then(setState)
    const off = api.onState(setState)
    const onResize = (): void => setViewport({ w: window.innerWidth, h: window.innerHeight })
    window.addEventListener('resize', onResize)
    document.fonts?.ready.then(() => setViewport((v) => ({ ...v })))
    return () => {
      off()
      window.removeEventListener('resize', onResize)
    }
  }, [])

  // Внешняя перемотка (слайдер / стоп из операторского окна)
  useEffect(() => {
    jumpRef.current = state.scrollPx
  }, [state.scrollPx, state.text])

  // ------------------------------------------------------------------
  const { settings, text } = state
  const lineH = settings.fontSize * settings.lineHeight
  lineHRef.current = lineH

  const lines = useMemo(
    () => breakLines(text, settings.fontSize, settings.fontFamily, viewport.w * 0.92),
    [text, settings.fontSize, settings.fontFamily, viewport.w]
  )
  const linesRef = useRef(lines)
  linesRef.current = lines

  const pxPerSec = useMemo(
    () => (settings.wpm / 60) * measureWordPx(lines, settings.fontSize, settings.fontFamily),
    [lines, settings.fontSize, settings.fontFamily, settings.wpm]
  )
  pxPerSecRef.current = pxPerSec

  const totalH = lines.length * lineH
  const topGapPx = (viewport.h * settings.topMargin) / 100
  const bottomGapPx = (viewport.h * settings.bottomMargin) / 100
  const bottomStart = viewport.h - bottomGapPx
  const readingY = (viewport.h * settings.readingLinePos) / 100

  // maxScroll: первая строка внизу, последняя — на уровне верхнего поля
  const maxScroll = Math.max(0, totalH + bottomStart - topGapPx - lineH)
  maxScrollRef.current = maxScroll
  bottomStartRef.current = bottomStart
  readingYRef.current = readingY
  topGapRef.current = topGapPx
  mirrorRef.current = settings.mirror

  // Сообщаем оператору позицию при каждом изменении геометрии (текст, шрифт,
  // размер окна) и при старте — чтобы слайдер и превью знали maxScroll сразу,
  // а не после первого движения.
  useEffect(() => {
    api.reportScroll({ scrollPx: Math.round(stateRef.current.scrollPx), maxScroll: Math.round(maxScroll) })
  }, [maxScroll])

  // ------------------------------------------------------------------
  // Движок: rAF, плавное ускорение/торможение, GPU-трансформация
  useEffect(() => {
    let raf = 0
    let pos = stateRef.current.scrollPx
    let speed = 0
    let last = performance.now()
    let lastReport = 0
    const el = contentRef.current

    const loop = (now: number): void => {
      const dt = Math.min((now - last) / 1000, 0.05)
      last = now
      const s = stateRef.current
      const target = s.playing ? pxPerSecRef.current : 0

      // Плавное ускорение и торможение (профессиональный "плавный старт")
      const k = 1 - Math.exp(-dt * 6)
      speed += (target - speed) * k
      if (!s.playing && Math.abs(speed) < 0.05) speed = 0

      if (jumpRef.current !== null) {
        pos = clamp(jumpRef.current, 0, maxScrollRef.current)
        jumpRef.current = null
        speed = 0
        lastReport = 0 // прыжок мгновенный — форсируем отчёт позиции
        api.reportScroll({ scrollPx: Math.round(pos), maxScroll: Math.round(maxScrollRef.current) })
      }
      pos = clamp(pos + speed * dt, 0, maxScrollRef.current)

      if (el) {
        el.style.transform = `translate3d(0, ${bottomStartRef.current - pos}px, 0) ${mirrorRef.current ? 'scaleX(-1)' : ''}`
      }

      // Активная строка: та, что пересекает линию чтения.
      // Хранится в React-состоянии, чтобы класс .active не терялся
      // при прыжках (Home/End/внешняя перемотка) и виртуализации.
      const idx = clamp(
        Math.floor((readingYRef.current - (bottomStartRef.current - pos)) / lineHRef.current),
        0,
        linesRef.current.length - 1
      )
      if (idx !== activeIdxRef.current) {
        activeIdxRef.current = idx
        setActiveIdx(idx)
      }

      // Отчёт позиции в операторское окно — только при реальном движении
      // (в покое сообщения не нужны, меньше трафика и пересоздания объектов)
      if (now - lastReport > 100 && (s.playing || Math.abs(speed) > 0.05)) {
        lastReport = now
        api.reportScroll({
          scrollPx: Math.round(pos),
          maxScroll: Math.round(maxScrollRef.current)
        })
      }

      // Виртуализация: видимый диапазон вокруг АКТИВНОЙ строки (idx уже
      // ограничен длиной текста), а не вокруг pos — иначе в конце текста
      // pos/lineH зашкаливает за границы и диапазон получается пустым.
      const linesAbove = Math.ceil((bottomStartRef.current - readingYRef.current) / lineHRef.current)
      const linesBelow = Math.ceil((readingYRef.current - topGapRef.current) / lineHRef.current)
      const firstLine = clamp(idx - linesAbove - BUFFER, 0, Math.max(0, linesRef.current.length - 1))
      const lastLine = clamp(idx + linesBelow + BUFFER, 0, Math.max(0, linesRef.current.length - 1))
      if (firstLine !== visibleRangeRef.current.first || lastLine !== visibleRangeRef.current.last) {
        visibleRangeRef.current = { first: firstLine, last: lastLine }
        setVisibleRange({ first: firstLine, last: lastLine })
      }

      raf = requestAnimationFrame(loop)
    }

    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // ------------------------------------------------------------------
  // Шорткаты окна суфлера (работают при фокусе на нём)
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const s = stateRef.current
      if (e.code === 'Space') {
        e.preventDefault()
        api.patchState({ playing: !s.playing })
      } else if (e.code === 'ArrowUp') {
        e.preventDefault()
        api.patchState({ settings: { ...s.settings, wpm: Math.min(400, s.settings.wpm + 5) } })
      } else if (e.code === 'ArrowDown') {
        e.preventDefault()
        api.patchState({ settings: { ...s.settings, wpm: Math.max(20, s.settings.wpm - 5) } })
      } else if (e.code === 'Home') {
        e.preventDefault()
        jumpRef.current = 0
        api.patchState({ playing: false })
      } else if (e.code === 'End') {
        e.preventDefault()
        jumpRef.current = maxScrollRef.current
        api.patchState({ playing: false })
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // Клик в любом месте окна суфлера — пауза (удобно на площадке)
  const togglePlay = useCallback(() => {
    api.patchState({ playing: !stateRef.current.playing })
  }, [])

  // ------------------------------------------------------------------
  const visibleLines: string[] = []
  for (let i = visibleRange.first; i <= visibleRange.last; i++) visibleLines.push(lines[i])

  return (
    <div
      className="prompter-stage"
      style={{ background: settings.backgroundColor, cursor: 'none' }}
      onClick={togglePlay}
    >
      {/* Линия чтения — невидимый ориентир */}
      <div
        className="reading-line"
        style={{
          top: `${settings.readingLinePos}%`,
          borderColor: settings.textColor,
          opacity: settings.showReadingLine ? 0.25 : 0
        }}
      />
      <div className="prompter-content" style={{ height: totalH + topGapPx + bottomGapPx }}>
        <div ref={contentRef} className="prompter-lines">
          {visibleLines.map((lineText, offset) => {
            const i = visibleRange.first + offset
            const isEmpty = lineText.length === 0
            return (
              <div
                key={i}
                id={`line-${i}`}
                className={i === activeIdx ? 'line active' : 'line'}
                style={{
                  top: i * lineH,
                  height: lineH,
                  fontSize: settings.fontSize,
                  lineHeight: `${settings.lineHeight}`,
                  fontFamily: settings.fontFamily,
                  color: settings.textColor,
                  width: '92%'
                }}
                data-empty={isEmpty}
              >
                {isEmpty ? '\u00A0' : lineText}
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}