import { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import {
  DEFAULT_SETTINGS,
  toSegments,
  segmentsToRaw,
  type FormattedSegment,
  type PrompterState,
  type DisplayInfo,
  type ScrollReport,
} from '@shared/types';
import { getApi } from '../api';
import { PreviewPane } from './PreviewPane';

const FONT_OPTIONS = [
  { label: 'Georgia (сериф)', value: '"Georgia", "Times New Roman", serif' },
  { label: 'Helvetica (гротеск)', value: '"Helvetica Neue", Arial, sans-serif' },
  { label: 'Verdana', value: 'Verdana, Geneva, sans-serif' },
  { label: 'Arial', value: 'Arial, Helvetica, sans-serif' },
  { label: 'RuckSack начертание', value: '"Arial Black", Impact, sans-serif' },
];

const THEME_OPTIONS = [
  { label: 'Белый на чёрном', value: { text: '#ffffff', bg: '#000000' } },
  { label: 'Чёрный на белом', value: { text: '#000000', bg: '#ffffff' } },
  { label: 'Янтарный на чёрном', value: { text: '#ffb000', bg: '#000000' } },
  { label: 'Зелёный на чёрном', value: { text: '#4ade80', bg: '#000000' } },
  { label: 'Светло-серый на чёрном', value: { text: '#cbd5e1', bg: '#000000' } },
];

const DRAFT_KEY = 'telesufler:draft';

type PresetName = 'top' | 'center' | 'bottom';

const PRESETS: Record<
  PresetName,
  { readingLinePos: number; topMargin: number; bottomMargin: number }
> = {
  top: { readingLinePos: 30, topMargin: 5, bottomMargin: 40 },
  center: { readingLinePos: 50, topMargin: 15, bottomMargin: 15 },
  bottom: { readingLinePos: 70, topMargin: 35, bottomMargin: 5 },
};

function ScreenZoneScheme({
  readingLinePos,
  topMargin,
  bottomMargin,
}: {
  readingLinePos: number;
  topMargin: number;
  bottomMargin: number;
}): React.JSX.Element {
  return (
    <div className="mini-scheme">
      <div
        className="mini-scheme__zone mini-scheme__zone--top"
        style={{ height: `${topMargin}%` }}
      />
      <div className="mini-scheme__line" style={{ top: `${readingLinePos}%` }} />
      <div
        className="mini-scheme__zone mini-scheme__zone--bottom"
        style={{ height: `${bottomMargin}%` }}
      />
    </div>
  );
}

export function OperatorApp(): React.JSX.Element {
  const api = getApi();
  const [state, setState] = useState<PrompterState>({
    text: '',
    settings: { ...DEFAULT_SETTINGS },
    playing: false,
    scrollPx: 0,
    maxScroll: 0,
    prompterOpen: false,
    prompterMode: 'fullscreen',
  });
  const [draft, setDraft] = useState('');
  const [formatRanges, setFormatRanges] = useState<
    Array<{
      start: number;
      end: number;
      bold?: boolean;
      italic?: boolean;
      underline?: boolean;
      stress?: boolean;
      align?: 'left' | 'center' | 'right';
    }>
  >([]);
  const [displays, setDisplays] = useState<DisplayInfo[]>([]);
  const [selectedDisplay, setSelectedDisplay] = useState<number | null>(null);
  const [scroll, setScroll] = useState<ScrollReport>({ scrollPx: 0, maxScroll: 0, viewportW: 0 });
  // Локальная оценка maxScroll в px суфлера (пока суфлер закрыт и отчётов нет)
  const [localMax, setLocalMax] = useState(0);
  const [importing, setImporting] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [activePreset, setActivePreset] = useState<PresetName | null>(null);

  const showToast = useCallback((message: string, duration = 3500): void => {
    setToast(message);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(null), duration);
  }, []);

  useEffect(() => {
    api.getState().then((s) => {
      setState(s);
      const raw =
        typeof s.text === 'string' ? s.text : segmentsToRaw(Array.isArray(s.text) ? s.text : []);
      setDraft(localStorage.getItem(DRAFT_KEY) ?? raw);
    });
    const off = api.onState((s) => {
      setState(s);
    });
    const offScroll = api.onScrollReport((r) => setScroll(r));
    const offDisplays = api.onDisplaysChanged(() => {
      api.listDisplays().then((list) => {
        setDisplays(list);
        setSelectedDisplay((prev) =>
          prev && list.some((d) => d.id === prev)
            ? prev
            : (list.find((d) => d.primary)?.id ?? null),
        );
      });
    });
    const offUpdateAvailable = api.onUpdateAvailable(() => showToast('Доступно обновление'));
    const offUpdateNotAvailable = api.onUpdateNotAvailable(() => showToast('Обновлений нет'));
    const offUpdateError = api.onUpdateError((message) => {
      console.error('[updates:error]', message);
      showToast(`Ошибка проверки обновлений: ${message}`, 8000);
    });
    const offUpdateProgress = api.onUpdateProgress(() => showToast('Загрузка обновления…'));
    api.listDisplays().then((list) => {
      setDisplays(list);
      const primary = list.find((d) => d.primary);
      setSelectedDisplay((prev) => prev ?? primary?.id ?? null);
    });
    return () => {
      off();
      offScroll();
      offDisplays();
      offUpdateAvailable();
      offUpdateNotAvailable();
      offUpdateError();
      offUpdateProgress();
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, [showToast]);

  // Автосохранение черновика сценария (переживает перезапуск приложения)
  useEffect(() => {
    const t = setTimeout(() => {
      try {
        localStorage.setItem(DRAFT_KEY, draft);
      } catch {
        // переполнение localStorage — не критично
      }
    }, 300);
    return () => clearTimeout(t);
  }, [draft]);

  const patch = useCallback((p: Partial<PrompterState>) => {
    setState((prev) => ({ ...prev, ...p }));
    api.patchState(p);
  }, []);

  const patchSettings = useCallback(
    (next: Partial<PrompterState['settings']>) => {
      const settings = { ...state.settings, ...next };
      patch({ settings });
    },
    [state.settings, patch],
  );

  const applyFormat = useCallback(
    (
      patch: Partial<{
        bold?: boolean;
        italic?: boolean;
        underline?: boolean;
        stress?: boolean;
        align?: 'left' | 'center' | 'right';
      }>,
    ): void => {
      const ta = textareaRef.current;
      if (!ta) return;
      const start = ta.selectionStart ?? 0;
      const end = ta.selectionEnd ?? 0;
      if (start === end) return;
      setFormatRanges((prev) => {
        const next = [...prev];
        const existingIdx = next.findIndex((r) => r.start === start && r.end === end);
        if (existingIdx >= 0) {
          const existing = next[existingIdx];
          const merged = { ...existing, ...patch };
          const isEmpty =
            !merged.bold && !merged.italic && !merged.underline && !merged.stress && !merged.align;
          if (isEmpty) {
            next.splice(existingIdx, 1);
          } else {
            next[existingIdx] = merged;
          }
        } else {
          next.push({ start, end, ...patch });
        }
        return next;
      });
    },
    [],
  );

  const clearFormat = useCallback((): void => {
    setFormatRanges([]);
  }, []);

  const draftSegments = useMemo(() => {
    if (formatRanges.length === 0) return toSegments(draft);
    const points = new Set<number>();
    for (const r of formatRanges) {
      points.add(Math.max(0, Math.min(r.start, draft.length)));
      points.add(Math.max(0, Math.min(r.end, draft.length)));
    }
    const sorted = Array.from(points).sort((a, b) => a - b);
    const segments: FormattedSegment[] = [];
    for (let i = 0; i < sorted.length - 1; i++) {
      const s = sorted[i];
      const e = sorted[i + 1];
      if (s >= e) continue;
      const segText = draft.slice(s, e);
      if (!segText) continue;
      const seg: FormattedSegment = { text: segText };
      for (const r of formatRanges) {
        if (r.start <= s && r.end >= e) {
          if (r.bold) seg.bold = true;
          if (r.italic) seg.italic = true;
          if (r.underline) seg.underline = true;
          if (r.stress) seg.stress = true;
          if (r.align) seg.align = r.align;
        }
      }
      segments.push(seg);
    }
    return segments;
  }, [draft, formatRanges]);

  // ------------------------------------------------------------------
  const textIsChanged =
    draft !== (typeof state.text === 'string' ? state.text : segmentsToRaw(state.text));
  // Синхронизация из отчётов суфлера применима ТОЛЬКО пока суфлер открыт;
  // после закрытия окна свежих отчётов нет, и scroll держит устаревший
  // максимум — переключаемся на локальный режим.
  const synced = state.prompterOpen && scroll.maxScroll > 0;
  // Действующий максимум скролла: отчёты суфлера, либо локальная оценка
  const effectiveMax = synced ? scroll.maxScroll : localMax;
  // Позиция для слайдера/прогресса: отчёты суфлера (открыт), либо
  // state.scrollPx (закрыт — отчётов нет, двигаем сами)
  const displayPx = synced ? scroll.scrollPx : state.scrollPx;
  const progress = effectiveMax > 0 ? Math.min(1, Math.max(0, displayPx / effectiveMax)) : 0;
  const words = draft.trim() ? draft.trim().split(/\s+/).length : 0;
  const estMinutes = state.settings.wpm > 0 ? words / state.settings.wpm : 0;

  const applyText = useCallback((): void => {
    const textToApply = formatRanges.length > 0 ? draftSegments : draft;
    const current = typeof state.text === 'string' ? state.text : segmentsToRaw(state.text);
    if (draft === current && formatRanges.length === 0) return;
    patch({ text: textToApply });
    setFormatRanges([]);
  }, [draft, draftSegments, formatRanges, state.text, patch]);

  const togglePlay = (): void => {
    patch({ playing: !state.playing });
  };

  const stop = (): void => {
    patch({ playing: false, scrollPx: 0 });
  };

  const toStart = (): void => {
    patch({ playing: false, scrollPx: 0 });
  };

  const toEnd = (): void => {
    patch({ playing: false, scrollPx: effectiveMax });
  };

  const handleImport = async (): Promise<void> => {
    setImporting(true);
    try {
      const res = await api.importText();
      if (res.ok) {
        setDraft(res.text);
        showToast(`Импортировано: ${res.text.length.toLocaleString('ru')} символов`);
      } else if (res.error) {
        showToast(`Импорт не удался: ${res.error}`);
      }
    } catch {
      showToast('Не удалось прочитать файл');
    } finally {
      setImporting(false);
    }
  };

  const openPrompter = (mode?: 'fullscreen' | 'window'): void => {
    if (selectedDisplay != null) api.openPrompter(selectedDisplay, mode ?? state.prompterMode);
  };
  const closePrompter = (): void => {
    api.closePrompter();
  };

  // Перемотка суфлера (из превью или слайдера): останавливаем воспроизведение
  const seekTo = useCallback(
    (px: number) => {
      const limit = Math.max(0, effectiveMax);
      patch({ scrollPx: Math.min(Math.max(0, px), limit), playing: false });
    },
    [patch, effectiveMax],
  );

  // Шорткаты оператора: Space, стрелки, Cmd+Enter, Home/End.
  // Используем ref, чтобы обработчик регистрировался один раз.
  const keysRef = useRef({ patch, patchSettings, applyText, togglePlay, applyFormat });
  keysRef.current = { patch, patchSettings, applyText, togglePlay, applyFormat };

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const tag = (document.activeElement?.tagName ?? '').toLowerCase();
      const inField = tag === 'textarea' || tag === 'input' || tag === 'select';
      const mod = e.metaKey || e.ctrlKey;

      if (e.code === 'Enter' && mod) {
        // Cmd/Ctrl+Enter — применить сценарий из любого места
        e.preventDefault();
        keysRef.current.applyText();
        textareaRef.current?.blur();
        return;
      }
      if (inField) {
        if (e.code === 'KeyB' && mod) {
          e.preventDefault();
          keysRef.current.applyText();
          return;
        }
        if (e.code === 'KeyI' && mod) {
          e.preventDefault();
          keysRef.current.applyFormat({ italic: true });
          return;
        }
        if (e.code === 'KeyU' && mod) {
          e.preventDefault();
          keysRef.current.applyFormat({ underline: true });
          return;
        }
        return;
      }

      if (e.code === 'Space') {
        e.preventDefault();
        keysRef.current.togglePlay();
      } else if (e.code === 'ArrowUp') {
        e.preventDefault();
        keysRef.current.patchSettings({ wpm: Math.min(400, state.settings.wpm + 5) });
      } else if (e.code === 'ArrowDown') {
        e.preventDefault();
        keysRef.current.patchSettings({ wpm: Math.max(20, state.settings.wpm - 5) });
      } else if (e.code === 'Home') {
        e.preventDefault();
        keysRef.current.patch({ playing: false, scrollPx: 0 });
      } else if (e.code === 'End') {
        e.preventDefault();
        keysRef.current.patch({ playing: false, scrollPx: effectiveMax });
      } else if (e.code === 'KeyC' && mod) {
        e.preventDefault();
        keysRef.current.applyText();
      } else if (e.code === 'KeyO' && mod) {
        e.preventDefault();
        void handleImport();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.settings.wpm, effectiveMax]);

  return (
    <div className="operator">
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-dot" />
          <h1>Телесуфлер</h1>
          <span className="badge">
            {importing ? 'чтение…' : words ? `${words} слов` : 'нет текста'}
          </span>
        </div>

        <div className="section editor-section">
          <div className="section-head">
            <h2>Сценарий</h2>
            <div className="actions">
              <button
                className="btn ghost"
                onClick={handleImport}
                disabled={importing}
                title="DOCX, PDF, RTF, TXT, MD (Cmd/Ctrl+O)"
              >
                {importing ? 'Читаем…' : 'Импорт'}
              </button>
              <button className="btn primary" onClick={applyText} disabled={!textIsChanged}>
                Применить {draft !== state.text ? '●' : ''}
              </button>
            </div>
            <kbd title="Cmd/Ctrl+Enter">⌘⏎</kbd>
          </div>
          <div className="formatting-toolbar">
            <div className="fmt-group">
              <button
                className="fmt-btn"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => applyFormat({ align: 'left' })}
                title="По левому краю"
              >
                ⇤
              </button>
              <button
                className="fmt-btn"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => applyFormat({ align: 'center' })}
                title="По центру"
              >
                ⇔
              </button>
              <button
                className="fmt-btn"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => applyFormat({ align: 'right' })}
                title="По правому краю"
              >
                ⇥
              </button>
            </div>
            <div className="fmt-sep" />
            <div className="fmt-group">
              <button
                className="fmt-btn"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => applyFormat({ bold: true })}
                title="Жирный (Cmd+B)"
              >
                <b>B</b>
              </button>
              <button
                className="fmt-btn"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => applyFormat({ italic: true })}
                title="Курсив (Cmd+I)"
              >
                <i>I</i>
              </button>
              <button
                className="fmt-btn"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => applyFormat({ underline: true })}
                title="Подчёркивание (Cmd+U)"
              >
                <u>U</u>
              </button>
              <button
                className="fmt-btn"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => applyFormat({ stress: true })}
                title="Ударение"
              >
                У́
              </button>
            </div>
            <div className="fmt-sep" />
            <button
              className="fmt-btn fmt-btn--danger"
              onMouseDown={(e) => e.preventDefault()}
              onClick={clearFormat}
              title="Очистить форматирование"
            >
              ✕
            </button>
          </div>
          <textarea
            ref={textareaRef}
            className="script-input"
            placeholder="Вставьте текст сценария или нажмите «Импорт» — поддерживаются DOCX, PDF, RTF, TXT…"
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value);
              setFormatRanges([]);
            }}
            spellCheck={false}
          />
          <div className="stats-row">
            <span>{words} слов</span>
            <span>
              ≈ {estMinutes.toFixed(1)} мин при {state.settings.wpm} слов/мин
            </span>
          </div>
        </div>

        <div className="section">
          <div className="section-head">
            <h2>Транспорт</h2>
          </div>
          <div className="transport">
            <button className="btn big play" onClick={togglePlay} title="Пробел">
              {state.playing ? '⏸ Пауза' : '▶ Пуск'}
            </button>
            <button className="btn big ghost" onClick={stop} title="Стоп и в начало">
              ⏮ Стоп
            </button>
          </div>
          <div className="transport">
            <button className="btn ghost" onClick={toStart} disabled={displayPx <= 0} title="Home">
              ⏪ В начало
            </button>
            <button className="btn ghost" onClick={toEnd} disabled={effectiveMax <= 0} title="End">
              В конец ⏩
            </button>
          </div>

          <div className="progress">
            <div className="progress-track">
              <div className="progress-fill" style={{ width: `${progress * 100}%` }} />
            </div>
            <span className="progress-label">
              {Math.round(progress * 100)}% · {displayPx.toFixed(0)}px
            </span>
            <input
              className="seek"
              type="range"
              min={0}
              max={Math.max(1, effectiveMax)}
              step={1}
              value={Math.min(displayPx, Math.max(1, effectiveMax))}
              disabled={effectiveMax <= 0}
              onChange={(e) => seekTo(Number(e.target.value))}
              title="Позиция текста"
            />
          </div>
        </div>

        <div className="section">
          <div className="section-head">
            <h2>Скорость</h2>
            <span className="value">
              {state.settings.wpm} <small>слов/мин</small>
            </span>
          </div>
          <input
            type="range"
            min={20}
            max={400}
            step={5}
            value={state.settings.wpm}
            onChange={(e) => patchSettings({ wpm: Number(e.target.value) })}
          />
        </div>

        <div className="section">
          <div className="section-head">
            <h2>Текст</h2>
            <span className="value">{state.settings.fontSize}px</span>
          </div>
          <label className="field">
            <span>Размер</span>
            <input
              type="range"
              min={18}
              max={140}
              step={2}
              value={state.settings.fontSize}
              onChange={(e) => patchSettings({ fontSize: Number(e.target.value) })}
            />
          </label>
          <label className="field">
            <span>Межстрочный</span>
            <input
              type="range"
              min={1.1}
              max={2.2}
              step={0.1}
              value={state.settings.lineHeight}
              onChange={(e) => patchSettings({ lineHeight: Number(e.target.value) })}
            />
          </label>
          <label className="field">
            <span>Шрифт</span>
            <select
              value={state.settings.fontFamily}
              onChange={(e) => patchSettings({ fontFamily: e.target.value })}
            >
              {FONT_OPTIONS.map((f) => (
                <option key={f.label} value={f.value}>
                  {f.label}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="section">
          <div className="section-head">
            <h2>Зона экрана</h2>
          </div>
          <div className="preset-group">
            <button
              type="button"
              className={`preset-btn ${activePreset === 'top' ? 'active' : ''}`}
              onClick={() => {
                patchSettings(PRESETS.top);
                setActivePreset('top');
              }}
            >
              Строка сверху
            </button>
            <button
              type="button"
              className={`preset-btn ${activePreset === 'center' ? 'active' : ''}`}
              onClick={() => {
                patchSettings(PRESETS.center);
                setActivePreset('center');
              }}
            >
              По центру
            </button>
            <button
              type="button"
              className={`preset-btn ${activePreset === 'bottom' ? 'active' : ''}`}
              onClick={() => {
                patchSettings(PRESETS.bottom);
                setActivePreset('bottom');
              }}
            >
              Строка снизу
            </button>
          </div>
          <ScreenZoneScheme
            readingLinePos={state.settings.readingLinePos}
            topMargin={state.settings.topMargin}
            bottomMargin={state.settings.bottomMargin}
          />
          <label className="field">
            <span>
              Позиция строки <small>{state.settings.readingLinePos}%</small>
            </span>
            <input
              type="range"
              min={20}
              max={90}
              value={state.settings.readingLinePos}
              onChange={(e) => {
                patchSettings({ readingLinePos: Number(e.target.value) });
                setActivePreset(null);
              }}
            />
          </label>
          <label className="field">
            <span>
              Поле сверху <small>{state.settings.topMargin}%</small>
            </span>
            <input
              type="range"
              min={0}
              max={40}
              value={state.settings.topMargin}
              onChange={(e) => {
                patchSettings({ topMargin: Number(e.target.value) });
                setActivePreset(null);
              }}
            />
          </label>
          <label className="field">
            <span>
              Поле снизу <small>{state.settings.bottomMargin}%</small>
            </span>
            <input
              type="range"
              min={0}
              max={60}
              value={state.settings.bottomMargin}
              onChange={(e) => {
                patchSettings({ bottomMargin: Number(e.target.value) });
                setActivePreset(null);
              }}
            />
          </label>
        </div>

        <div className="section">
          <div className="section-head">
            <h2>Оформление</h2>
          </div>
          <label className="field">
            <span>Тема</span>
            <select
              value={[state.settings.textColor, state.settings.backgroundColor].join('|')}
              onChange={(e) => {
                const [text, bg] = e.target.value.split('|');
                patchSettings({ textColor: text, backgroundColor: bg });
              }}
            >
              {THEME_OPTIONS.map((t) => (
                <option key={t.label} value={`${t.value.text}|${t.value.bg}`}>
                  {t.label}
                </option>
              ))}
            </select>
          </label>
          <label className="toggle">
            <input
              type="checkbox"
              checked={state.settings.highlightLine}
              onChange={(e) => patchSettings({ highlightLine: e.target.checked })}
            />
            <span>Подсветка строки</span>
          </label>
          <label className="toggle">
            <input
              type="checkbox"
              checked={state.settings.showReadingLine}
              onChange={(e) => patchSettings({ showReadingLine: e.target.checked })}
            />
            <span>Линия чтения</span>
          </label>
          <label className="toggle">
            <input
              type="checkbox"
              checked={state.settings.mirror}
              onChange={(e) => patchSettings({ mirror: e.target.checked })}
            />
            <span>Зеркалирование (для прайзера)</span>
          </label>
        </div>

        <div className="section">
          <div className="section-head">
            <h2>Окно суфлера</h2>
            <span className={state.prompterOpen ? 'status ok' : 'status off'}>
              {state.prompterOpen ? 'открыто' : 'закрыто'}
            </span>
          </div>
          <label className="field">
            <span>Режим</span>
            <select
              value={state.prompterMode}
              onChange={(e) => {
                const mode = e.target.value as 'fullscreen' | 'window';
                patch({ prompterMode: mode });
                // Если суфлер открыт — пересоздаём окно в новом режиме
                if (state.prompterOpen) openPrompter(mode);
              }}
            >
              <option value="fullscreen">Во весь экран</option>
              <option value="window">В окне</option>
            </select>
          </label>
          <label className="field">
            <span>Монитор</span>
            <select
              value={selectedDisplay ?? ''}
              onChange={(e) => setSelectedDisplay(Number(e.target.value))}
            >
              {displays.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.primary ? '★ ' : ''}
                  {d.label} ({d.bounds.width}×{d.bounds.height})
                </option>
              ))}
            </select>
          </label>
          {state.prompterMode === 'window' && (
            <label className="toggle">
              <input
                type="checkbox"
                checked={state.settings.alwaysOnTop}
                onChange={(e) => patchSettings({ alwaysOnTop: e.target.checked })}
              />
              <span>Поверх всех окон</span>
            </label>
          )}
          <div className="row">
            {!state.prompterOpen ? (
              <button
                className="btn primary"
                onClick={() => openPrompter()}
                disabled={selectedDisplay == null}
              >
                {state.prompterMode === 'window' ? 'Открыть в окне' : 'Открыть на экране →→'}
              </button>
            ) : (
              <button className="btn danger" onClick={closePrompter}>
                Закрыть суфлер
              </button>
            )}
          </div>
        </div>
      </aside>
      <main className="preview-zone">
        <PreviewPane
          state={state}
          scroll={scroll}
          prompterOpen={state.prompterOpen}
          onSeek={seekTo}
          onLocalMaxScroll={setLocalMax}
          segments={draftSegments}
        />
      </main>
      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
