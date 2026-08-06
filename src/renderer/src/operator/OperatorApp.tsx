import { useEffect, useRef, useState, useCallback } from 'react'
import { DEFAULT_SETTINGS, type PrompterState, type DisplayInfo, type ScrollReport } from '@shared/types'
import { getApi } from '../api'
import { PreviewPane } from './PreviewPane'

const FONT_OPTIONS = [
  { label: 'Georgia (сериф)', value: '"Georgia", "Times New Roman", serif' },
  { label: 'Helvetica (гротеск)', value: '"Helvetica Neue", Arial, sans-serif' },
  { label: 'Verdana', value: 'Verdana, Geneva, sans-serif' },
  { label: 'Arial', value: 'Arial, Helvetica, sans-serif' },
  { label: 'RuckSack начертание', value: '"Arial Black", Impact, sans-serif' }
]

const THEME_OPTIONS = [
  { label: 'Белый на чёрном', value: { text: '#ffffff', bg: '#000000' } },
  { label: 'Чёрный на белом', value: { text: '#000000', bg: '#ffffff' } },
  { label: 'Янтарный на чёрном', value: { text: '#ffb000', bg: '#000000' } },
  { label: 'Зелёный на чёрном', value: { text: '#4ade80', bg: '#000000' } },
  { label: 'Светло-серый на чёрном', value: { text: '#cbd5e1', bg: '#000000' } }
]

