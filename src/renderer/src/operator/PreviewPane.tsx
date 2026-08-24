import { useEffect, useMemo, useRef, useState } from 'react';
import type { FormattedSegment, PrompterState, ScrollReport } from '@shared/types';
import { breakLines, fmtClass, type LineInfo } from '../lib/measure';
import {
  activeLineIndex,
  charAnchorAtLines,
  clamp,
  computeMaxScroll,
  highlightBackground,
  PREVIEW_SCALE_FALLBACK,
  scrollPosForAnchor,
  textWidthForWindow,
  visibleLineRange,
} from '../lib/geometry';

// Живое зеркало окна суфлера: та же геометрия (перенос строк, линия чтения,
// поля). Позиция хранится в пикселях ПРЕВЬЮ (локально, работает и без
// открытого суфлера) и конвертируется в px суфлера при перемотке.
export function PreviewPane({
  state,
  scroll,
  prompterOpen,
  onSeek,
  onLocalMaxScroll,
  segments,
}: {
  state: PrompterState;
  scroll: ScrollReport;
  prompterOpen: boolean;
  onSeek: (scrollPx: number) => void;
  onLocalMaxScroll: (maxScrollPrompterPx: number) => void;
  segments: FormattedSegment[];
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });
  const [dragging, setDragging] = useState(false);
  const dragRef = useRef<{ y: number; pos: number } | null>(null);
  const seekRef = useRef(onSeek);
  seekRef.current = onSeek;
  const onLocalMaxScrollRef = useRef(onLocalMaxScroll);
  onLocalMaxScrollRef.current = onLocalMaxScroll;

  // Локальная позиция в px превью — источник истины для отображения.
  // Синхронизируется из отчётов суфлера (когда открыт) или из state.scrollPx.
  const [posPx, setPosPx] = useState(0);
  const [prompterW, setPrompterW] = useState<number | null>(null);

  const posRef = useRef(0);
  posRef.current = posPx;
  const maxRef = useRef(0);
  const ratioRef = useRef(0);

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const measure = (): void => {
      const r = el.getBoundingClientRect();
      setBox({ w: r.width, h: r.height });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Ширина окна суфлера приходит с отчётами — пересчёт переносов в реальном
  // масштабе. Пока суфлер закрыт — оценка через константный масштаб.
  useEffect(() => {
    if (scroll.viewportW > 0) setPrompterW(scroll.viewportW);
  }, [scroll.viewportW]);

  const { settings } = state;

  // Экран превью: 16:9 внутри доступного пространства
  let sw = box.w;
  let sh = (box.w * 9) / 16;
  if (sh > box.h) {
    sh = box.h;
    sw = (box.h * 16) / 9;
  }

  const winW = prompterW ?? sw / PREVIEW_SCALE_FALLBACK;
  const scale = prompterW ? sw / prompterW : PREVIEW_SCALE_FALLBACK;

  const lines = useMemo(
    () => breakLines(segments, settings.fontSize, settings.fontFamily, textWidthForWindow(winW)),
    [segments, settings.fontSize, settings.fontFamily, winW],
  );

  const lineH = settings.fontSize * settings.lineHeight * scale;
  const totalH = lines.length * lineH;
  const topGap = (sh * settings.topMargin) / 100;
  const bottomStart = sh - (sh * settings.bottomMargin) / 100;
  const readingY = (sh * settings.readingLinePos) / 100;
  const maxScrollPreview = computeMaxScroll(totalH, bottomStart, topGap, lineH);

  // px превью на 1 px суфлера: точное отношение при открытом суфлере,
  // константный масштаб — когда закрыт
  const synced = prompterOpen && scroll.maxScroll > 0;
  const ratio = synced ? maxScrollPreview / scroll.maxScroll : scale;
  ratioRef.current = ratio;
  maxRef.current = maxScrollPreview;

  // Сообщаем оператору локальный максимум в px суфлера (для слайдера/прогресса)
  useEffect(() => {
    onLocalMaxScrollRef.current(scale > 0 ? maxScrollPreview / scale : 0);
  }, [maxScrollPreview, scale]);

  // Синхронизация позиции: суфлер открыт → его отчёты (точное положение),
  // закрыт → state.scrollPx (наши же seek/стоп), переведённый через scale.
  // Гейт по prompterOpen: после закрытия окна отчётов больше нет, и scroll
  // держит устаревшие данные — их нельзя использовать.
  useEffect(() => {
    if (prompterOpen && scroll.maxScroll > 0) {
      setPosPx(clamp(scroll.scrollPx * ratio, 0, maxScrollPreview));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prompterOpen, scroll.scrollPx, scroll.maxScroll, maxScrollPreview]);

  useEffect(() => {
    if (!prompterOpen || scroll.maxScroll <= 0) {
      setPosPx(clamp(state.scrollPx * scale, 0, maxScrollPreview));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.scrollPx, prompterOpen, scroll.maxScroll, scale, maxScrollPreview]);

  // Символьный якорь при смене раскладки (закрытый суфлер): та же геометрия,
  // что в окне суфлера — при изменении размера/шрифта/полей пересчитываем
  // позицию так, чтобы под линией чтения остался тот же фрагмент текста.
  const geomKey = [
    settings.fontSize,
    settings.lineHeight,
    settings.fontFamily,
    winW,
    settings.readingLinePos,
    settings.topMargin,
    settings.bottomMargin,
  ].join('|');
  const prevKeyRef = useRef(geomKey);
  const snapRef = useRef<{
    lines: LineInfo[];
    lineH: number;
    readingY: number;
    bottomStart: number;
  } | null>(null);
  // Эффект декларирован РАНЬШЕ, чем обновление snapRef, поэтому в момент
  // запуска snapRef содержит геометрию ПРЕДЫДУЩЕГО рендера — то, что нужно.
  useEffect(() => {
    if (geomKey === prevKeyRef.current) return;
    prevKeyRef.current = geomKey;
    const prev = snapRef.current;
    if (!prompterOpen && prev && prev.lines.length > 0) {
      setPosPx((cur) => {
        const anchor = charAnchorAtLines(
          prev.lines,
          prev.lineH,
          prev.readingY,
          prev.bottomStart,
          cur,
        );
        return scrollPosForAnchor(anchor, lines, lineH, readingY, bottomStart, maxScrollPreview);
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [geomKey]);
  useEffect(() => {
    snapRef.current = { lines, lineH, readingY, bottomStart };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  });

  const pos = clamp(posPx, 0, maxScrollPreview);

  // Активная строка и видимый диапазон — та же формула, что в суфлере
  const idx = activeLineIndex(readingY, bottomStart, pos, lineH, lines.length);
  const range = visibleLineRange(idx, readingY, bottomStart, topGap, lineH, lines.length);

  // Колесо мыши: прокрутка перематывает суфлер (native-слушатель на контейнере,
  // чтобы срабатывал preventDefault — страница не скроллится; boxRef существует
  // всегда, в отличие от экрана, который появляется после первого замера)
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent): void => {
      e.preventDefault();
      const r = ratioRef.current;
      if (r <= 0 || maxRef.current <= 0) return;
      const next = clamp(posRef.current + e.deltaY, 0, maxRef.current);
      if (next === posRef.current) return;
      setPosPx(next);
      seekRef.current(Math.round(next / r));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const onPointerDown = (e: React.PointerEvent): void => {
    dragRef.current = { y: e.clientY, pos: posRef.current };
    setDragging(true);
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent): void => {
    const d = dragRef.current;
    if (!d) return;
    const r = ratioRef.current;
    if (r <= 0 || maxRef.current <= 0) return;
    const next = clamp(d.pos - (e.clientY - d.y), 0, maxRef.current);
    setPosPx(next);
    seekRef.current(Math.round(next / r));
  };
  const endDrag = (): void => {
    dragRef.current = null;
    setDragging(false);
  };

  if (box.w === 0) return <div ref={boxRef} className="preview" />;

  const highlightBg = settings.highlightLine
    ? highlightBackground(settings.backgroundColor)
    : undefined;

  return (
    <div ref={boxRef} className="preview">
      {segments.every((s) => !s.text.trim()) ? (
        <div className="preview-empty">Примените текст — здесь появится превью суфлера</div>
      ) : (
        <div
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
              color: settings.textColor,
            }}
          >
            {Array.from({ length: range.last - range.first + 1 }, (_, o) => {
              const i = range.first + o;
              const line = lines[i];
              const isEmpty = line.text.length === 0;
              return (
                <div
                  key={i}
                  className={[
                    i === idx ? 'preview-line active' : 'preview-line',
                    line.align !== 'left' ? `align-${line.align}` : '',
                  ].join(' ')}
                  style={{
                    top: i * lineH,
                    height: lineH,
                    fontSize: settings.fontSize * scale,
                    lineHeight: `${settings.lineHeight}`,
                    fontFamily: settings.fontFamily,
                    backgroundColor: i === idx ? highlightBg : undefined,
                  }}
                  data-empty={isEmpty}
                >
                  {isEmpty
                    ? '\u00A0'
                    : line.words.map((w, wi) => {
                        const seg = segments[w.segIndex];
                        return (
                          <span key={wi} className={fmtClass(seg)}>
                            {w.word}{' '}
                          </span>
                        );
                      })}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
