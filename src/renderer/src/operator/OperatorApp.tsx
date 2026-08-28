import { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import {
  DEFAULT_SETTINGS,
  toSegments,
  segmentsToRaw,
  type PrompterState,
  type DisplayInfo,
  type ScrollReport,
} from '@shared/types';
import { getApi } from '../api';
import { PreviewPane } from './PreviewPane';
import { parseHeadings } from '../lib/outline';

function OutlineNav({
  text,
  onJumpToOffset,
}: {
  text: string;
  onJumpToOffset: (offset: number) => void;
}): React.JSX.Element {
  const headings = useMemo(() => parseHeadings(text), [text]);

  if (headings.length === 0) {
    return <div className="outline-empty">Нет заголовков MD (# Heading)</div>;
  }

  return (
    <div className="outline">
      {headings.map((h, i) => (
        <button
          key={i}
          className="outline-item"
          style={{ paddingLeft: `${(h.level - 1) * 12 + 8}px` }}
          onClick={() => onJumpToOffset(h.charOffset)}
          title={h.text}
        >
          {h.text}
        </button>
      ))}
    </div>
  );
}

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
    countdown: null,
    locked: false,
    scriptPositions: {},
  });
  const [draft, setDraft] = useState('');
  const [displays, setDisplays] = useState<DisplayInfo[]>([]);
  const [selectedDisplay, setSelectedDisplay] = useState<number | null>(null);
  const [scroll, setScroll] = useState<ScrollReport>({
    scrollPx: 0,
    maxScroll: 0,
    viewportW: 0,
    pxPerSec: 0,
  });
  // Локальная оценка maxScroll в px суфлера (пока суфлер закрыт и отчётов нет)
  const [localMax, setLocalMax] = useState(0);
  const [importing, setImporting] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [activePreset, setActivePreset] = useState<PresetName | null>(null);
  const [searchVisible, setSearchVisible] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [replaceVisible, setReplaceVisible] = useState(false);
  const [replaceQuery, setReplaceQuery] = useState('');
  const [searchMatchCount, setSearchMatchCount] = useState(0);
  const [searchMatchIndex, setSearchMatchIndex] = useState(0);
  const [sessionStart, setSessionStart] = useState<number | null>(null);
  const [sessionStats, setSessionStats] = useState<{
    estMinutes: number;
    actualSeconds: number;
    avgWpm: number;
  } | null>(null);
  const [history, setHistory] = useState<string[]>(['']);
  const [historyIndex, setHistoryIndex] = useState(0);
  const historyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = useCallback((message: string, duration = 3500): void => {
    setToast(message);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(null), duration);
  }, []);

  // Undo/Redo для текста
  const pushHistory = useCallback(
    (text: string) => {
      if (historyTimerRef.current) {
        clearTimeout(historyTimerRef.current);
      }
      historyTimerRef.current = setTimeout(() => {
        setHistory((prev) => {
          const newHistory = prev.slice(0, historyIndex + 1);
          newHistory.push(text);
          if (newHistory.length > 50) newHistory.shift();
          return newHistory;
        });
        setHistoryIndex((prev) => Math.min(prev + 1, 49));
      }, 500);
    },
    [historyIndex],
  );

  const undo = useCallback(() => {
    if (historyIndex > 0) {
      const newIndex = historyIndex - 1;
      setHistoryIndex(newIndex);
      setDraft(history[newIndex]);
    }
  }, [history, historyIndex]);

  const redo = useCallback(() => {
    if (historyIndex < history.length - 1) {
      const newIndex = historyIndex + 1;
      setHistoryIndex(newIndex);
      setDraft(history[newIndex]);
    }
  }, [history, historyIndex]);
  const countMatches = useCallback((text: string, query: string): number => {
    if (!query) return 0;
    const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(escaped, 'gi');
    return (text.match(re) || []).length;
  }, []);

  // Навигация по совпадениям
  const navigateMatch = useCallback(
    (direction: 1 | -1) => {
      if (!searchQuery) return;
      const text = draft;
      const escaped = searchQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const re = new RegExp(escaped, 'gi');
      const matches = [...text.matchAll(re)];
      if (matches.length === 0) return;

      const textarea = textareaRef.current;
      if (!textarea) return;

      const currentPos = textarea.selectionStart;
      let newIndex: number;
      if (direction === 1) {
        newIndex = matches.findIndex((m) => (m.index ?? 0) > currentPos);
        if (newIndex === -1) newIndex = 0;
      } else {
        newIndex = matches.reduce((acc, m, i) => ((m.index ?? 0) < currentPos - 1 ? i : acc), -1);
        if (newIndex === -1) newIndex = matches.length - 1;
      }

      const match = matches[newIndex];
      if (match && match.index !== undefined) {
        textarea.focus();
        textarea.setSelectionRange(match.index, match.index + match[0].length);
        setSearchMatchIndex(newIndex + 1);
      }
    },
    [searchQuery, draft],
  );

  // Замена текущего совпадения
  const replaceOne = useCallback(() => {
    if (!searchQuery) return;
    const textarea = textareaRef.current;
    if (!textarea) return;

    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const selected = draft.slice(start, end);

    const escaped = searchQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(escaped, 'gi');
    if (re.test(selected)) {
      const newText = draft.slice(0, start) + replaceQuery + draft.slice(end);
      setDraft(newText);
      setTimeout(() => {
        textarea.focus();
        textarea.setSelectionRange(start, start + replaceQuery.length);
      }, 0);
    }
    navigateMatch(1);
  }, [searchQuery, replaceQuery, draft, navigateMatch]);

  // Замена всех совпадений
  const replaceAll = useCallback(() => {
    if (!searchQuery) return;
    const escaped = searchQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(escaped, 'gi');
    const count = (draft.match(re) || []).length;
    if (count === 0) return;
    const newText = draft.replace(re, replaceQuery);
    setDraft(newText);
    showToast(`Заменено ${count} совпадений`);
  }, [searchQuery, replaceQuery, draft, showToast]);

  // Закрытие панели поиска
  const closeSearch = useCallback(() => {
    setSearchVisible(false);
    setReplaceVisible(false);
    setSearchQuery('');
    setReplaceQuery('');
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

  // Автосохранение черновика + синхронизация с суфлером
  useEffect(() => {
    const t = setTimeout(() => {
      try {
        localStorage.setItem(DRAFT_KEY, draft);
      } catch {
        // переполнение localStorage — не критично
      }
      // Автоматическая синхронизация текста с суфлером
      const current =
        typeof state.text === 'string'
          ? state.text
          : segmentsToRaw(Array.isArray(state.text) ? s.text : []);
      if (draft !== current) {
        patch({ text: draft });
      }
    }, 300);
    return () => clearTimeout(t);
  }, [draft]);

  // Отслеживание сессии чтения
  const prevPlayingRef = useRef(false);
  useEffect(() => {
    const wasPlaying = prevPlayingRef.current;
    prevPlayingRef.current = state.playing;

    if (!wasPlaying && state.playing) {
      // Начало воспроизведения
      setSessionStart(Date.now());
      setSessionStats(null);
    } else if (wasPlaying && !state.playing && sessionStart) {
      // Окончание воспроизведения — показать статистику
      const actualSeconds = (Date.now() - sessionStart) / 1000;
      const readWords = draft.trim().split(/\s+/).length;
      const avgWpm = actualSeconds > 0 ? (readWords / actualSeconds) * 60 : 0;
      const estMinutes = state.settings.wpm > 0 ? readWords / state.settings.wpm : 0;

      // Показываем статистику только если прочитали больше 50% текста
      const readRatio = effectiveMax > 0 ? displayPx / effectiveMax : 0;
      if (readRatio > 0.5) {
        setSessionStats({ estMinutes, actualSeconds, avgWpm });
      }
    }
  }, [state.playing]);

  // Автоблокировка при воспроизведении или обратном отсчёте
  useEffect(() => {
    const shouldLock = state.playing || (state.countdown !== null && state.countdown > 0);
    if (shouldLock && !state.locked) {
      patch({ locked: true });
    }
  }, [state.playing, state.countdown]);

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

  // ------------------------------------------------------------------
  const textIsChanged =
    draft !==
    (typeof state.text === 'string'
      ? state.text
      : segmentsToRaw(Array.isArray(state.text) ? state.text : []));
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
  const remainingPx = effectiveMax - displayPx;
  const remainingSeconds = scroll.pxPerSec > 0 ? remainingPx / scroll.pxPerSec : 0;

  const applyText = useCallback((): void => {
    const current =
      typeof state.text === 'string'
        ? state.text
        : segmentsToRaw(Array.isArray(state.text) ? state.text : []);
    if (draft === current) return;
    patch({ text: draft });
  }, [draft, state.text, patch]);

  const togglePlay = (): void => {
    if (state.playing) {
      patch({ playing: false });
    } else if (state.countdown !== null && state.countdown > 0) {
      // Во время отсчёта — отмена
      patch({ countdown: null });
    } else if (state.settings.countdown > 0) {
      // Запускаем обратный отсчёт
      patch({ countdown: state.settings.countdown });
    } else {
      patch({ playing: true });
    }
  };

  const stop = (): void => {
    patch({ playing: false, scrollPx: 0, countdown: null });
  };

  const toStart = (): void => {
    patch({ playing: false, scrollPx: 0, countdown: null });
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
  const keysRef = useRef({ patch, patchSettings, applyText, togglePlay, stop, undo, redo });
  keysRef.current = { patch, patchSettings, applyText, togglePlay, stop, undo, redo };

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const tag = (document.activeElement?.tagName ?? '').toLowerCase();
      const inField = tag === 'textarea' || tag === 'input' || tag === 'select';
      const mod = e.metaKey || e.ctrlKey;

      if (e.code === 'KeyZ' && mod && !e.shiftKey) {
        // Cmd/Ctrl+Z — отмена
        e.preventDefault();
        keysRef.current.undo();
        return;
      }
      if (e.code === 'KeyZ' && mod && e.shiftKey) {
        // Cmd/Ctrl+Shift+Z — повтор
        e.preventDefault();
        keysRef.current.redo();
        return;
      }
      if (e.code === 'KeyY' && mod) {
        // Cmd/Ctrl+Y — повтор (альтернатива)
        e.preventDefault();
        keysRef.current.redo();
        return;
      }
      if (e.code === 'KeyF' && mod) {
        // Cmd/Ctrl+F — открыть поиск
        e.preventDefault();
        setSearchVisible((v) => !v);
        return;
      }
      if (e.code === 'KeyH' && mod) {
        // Cmd/Ctrl+H — открыть поиск с заменой
        e.preventDefault();
        setSearchVisible(true);
        setReplaceVisible(true);
        return;
      }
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
        return;
      }

      if (e.code === 'Space') {
        e.preventDefault();
        keysRef.current.togglePlay();
      } else if (e.code === 'Escape') {
        e.preventDefault();
        keysRef.current.stop();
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
                onClick={() => patch({ locked: !state.locked })}
                title={
                  state.locked ? 'Разблокировать редактирование' : 'Заблокировать редактирование'
                }
              >
                {state.locked ? '🔒' : '🔓'}
              </button>
              <button
                className="btn ghost"
                onClick={handleImport}
                disabled={importing || state.locked}
                title="DOCX, PDF, RTF, TXT, MD (Cmd/Ctrl+O)"
              >
                {importing ? 'Читаем…' : 'Импорт'}
              </button>
              <button
                className="btn primary"
                onClick={applyText}
                disabled={!textIsChanged || state.locked}
              >
                Применить {draft !== state.text ? '●' : ''}
              </button>
            </div>
            <kbd title="Cmd/Ctrl+Enter">⌘⏎</kbd>
          </div>
          {searchVisible && (
            <div className="search-panel">
              <div className="search-row">
                <input
                  type="text"
                  className="search-input"
                  placeholder="Найти..."
                  value={searchQuery}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setSearchMatchCount(countMatches(draft, e.target.value));
                    setSearchMatchIndex(e.target.value ? 1 : 0);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      navigateMatch(e.shiftKey ? -1 : 1);
                    } else if (e.key === 'Escape') {
                      e.preventDefault();
                      closeSearch();
                    }
                  }}
                  autoFocus
                />
                <span className="search-counter">
                  {searchQuery ? `${searchMatchIndex}/${searchMatchCount}` : '0/0'}
                </span>
                <button
                  className="btn ghost"
                  onClick={() => navigateMatch(-1)}
                  disabled={!searchQuery}
                >
                  ↑
                </button>
                <button
                  className="btn ghost"
                  onClick={() => navigateMatch(1)}
                  disabled={!searchQuery}
                >
                  ↓
                </button>
                <button
                  className="btn ghost"
                  onClick={() => setReplaceVisible(!replaceVisible)}
                  title="Заменить (Cmd/Ctrl+H)"
                >
                  +
                </button>
                <button className="btn ghost" onClick={closeSearch}>
                  ✕
                </button>
              </div>
              {replaceVisible && (
                <div className="search-row">
                  <input
                    type="text"
                    className="search-input"
                    placeholder="Заменить на..."
                    value={replaceQuery}
                    onChange={(e) => setReplaceQuery(e.target.value)}
                    autoFocus={replaceVisible}
                  />
                  <button className="btn ghost" onClick={replaceOne} disabled={!searchQuery}>
                    Заменить
                  </button>
                  <button className="btn ghost" onClick={replaceAll} disabled={!searchQuery}>
                    Все
                  </button>
                </div>
              )}
            </div>
          )}
          <textarea
            ref={textareaRef}
            className="script-input"
            placeholder="Вставьте текст сценария или нажмите «Импорт» — поддерживаются DOCX, PDF, RTF, TXT…"
            value={draft}
            onChange={(e) => {
              if (state.locked) return;
              const newText = e.target.value;
              setDraft(newText);
              pushHistory(newText);
            }}
            readOnly={state.locked}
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
            <h2>Содержание</h2>
          </div>
          <OutlineNav
            text={draft}
            onJumpToOffset={(offset) => {
              // Преобразуем charOffset в приблизительный scrollPx
              const ratio = draft.length > 0 ? offset / draft.length : 0;
              const targetPx = ratio * effectiveMax;
              seekTo(targetPx);
            }}
          />
        </div>

        <div className="section">
          <div className="section-head">
            <h2>Транспорт</h2>
          </div>
          <label className="field">
            <span>Обратный отсчёт</span>
            <select
              value={state.settings.countdown}
              onChange={(e) => patchSettings({ countdown: Number(e.target.value) })}
            >
              <option value={0}>Выкл</option>
              <option value={3}>3 сек</option>
              <option value={5}>5 сек</option>
            </select>
          </label>
          <div className="transport">
            <button className="btn big play" onClick={togglePlay} title="Пробел">
              {state.countdown !== null && state.countdown > 0
                ? `${state.countdown}…`
                : state.playing
                  ? '⏸ Пауза'
                  : '▶ Пуск'}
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
            <span className="progress-time">
              {remainingSeconds > 0
                ? `≈ ${Math.ceil(remainingSeconds / 60)}:${String(Math.ceil(remainingSeconds) % 60).padStart(2, '0')} осталось`
                : '—'}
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
          <div className="row">
            <button className="btn ghost" onClick={() => api.checkForUpdates()}>
              Проверить обновления
            </button>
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
          segments={toSegments(draft)}
        />
      </main>
      {toast && <div className="toast">{toast}</div>}
      {sessionStats && (
        <div className="stats-overlay">
          <div className="stats-modal">
            <h3>Статистика сессии</h3>
            <div className="stats-grid">
              <div className="stats-item">
                <span className="stats-label">Расчётное время</span>
                <span className="stats-value">{sessionStats.estMinutes.toFixed(1)} мин</span>
              </div>
              <div className="stats-item">
                <span className="stats-label">Фактическое время</span>
                <span className="stats-value">
                  {(sessionStats.actualSeconds / 60).toFixed(1)} мин
                </span>
              </div>
              <div className="stats-item">
                <span className="stats-label">Средняя скорость</span>
                <span className="stats-value">{sessionStats.avgWpm.toFixed(0)} слов/мин</span>
              </div>
            </div>
            <button className="btn primary" onClick={() => setSessionStats(null)}>
              Закрыть
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
