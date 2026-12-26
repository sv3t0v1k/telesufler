import { useLibrary, Notes, PlaylistPanel, Profiles, type Pin } from './Library';
import { charAnchorAtLines, scrollPosForAnchor, textWidthForWindow } from '../lib/geometry';
import { breakLines } from '../lib/measure';
import { useControls } from '../lib/useControls';
import { controlPatch } from '../lib/controls';
import { ControllerPanel } from './ControllerPanel';
import { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import {
  DEFAULT_SETTINGS,
  MAX_WPM,
  MAX_TEXT_LENGTH,
  toSegments,
  segmentsToRaw,
  type PrompterState,
  type DisplayInfo,
  type ScrollReport,
} from '@shared/types';
import { formatRemaining } from '../lib/timing';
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
    seekId: 0,
    settings: { ...DEFAULT_SETTINGS },
    playing: false,
    reverse: false,
    scrollPx: 0,
    maxScroll: 0,
    prompterOpen: false,
    prompterMode: 'fullscreen',
    countdown: null,
    locked: false,
    scriptPositions: {},
  });
  const library = useLibrary();
  const [tab, setTab] = useState('Сценарий');
  const [draft, setDraft] = useState('');
  const [loaded, setLoaded] = useState(false);
  const busy = state.playing || state.countdown !== null;
  const locked = !loaded || state.locked || busy;
  const published = useMemo(() => toSegments(state.text), [state.text]);
  const liveText = useMemo(() => segmentsToRaw(published), [published]);
  const textIsChanged = draft !== liveText;
  const [displays, setDisplays] = useState<DisplayInfo[]>([]);
  const [selectedDisplay, setSelectedDisplay] = useState<number | null>(null);
  const [scroll, setScroll] = useState<ScrollReport>({
    seekId: -1,
    scrollPx: 0,
    maxScroll: 0,
    viewportW: 0,
    viewportH: 0,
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
  const sessionStart = useRef<number | null>(null);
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
      const initial = localStorage.getItem(DRAFT_KEY) ?? raw;
      setDraft(initial);
      setHistory([initial]);
      setLoaded(true);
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
  }, [api, showToast]);

  // Черновик не попадает на экран без явного действия оператора.
  useEffect(() => {
    if (!loaded) return;
    const save = () => {
      try {
        localStorage.setItem(DRAFT_KEY, draft);
      } catch {
        showToast('Не удалось сохранить черновик');
      }
    };
    const timer = setTimeout(save, 300);
    window.addEventListener('pagehide', save);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('pagehide', save);
    };
  }, [draft, loaded, showToast]);

  const patch = useCallback(
    (p: Partial<PrompterState>) => {
      api.patchState(p);
    },
    [api],
  );

  const patchSettings = useCallback(
    (next: Partial<PrompterState['settings']>) => {
      const settings = { ...state.settings, ...next };
      patch({ settings });
    },
    [state.settings, patch],
  );

  // ------------------------------------------------------------------
  // Синхронизация из отчётов суфлера применима ТОЛЬКО пока суфлер открыт;
  // после закрытия окна свежих отчётов нет, и scroll держит устаревший
  // максимум — переключаемся на локальный режим.
  const synced = state.prompterOpen && scroll.seekId === state.seekId && scroll.maxScroll > 0;
  // Действующий максимум скролла: отчёты суфлера, либо локальная оценка
  const effectiveMax = synced ? scroll.maxScroll : localMax;
  // Позиция для слайдера/прогресса: отчёты суфлера (открыт), либо
  // state.scrollPx (закрыт — отчётов нет, двигаем сами)
  const displayPx = synced ? scroll.scrollPx : state.scrollPx;
  const progress = effectiveMax > 0 ? Math.min(1, Math.max(0, displayPx / effectiveMax)) : 0;
  const words = useMemo(() => (draft.trim() ? draft.trim().split(/\s+/).length : 0), [draft]);
  const estMinutes = state.settings.wpm > 0 ? words / state.settings.wpm : 0;
  const remainingPx = state.reverse ? displayPx : effectiveMax - displayPx;
  const remainingSeconds = synced && scroll.pxPerSec > 0 ? remainingPx / scroll.pxPerSec : 0;

  useEffect(() => {
    if (state.playing && sessionStart.current === null) {
      sessionStart.current = Date.now();
      setSessionStats(null);
    } else if (!state.playing && sessionStart.current !== null) {
      const actualSeconds = (Date.now() - sessionStart.current) / 1000;
      sessionStart.current = null;
      if (synced && progress >= 1 && actualSeconds > 0) {
        const readWords = liveText.trim().split(/\s+/).length;
        setSessionStats({
          actualSeconds,
          estMinutes: readWords / state.settings.wpm,
          avgWpm: (readWords * 60) / actualSeconds,
        });
      }
    }
  }, [state.playing, state.settings.wpm, synced, progress, liveText]);

  const applyText = (): void => {
    if (!locked && textIsChanged) patch({ text: draft });
  };

  const togglePlay = (): void => {
    if (state.playing) {
      patch({ playing: false });
    } else if (state.countdown !== null && state.countdown > 0) {
      // Во время отсчёта — отмена
      patch({ countdown: null });
    } else if (!state.prompterOpen) {
      showToast('Сначала откройте окно суфлера');
    } else if (loaded && !importing) {
      if (!draft.trim()) return showToast('Сценарий пуст');
      if (textIsChanged && locked) return showToast('Разблокируйте и примените сценарий');
      // Один IPC-переход исключает запуск старой версии и отложенный сброс.
      const countdown = state.settings.countdown || null;
      patch({ ...(textIsChanged ? { text: draft } : {}), playing: countdown === null, countdown });
    }
  };

  const stop = (): void => {
    patch({ playing: false, reverse: false, scrollPx: 0, countdown: null });
  };

  const toEnd = (): void => {
    patch({ playing: false, scrollPx: effectiveMax, countdown: null });
  };

  const handleImport = async (): Promise<void> => {
    if (locked || importing) return;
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
      patch({ scrollPx: Math.min(Math.max(0, px), limit), playing: false, countdown: null });
    },
    [patch, effectiveMax],
  );

  const controls = useControls((action, amount) => {
    if (action === 'play') return togglePlay();
    patch(controlPatch(action, state, displayPx, effectiveMax, scroll.pxPerSec, amount));
  });

  const cues = useMemo(
    () => library.data.notes.find((n) => n.text === liveText)?.cues ?? [],
    [library.data.notes, liveText],
  );
  const cueLayout = useMemo(() => {
    if (!scroll.viewportW || !scroll.viewportH || !synced) return null;
    const { fontSize, fontFamily, lineHeight, readingLinePos, bottomMargin } = state.settings;
    const lines = breakLines(published, fontSize, fontFamily, textWidthForWindow(scroll.viewportW));
    return [
      lines,
      fontSize * lineHeight,
      (scroll.viewportH * readingLinePos) / 100,
      scroll.viewportH * (1 - bottomMargin / 100),
    ] as const;
  }, [published, scroll.viewportW, scroll.viewportH, state.settings, synced]);
  const pins = useMemo<Pin[]>(
    () =>
      cues
        .map((c) => ({
          ...c,
          px:
            cueLayout && c.anchor !== undefined
              ? scrollPosForAnchor(c.anchor, ...cueLayout, effectiveMax)
              : c.fraction * effectiveMax,
        }))
        .sort((a, b) => a.px - b.px),
    [cues, cueLayout, effectiveMax],
  );
  const location = () => ({
    fraction: progress,
    anchor:
      cueLayout && progress > 0 && progress < 1
        ? charAnchorAtLines(...cueLayout, displayPx)
        : undefined,
  });
  const openScript = (text: string) => {
    if (locked) return;
    if (historyTimerRef.current) clearTimeout(historyTimerRef.current);
    setDraft(text);
    setHistory([text]);
    setHistoryIndex(0);
    setSessionStats(null);
    patch({ text, reverse: false, playing: false, countdown: null });
  };
  const commands = { applyText, stop, undo, redo, locked, handleImport };
  const keysRef = useRef(commands);
  keysRef.current = commands;

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const tag = (document.activeElement?.tagName ?? '').toLowerCase();
      const inField = tag === 'textarea' || tag === 'input' || tag === 'select';
      const mod = e.metaKey || e.ctrlKey;
      if (inField && document.activeElement !== textareaRef.current) return;

      if (e.code === 'KeyZ' && mod && !e.shiftKey) {
        // Cmd/Ctrl+Z — отмена
        e.preventDefault();
        if (!keysRef.current.locked) keysRef.current.undo();
        return;
      }
      if (e.code === 'KeyZ' && mod && e.shiftKey) {
        // Cmd/Ctrl+Shift+Z — повтор
        e.preventDefault();
        if (!keysRef.current.locked) keysRef.current.redo();
        return;
      }
      if (e.code === 'KeyY' && mod) {
        // Cmd/Ctrl+Y — повтор (альтернатива)
        e.preventDefault();
        if (!keysRef.current.locked) keysRef.current.redo();
        return;
      }
      if (e.code === 'KeyF' && mod) {
        // Cmd/Ctrl+F — открыть поиск
        e.preventDefault();
        setTab('Сценарий');
        setSearchVisible((v) => !v);
        return;
      }
      if (e.code === 'KeyH' && mod) {
        // Cmd/Ctrl+H — открыть поиск с заменой
        e.preventDefault();
        setTab('Сценарий');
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
      if (e.code === 'KeyO' && mod) {
        e.preventDefault();
        void keysRef.current.handleImport();
        return;
      }
      if (inField) return;

      if (e.code === 'Escape') keysRef.current.stop();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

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

        <nav className="studio-tabs">
          {['Сценарий', 'Плейлисты', 'Настройки', 'Пульт'].map((name) => (
            <button
              key={name}
              aria-pressed={tab === name}
              onClick={() => {
                controls.setLearn(null);
                setTab(name);
              }}
            >
              {name}
            </button>
          ))}
        </nav>
        {library.error && <p role="alert">{library.error}</p>}
        {tab === 'Плейлисты' && (
          <PlaylistPanel
            library={library}
            liveText={liveText}
            draft={draft}
            locked={locked || importing}
            open={openScript}
          />
        )}
        <div className="stack" hidden={tab !== 'Сценарий'}>
          <div className="section editor-section">
            <div className="section-head">
              <h2>Сценарий</h2>
              <div className="actions">
                <button
                  className="btn ghost"
                  disabled={busy || !loaded}
                  onClick={() => patch({ locked: !state.locked })}
                  title={locked ? 'Разблокировать редактирование' : 'Заблокировать редактирование'}
                >
                  {locked ? '🔒' : '🔓'}
                </button>
                <button
                  className="btn ghost"
                  onClick={handleImport}
                  disabled={importing || locked}
                  title="DOCX, PDF, RTF, TXT, MD (Cmd/Ctrl+O)"
                >
                  {importing ? 'Читаем…' : 'Импорт'}
                </button>
                <button
                  className="btn primary"
                  onClick={applyText}
                  disabled={!textIsChanged || locked}
                >
                  Применить {textIsChanged ? '●' : ''}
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
                    <button
                      className="btn ghost"
                      onClick={replaceOne}
                      disabled={locked || !searchQuery}
                    >
                      Заменить
                    </button>
                    <button
                      className="btn ghost"
                      onClick={replaceAll}
                      disabled={locked || !searchQuery}
                    >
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
                if (locked) return;
                const newText = e.target.value;
                setDraft(newText);
                pushHistory(newText);
              }}
              readOnly={locked}
              maxLength={MAX_TEXT_LENGTH}
              spellCheck={false}
            />
            <div className="stats-row">
              <span>{words} слов</span>
              <span>
                ≈ {formatRemaining(estMinutes * 60)} при {state.settings.wpm} слов/мин
              </span>
            </div>
          </div>

          <Notes library={library} text={liveText} pins={pins} location={location} seek={seekTo} />
          <div className="section">
            <div className="section-head">
              <h2>Содержание</h2>
            </div>
            <OutlineNav
              text={liveText}
              onJumpToOffset={(offset) => {
                // Преобразуем charOffset в приблизительный scrollPx
                const ratio = liveText.length > 0 ? offset / liveText.length : 0;
                const targetPx = ratio * effectiveMax;
                seekTo(targetPx);
              }}
            />
          </div>
        </div>
        <div className="stack" hidden={tab !== 'Настройки'}>
          <Profiles
            library={library}
            settings={state.settings}
            busy={busy}
            apply={(settings) => {
              setActivePreset(null);
              patch({ settings });
              showToast('Профиль применён');
            }}
          />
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
              <button className="btn ghost" onClick={() => api.checkForUpdates()}>
                Проверить обновления
              </button>
            </div>
          </div>
        </div>
        {tab === 'Пульт' && <ControllerPanel controls={controls} />}
      </aside>
      <main className="preview-zone" data-playing={state.playing}>
        <header className="monitor">
          {' '}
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
              onChange={(e) => {
                const id = Number(e.target.value);
                setSelectedDisplay(id);
                if (state.prompterOpen) api.openPrompter(id, state.prompterMode);
              }}
            >
              {displays.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.primary ? '★ ' : ''}
                  {d.label} ({d.bounds.width}×{d.bounds.height})
                </option>
              ))}
            </select>
          </label>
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
        </header>
        <PreviewPane
          state={state}
          scroll={scroll}
          prompterOpen={state.prompterOpen}
          onSeek={seekTo}
          onLocalMaxScroll={setLocalMax}
          segments={published}
        />
        <div className="deck">
          <div className="progress">
            {pins.length > 0 && (
              <div className="cue-track">
                {pins.map((pin) => (
                  <button
                    key={pin.id}
                    className="cue-pin"
                    title={pin.name}
                    aria-label={'Перейти · ' + pin.name}
                    style={{
                      left: (100 * pin.px) / Math.max(1, effectiveMax) + '%',
                      background: pin.color,
                    }}
                    onClick={() => seekTo(pin.px)}
                  />
                ))}
              </div>
            )}
            <span className="progress-label">
              {Math.round(progress * 100)}% · {displayPx.toFixed(0)}px
            </span>
            <span className="progress-time">
              {remainingSeconds > 0 ? `≈ ${formatRemaining(remainingSeconds)} осталось` : '—'}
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
          <div className="transport">
            <button className="btn big play" onClick={togglePlay} title="Пробел">
              {state.countdown !== null && state.countdown > 0
                ? `${state.countdown}…`
                : state.playing
                  ? '⏸ Пауза'
                  : textIsChanged
                    ? '▶ С черновика'
                    : '▶ Пуск'}
            </button>
            <button className="btn big ghost" onClick={stop} title="Стоп и в начало">
              ■ Стоп
            </button>
            <button
              className="btn reverse"
              aria-label="Обратный ход"
              aria-pressed={state.reverse}
              onClick={() => patch({ reverse: !state.reverse })}
            >
              ↶ Назад
            </button>
            <button className="btn ghost" onClick={stop} disabled={displayPx <= 0} title="Home">
              |‹ В начало
            </button>
            <button className="btn ghost" onClick={toEnd} disabled={effectiveMax <= 0} title="End">
              В конец ›|
            </button>
          </div>

          <div className="speed-row">
            {' '}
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
            <div className="tempo" title="Прокрутите колесо для изменения скорости">
              {' '}
              <div className="section-head">
                <h2>Скорость</h2>
                <span className="value">
                  {state.settings.wpm} <small>слов/мин</small>
                </span>
              </div>
              <input
                type="range"
                min={1}
                max={MAX_WPM}
                step={1}
                value={state.settings.wpm}
                onChange={(e) => patchSettings({ wpm: Number(e.target.value) })}
              />
            </div>
          </div>
        </div>{' '}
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
