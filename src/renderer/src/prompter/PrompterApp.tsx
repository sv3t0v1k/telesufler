import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  DEFAULT_SETTINGS,
  toSegments,
  type FormattedSegment,
  type PrompterState,
} from '@shared/types';
import { getApi } from '../api';
import { breakLines, measureWordPx, type LineInfo } from '../lib/measure';
import {
  activeLineIndex,
  charAnchorAtLines,
  clamp,
  computeMaxScroll,
  highlightBackground,
  scrollPosForAnchor,
  textWidthForWindow,
  visibleLineRange,
} from '../lib/geometry';

export function PrompterApp(): React.JSX.Element {
  const api = getApi();
  const [state, setState] = useState<PrompterState>({
    text: '',
    settings: { ...DEFAULT_SETTINGS },
    playing: false,
    scrollPx: 0,
    maxScroll: 0,
    prompterOpen: true,
    prompterMode: 'fullscreen',
    countdown: null,
    locked: false,
    scriptPositions: {},
  });
  const [viewport, setViewport] = useState({ w: window.innerWidth, h: window.innerHeight });
  const viewportRef = useRef(viewport);
  viewportRef.current = viewport;
  const stageRef = useRef<HTMLDivElement>(null);
  const [visibleRange, setVisibleRange] = useState({ first: 0, last: 0 });
  const [activeIdx, setActiveIdx] = useState(-1);

  const contentRef = useRef<HTMLDivElement>(null);
  const jumpRef = useRef<number | null>(null);
  const wakeRef = useRef<(() => void) | null>(null);
  const activeIdxRef = useRef(-1);

  const pxPerSecRef = useRef(0);
  const maxScrollRef = useRef(0);
  const bottomStartRef = useRef(0);
  const readingYRef = useRef(0);
  const lineHRef = useRef(0);
  const topGapRef = useRef(0);
  const mirrorRef = useRef(false);
  const visibleRangeRef = useRef({ first: 0, last: 0 });
  const rlDraggingRef = useRef(false);

  // Снапшот геометрии прошлого кадра — для символьного якоря при смене
  // раскладки (fontSize/lineHeight/поля/ширина): строки переносятся заново,
  // поэтому пиксельная позиция должна быть пересчитана по тому же фрагменту.
  const prevGeomRef = useRef<{
    lines: LineInfo[];
    lineH: number;
    readingY: number;
    bottomStart: number;
  } | null>(null);

  const stateRef = useRef(state);
  stateRef.current = state;

  // Всё, что влияет на раскладку строк и их экранные координаты. При изменении
  // движок нужно разбудить: строки в React-рендере пересчитываются мгновенно,
  // а transform/виртуализация живут в rAF-цикле, который спит на паузе.
  const geometryKey = [
    state.settings.fontSize,
    state.settings.lineHeight,
    state.settings.fontFamily,
    state.settings.readingLinePos,
    state.settings.topMargin,
    state.settings.bottomMargin,
    viewport.w,
    viewport.h,
  ].join('|');

  // ------------------------------------------------------------------
  useEffect(() => {
    api.getState().then(setState);
    const off = api.onState(setState);

    // Основной источник ширины: content bounds от main-процесса через IPC.
    // win.getContentBounds() возвращает именно размер client area (web contents),
    // без рамок и chrome — это надёжнее, чем window.innerWidth / getBoundingClientRect / visualViewport.
    const offViewport = api.onPrompterViewport(({ w, h }) => {
      setViewport({ w, h });
    });

    // Fallback для dev-режима: ResizeObserver на сцене.
    const syncFromStage = (): void => {
      const el = stageRef.current;
      if (el) {
        const rect = el.getBoundingClientRect();
        setViewport({ w: rect.width, h: rect.height });
      }
    };
    const ro = new ResizeObserver(syncFromStage);
    const el0 = stageRef.current;
    if (el0) ro.observe(el0);
    document.fonts?.ready.then(syncFromStage);

    return () => {
      off();
      offViewport();
      ro.disconnect();
    };
  }, []);

  // Обратный отсчёт: тикает раз в секунду, при достижении 0 — запускает прокрутку
  useEffect(() => {
    if (state.countdown === null || state.countdown <= 0) return;
    const timer = setTimeout(() => {
      const next = state.countdown! - 1;
      if (next <= 0) {
        api.patchState({ countdown: null, playing: true });
      } else {
        api.patchState({ countdown: next });
      }
    }, 1000);
    return () => clearTimeout(timer);
  }, [state.countdown]);

  // Внешняя перемотка (слайдер / стоп из операторского окна) и пробуждение
  // движка: прыжок обрабатывается в rAF-цикле, поэтому если он остановлен —
  // его нужно разбудить. Важно: НЕ прыгать при смене only playing — отчёты
  // позиции не пишутся в state.scrollPx, поэтому автостоп (playing:false) не
  // должен сбрасывать позицию в 0.
  const appliedScrollRef = useRef<number | null>(null);
  const appliedTextRef = useRef<string | FormattedSegment[] | null>(null);
  // Будильник: geometryKey добирает fontSize/lineHeight/поля/размер окна — даже
  // на паузе движок проснётся и пересчитает transform/активную строку/диапазон.
  useEffect(() => {
    if (appliedScrollRef.current !== state.scrollPx || appliedTextRef.current !== state.text) {
      appliedScrollRef.current = state.scrollPx;
      appliedTextRef.current = state.text;
      jumpRef.current = state.scrollPx;
    }
    wakeRef.current?.();
  }, [state.scrollPx, state.text, state.playing, geometryKey]);

  // ------------------------------------------------------------------
  const { settings, text } = state;
  const lineH = settings.fontSize * settings.lineHeight;
  lineHRef.current = lineH;

  const segments = useMemo(() => toSegments(text), [text]);
  const lines = useMemo(
    () =>
      breakLines(segments, settings.fontSize, settings.fontFamily, textWidthForWindow(viewport.w)),
    [segments, settings.fontSize, settings.fontFamily, viewport.w],
  );
  const linesRef = useRef(lines);
  linesRef.current = lines;

  const pxPerSec = useMemo(
    () => (settings.wpm / 60) * measureWordPx(segments, settings.fontSize, settings.fontFamily),
    [segments, settings.fontSize, settings.fontFamily, settings.wpm],
  );
  pxPerSecRef.current = pxPerSec;

  const totalH = lines.length * lineH;
  const topGapPx = (viewport.h * settings.topMargin) / 100;
  const bottomGapPx = (viewport.h * settings.bottomMargin) / 100;
  const bottomStart = viewport.h - bottomGapPx;
  const readingY = (viewport.h * settings.readingLinePos) / 100;

  const maxScroll = computeMaxScroll(totalH, bottomStart, topGapPx, lineH);
  maxScrollRef.current = maxScroll;
  bottomStartRef.current = bottomStart;
  readingYRef.current = readingY;
  topGapRef.current = topGapPx;
  mirrorRef.current = settings.mirror;

  // Сообщаем оператору позицию при каждом изменении геометрии (текст, шрифт,
  // размер окна) и при старте — чтобы слайдер и превью знали maxScroll сразу,
  // а не после первого движения.
  useEffect(() => {
    api.reportScroll({
      scrollPx: Math.round(stateRef.current.scrollPx),
      maxScroll: Math.round(maxScroll),
      viewportW: Math.round(viewport.w),
      pxPerSec: pxPerSecRef.current,
    });
  }, [maxScroll]);

  // ------------------------------------------------------------------
  // Движок: rAF, плавное ускорение/торможение, GPU-трансформация.
  // Цикл работает ТОЛЬКО пока есть движение (играет, разгон/торможение или
  // отложенный прыжок) — в покое rAF не крутится.
  useEffect(() => {
    let raf = 0;
    let running = false;
    let pos = stateRef.current.scrollPx;
    let speed = 0;
    let last = performance.now();
    let lastReport = 0;
    const el = contentRef.current;

    const frame = (now: number): void => {
      const dt = Math.min((now - last) / 1000, 0.05);
      last = now;
      const s = stateRef.current;
      const target = s.playing ? pxPerSecRef.current : 0;

      // Плавное ускорение и торможение (профессиональный "плавный старт")
      const k = 1 - Math.exp(-dt * 6);
      speed += (target - speed) * k;
      if (!s.playing && Math.abs(speed) < 0.05) speed = 0;

      if (jumpRef.current !== null) {
        pos = clamp(jumpRef.current, 0, maxScrollRef.current);
        jumpRef.current = null;
        speed = 0;
        lastReport = 0; // прыжок мгновенный — форсируем отчёт позиции
        api.reportScroll({
          scrollPx: Math.round(pos),
          maxScroll: Math.round(maxScrollRef.current),
          viewportW: Math.round(viewportRef.current.w),
          pxPerSec: pxPerSecRef.current,
        });
      }

      // Смена раскладки (шрифт/поля/ширина/текст): строки переносились заново.
      // Удерживаем под линией чтения тот же фрагмент через символьный якорь —
      // и на паузе, и во время воспроизведения (чтение не прыгает на другой
      // фрагмент при подгонке размера в эфире).
      const geom = {
        lines: linesRef.current,
        lineH: lineHRef.current,
        readingY: readingYRef.current,
        bottomStart: bottomStartRef.current,
      };
      const prev = prevGeomRef.current;
      const geomChanged =
        !prev ||
        prev.lines !== geom.lines ||
        prev.lineH !== geom.lineH ||
        prev.readingY !== geom.readingY ||
        prev.bottomStart !== geom.bottomStart;
      if (geomChanged) {
        if (prev && prev.lines.length > 0) {
          const anchor = charAnchorAtLines(
            prev.lines,
            prev.lineH,
            prev.readingY,
            prev.bottomStart,
            pos,
          );
          pos = scrollPosForAnchor(
            anchor,
            geom.lines,
            geom.lineH,
            geom.readingY,
            geom.bottomStart,
            maxScrollRef.current,
          );
          lastReport = 0;
          api.reportScroll({
            scrollPx: Math.round(pos),
            maxScroll: Math.round(maxScrollRef.current),
            viewportW: Math.round(viewportRef.current.w),
            pxPerSec: pxPerSecRef.current,
          });
        }
        prevGeomRef.current = geom;
      }
      pos = clamp(pos + speed * dt, 0, maxScrollRef.current);

      // Автостоп: доехали до конца текста (maxScroll===0 — текст весь на экране,
      // двигаться некуда — сразу останавливаем, иначе rAF крутился бы вечно)
      if (s.playing && pos >= maxScrollRef.current) {
        api.patchState({ playing: false });
      }

      if (el) {
        el.style.transform = `translate3d(0, ${bottomStartRef.current - pos}px, 0) ${mirrorRef.current ? 'scaleX(-1)' : ''}`;
      }

      // Активная строка: та, что пересекает линию чтения.
      // Хранится в React-состоянии, чтобы класс .active не терялся
      // при прыжках (Home/End/внешняя перемотка) и виртуализации.
      const idx = activeLineIndex(
        readingYRef.current,
        bottomStartRef.current,
        pos,
        lineHRef.current,
        linesRef.current.length,
      );
      if (idx !== activeIdxRef.current) {
        activeIdxRef.current = idx;
        setActiveIdx(idx);
      }

      // Отчёт позиции в операторское окно — только при реальном движении
      // (в покое сообщения не нужны, меньше трафика и пересоздания объектов)
      if (now - lastReport > 100 && (s.playing || Math.abs(speed) > 0.05)) {
        lastReport = now;
        api.reportScroll({
          scrollPx: Math.round(pos),
          maxScroll: Math.round(maxScrollRef.current),
          viewportW: Math.round(viewportRef.current.w),
          pxPerSec: pxPerSecRef.current,
        });
      }

      // Виртуализация: видимый диапазон вокруг АКТИВНОЙ строки (idx уже
      // ограничен длиной текста), а не вокруг pos — иначе в конце текста
      // pos/lineH зашкаливает за границы и диапазон получается пустым.
      const range = visibleLineRange(
        idx,
        readingYRef.current,
        bottomStartRef.current,
        topGapRef.current,
        lineHRef.current,
        linesRef.current.length,
      );
      if (
        range.first !== visibleRangeRef.current.first ||
        range.last !== visibleRangeRef.current.last
      ) {
        visibleRangeRef.current = range;
        setVisibleRange(range);
      }

      // Продолжаем, только если есть чем заниматься
      if (s.playing || Math.abs(speed) > 0.05 || jumpRef.current !== null) {
        raf = requestAnimationFrame(frame);
      } else {
        running = false;
      }
    };

    const start = (): void => {
      if (running) return;
      running = true;
      last = performance.now();
      raf = requestAnimationFrame(frame);
    };

    wakeRef.current = start;
    start();
    return () => {
      cancelAnimationFrame(raf);
      wakeRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ------------------------------------------------------------------
  // Шорткаты окна суфлера (работают при фокусе на нём)
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const s = stateRef.current;
      if (e.code === 'Space') {
        e.preventDefault();
        if (s.playing) {
          api.patchState({ playing: false });
        } else if (s.countdown !== null && s.countdown > 0) {
          api.patchState({ countdown: null });
        } else if (s.settings.countdown > 0) {
          api.patchState({ countdown: s.settings.countdown });
        } else {
          api.patchState({ playing: true });
        }
      } else if (e.code === 'Escape') {
        e.preventDefault();
        if (s.countdown !== null && s.countdown > 0) {
          api.patchState({ countdown: null });
        } else {
          api.closePrompter();
        }
      } else if (e.code === 'ArrowUp') {
        e.preventDefault();
        api.patchState({ settings: { ...s.settings, wpm: Math.min(400, s.settings.wpm + 5) } });
      } else if (e.code === 'ArrowDown') {
        e.preventDefault();
        api.patchState({ settings: { ...s.settings, wpm: Math.max(20, s.settings.wpm - 5) } });
      } else if (e.code === 'Home') {
        e.preventDefault();
        jumpRef.current = 0;
        wakeRef.current?.();
        api.patchState({ playing: false });
      } else if (e.code === 'End') {
        e.preventDefault();
        jumpRef.current = maxScrollRef.current;
        wakeRef.current?.();
        api.patchState({ playing: false });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Перетаскивание линии чтения мышью / пальцем
  useEffect(() => {
    const onMove = (e: PointerEvent): void => {
      if (!rlDraggingRef.current) return;
      const el = stageRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const y = e.clientY - rect.top;
      const pct = clamp((y / rect.height) * 100, 20, 90);
      const cur = stateRef.current.settings.readingLinePos;
      if (Math.abs(Math.round(pct) - cur) < 1) return;
      api.patchState({
        settings: { ...stateRef.current.settings, readingLinePos: Math.round(pct) },
      });
    };
    const onUp = (): void => {
      rlDraggingRef.current = false;
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, []);

  // Клик в любом месте окна суфлера — пауза (удобно на площадке)
  const togglePlay = useCallback(() => {
    const s = stateRef.current;
    if (s.playing) {
      api.patchState({ playing: false });
    } else if (s.countdown !== null && s.countdown > 0) {
      api.patchState({ countdown: null });
    } else if (s.settings.countdown > 0) {
      api.patchState({ countdown: s.settings.countdown });
    } else {
      api.patchState({ playing: true });
    }
  }, []);

  // ------------------------------------------------------------------
  // Видимые строки. visibleRange может быть устаревшим на один кадр после резкой
  // смены шрифта (число строк переноса изменилось) — пропускаем вышедшие за пределы.
  const visibleItems: { i: number; line: LineInfo }[] = [];
  for (let i = visibleRange.first; i <= visibleRange.last; i++) {
    const t = lines[i];
    if (t === undefined) continue;
    visibleItems.push({ i, line: t });
  }

  const highlightBg = settings.highlightLine
    ? highlightBackground(settings.backgroundColor)
    : undefined;

  return (
    <div
      ref={stageRef}
      className="prompter-stage"
      style={{ background: settings.backgroundColor, cursor: 'none' }}
      onClick={togglePlay}
    >
      {/* Обратный отсчёт перед стартом */}
      {state.countdown !== null && state.countdown > 0 && (
        <div className="countdown-overlay">
          <span className="countdown-number">{state.countdown}</span>
        </div>
      )}
      {/* Индикатор воспроизведения — тонкая полоса внизу окна */}
      <div className={`playback-indicator ${state.playing ? 'active' : ''}`} />
      {/* Линия чтения — невидимый ориентир */}
      <div
        className="reading-line"
        style={{
          top: `${settings.readingLinePos}%`,
          borderColor: settings.textColor,
          opacity: settings.showReadingLine ? 0.25 : 0,
          cursor: settings.showReadingLine ? 'row-resize' : 'default',
          pointerEvents: settings.showReadingLine ? 'auto' : 'none',
        }}
        onPointerDown={(e) => {
          if (!settings.showReadingLine) {
            api.patchState({ settings: { ...settings, showReadingLine: true } });
            return;
          }
          rlDraggingRef.current = true;
          e.preventDefault();
          e.stopPropagation();
        }}
      />
      <div className="prompter-content" style={{ height: totalH + topGapPx + bottomGapPx }}>
        <div ref={contentRef} className="prompter-lines">
          {visibleItems.map(({ i, line }) => {
            const isEmpty = line.text.length === 0;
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
                  width: '100%',
                  backgroundColor: i === activeIdx ? highlightBg : undefined,
                }}
                data-empty={isEmpty}
              >
                {isEmpty ? '\u00A0' : line.words.map((w, wi) => <span key={wi}>{w.word} </span>)}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