export function OperatorApp(): React.JSX.Element {
  const api = getApi()
  const [state, setState] = useState<PrompterState>({
    text: '',
    settings: { ...DEFAULT_SETTINGS },
    playing: false,
    scrollPx: 0,
    maxScroll: 0,
    prompterOpen: false
  })
  const [draft, setDraft] = useState('')
  const [displays, setDisplays] = useState<DisplayInfo[]>([])
  const [selectedDisplay, setSelectedDisplay] = useState<number | null>(null)
  const [scroll, setScroll] = useState<ScrollReport>({ scrollPx: 0, maxScroll: 0 })
  const [importing, setImporting] = useState(false)
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    api.getState().then((s) => {
      setState(s)
      setDraft(s.text)
    })
    const off = api.onState((s) => {
      setState(s)
    })
    const offScroll = api.onScrollReport((r) => setScroll(r))
    const offDisplays = api.onDisplaysChanged(() => {
      api.listDisplays().then((list) => {
        setDisplays(list)
        setSelectedDisplay((prev) => (prev && list.some((d) => d.id === prev) ? prev : (list.find((d) => d.primary)?.id ?? null)))
      })
    })
    api.listDisplays().then((list) => {
      setDisplays(list)
      const primary = list.find((d) => d.primary)
      setSelectedDisplay((prev) => prev ?? primary?.id ?? null)
    })
    return () => {
      off()
      offScroll()
      offDisplays()
    }
  }, [])

  const patch = useCallback((p: Partial<PrompterState>) => {
    setState((prev) => ({ ...prev, ...p }))
    api.patchState(p)
  }, [])

  const patchSettings = useCallback(
    (next: Partial<PrompterState['settings']>) => {
      const settings = { ...state.settings, ...next }
      patch({ settings })
    },
    [state.settings, patch]
  )

  // ------------------------------------------------------------------
  const textIsChanged = draft !== state.text
  const progress = scroll.maxScroll > 0 ? scroll.scrollPx / scroll.maxScroll : 0
  const words = draft.trim() ? draft.trim().split(/\s+/).length : 0
  const estMinutes = state.settings.wpm > 0 ? words / state.settings.wpm : 0

  const applyText = (): void => {
    patch({ text: draft })
  }

  const togglePlay = (): void => {
    patch({ playing: !state.playing })
  }

  const stop = (): void => {
    patch({ playing: false, scrollPx: 0 })
  }

  const handleImport = async (): Promise<void> => {
    setImporting(true)
    try {
      const text = await api.importText()
      if (text !== null) setDraft(text)
    } finally {
      setImporting(false)
    }
  }

  const openPrompter = (): void => {
    if (selectedDisplay != null) api.openPrompter(selectedDisplay)
  }
  const closePrompter = (): void => {
    api.closePrompter()
  }

  // Перемотка суфлера (из превью или слайдера): останавливаем воспроизведение
  const seekTo = useCallback(
    (px: number) => {
      const limit = Math.max(0, scroll.maxScroll)
      patch({ scrollPx: Math.min(Math.max(0, px), limit), playing: false })
    },
    [patch, scroll.maxScroll]
  )

  // Шорткаты оператора: Space, стрелки, Cmd+Enter
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const tag = (document.activeElement?.tagName ?? '').toLowerCase()
      const inField = tag === 'textarea' || tag === 'input' || tag === 'select'
      if (e.code === 'Space' && !inField) {
        e.preventDefault()
        togglePlay()
      } else if (e.code === 'ArrowUp' && !inField) {
        e.preventDefault()
        patchSettings({ wpm: Math.min(400, state.settings.wpm + 5) })
      } else if (e.code === 'ArrowDown' && !inField) {
        e.preventDefault()
        patchSettings({ wpm: Math.max(20, state.settings.wpm - 5) })
      } else if (e.code === 'KeyC' && (e.metaKey || e.ctrlKey) && !inField) {
        e.preventDefault()
        applyText()
      } else if (e.code === 'KeyI' && (e.metaKey || e.ctrlKey) && !inField) {
        e.preventDefault()
        handleImport()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  return (
    <div className="operator">
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-dot" />
          <h1>Телесуфлер</h1>
          <span className="badge">{importing ? 'чтение…' : words ? `${words} слов` : 'нет текста'}</span>
        </div>

        <div className="section editor-section">
          <div className="section-head">
            <h2>Сценарий</h2>
            <div className="actions">
              <button className="btn ghost" onClick={handleImport} disabled={importing} title="DOCX, PDF, RTF, TXT, MD">
                {importing ? 'Читаем…' : 'Импорт'}
              </button>
              <button className="btn primary" onClick={applyText} disabled={!textIsChanged}>
                Применить {draft !== state.text ? '●' : ''}
              </button>
            </div>
            <kbd title="Cmd/Ctrl+Enter">⌘⏎</kbd>
          </div>
          <textarea
            ref={textareaRef}
            className="script-input"
            placeholder="Вставьте текст сценария или нажмите «Импорт» — поддерживаются DOCX, PDF, RTF, TXT…"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            spellCheck={false}
          />
          <div className="stats-row">
            <span>{words} слов</span>
            <span>≈ {estMinutes.toFixed(1)} мин при {state.settings.wpm} слов/мин</span>
          </div>
        </div>

        <div className="section">
          <div className="section-head">
            <h2>Транспорт</h2>
          </div>
          <div className="transport">
            <button className="btn big" onClick={togglePlay} title="Пробел">
              {state.playing ? '⏸ Пауза' : '▶ Пуск'}
            </button>
            <button className="btn big ghost" onClick={stop} title="Начало">
              ⏮ Стоп
            </button>
          </div>

          <div className="progress">
            <div className="progress-track">
              <div className="progress-fill" style={{ width: `${progress * 100}%` }} />
            </div>
            <span className="progress-label">
              {Math.round(progress * 100)}% · {scroll.scrollPx.toFixed(0)}px
            </span>
            <input
              className="seek"
              type="range"
              min={0}
              max={Math.max(1, scroll.maxScroll)}
              step={1}
              value={Math.min(scroll.scrollPx, Math.max(1, scroll.maxScroll))}
              disabled={scroll.maxScroll <= 0}
              onChange={(e) => seekTo(Number(e.target.value))}
              title="Позиция текста"
            />
          </div>
        </div>

        <div className="section">
          <div className="section-head">
            <h2>Скорость</h2>
            <span className="value">{state.settings.wpm} <small>слов/мин</small></span>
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
          <label className="field">
            <span>Позиция строки <small>{state.settings.readingLinePos}%</small></span>
            <input
              type="range"
              min={20}
              max={90}
              value={state.settings.readingLinePos}
              onChange={(e) => patchSettings({ readingLinePos: Number(e.target.value) })}
            />
          </label>
          <label className="field">
            <span>Поле сверху <small>{state.settings.topMargin}%</small></span>
            <input
              type="range"
              min={0}
              max={40}
              value={state.settings.topMargin}
              onChange={(e) => patchSettings({ topMargin: Number(e.target.value) })}
            />
          </label>
          <label className="field">
            <span>Поле снизу <small>{state.settings.bottomMargin}%</small></span>
            <input
              type="range"
              min={0}
              max={60}
              value={state.settings.bottomMargin}
              onChange={(e) => patchSettings({ bottomMargin: Number(e.target.value) })}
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
                const [text, bg] = e.target.value.split('|')
                patchSettings({ textColor: text, backgroundColor: bg })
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
          <div className="row">
            {!state.prompterOpen ? (
              <button className="btn primary" onClick={openPrompter} disabled={selectedDisplay == null}>
                Открыть на экране →→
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
        <PreviewPane state={state} scroll={scroll} onSeek={seekTo} />
      </main>
    </div>
  )
}