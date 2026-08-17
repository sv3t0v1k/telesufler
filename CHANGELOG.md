# Changelog

## 0.1.1 - 2026-08-17

### Исправлено
- Белый экран операторского окна после сборки: React падал на отсутствующий `useMemo` и несуществующей переменной `text`.
- `sanitizePatch` отбрасывал текст в формате `FormattedSegment[]` — теперь массив сегментов сохраняется в состояние.
- Загрузка черновика (`draft`) приводила к падению, если `state.text` был массивом сегментов — добавлено приведение к строке через `segmentsToRaw`.
- Отсутствовал импорт `FormattedSegment` в `PreviewPane.tsx` — TypeScript не знал тип пропса `segments`.
- Кнопки панели форматирования (`B`, `I`, `U`, выравнивание) не применяли стили: клик забирал фокус у `<textarea>`, выделение сбрасывалось. Добавлен `onMouseDown={(e) => e.preventDefault()}`.
- В `operator.css` отсутствовали стили форматирования (`.fmt-bold`, `.fmt-italic`, `.fmt-underline`, `.fmt-stress`, `.align-center`, `.align-right`) — теперь превью отображает форматирование.
- Исправлены несуществующие CSS-переменные `var(--surface)` и `var(--hover)` в панели форматирования.
- Исправлен `withCache` в `measure.ts`: кеш был типизирован как `Map<string, string[]>`, хотя `breakLines` возвращает `LineInfo[]` — в production кеш не работал.
- Исправлены типовые ошибки в `PrompterApp.tsx` (несовместимые сравнения `string[]` и `LineInfo[]`, отсутствующий импорт `FormattedSegment`).
- Добавлен отсутствующий метод `onPrompterViewport` в fallback-реализацию API (`api.ts`).
- Убрано `font-weight: 700` у активной строки в суфлере — активная строка теперь не «прыгает» размером, только выделяется цветом/фоном.

### Изменено
- Обновлена GitHub Actions workflow: добавлен билд для Linux (x64) alongside macOS и Windows.
