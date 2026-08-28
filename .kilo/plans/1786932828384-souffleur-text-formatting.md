# План: форматирование текста в суфлере (выравнивание, жирный, курсив, подчеркивание, ударения)

## Цель
Добавить базовое форматирование текста в окне суфлера: выравнивание (влево/вcentre/вправо), жирный, курсив, подчеркивание, ударения. Редактирование — в операторском окне через toolbar над textarea.

## Текущее состояние
- Текст хранится как plain `string` в `PrompterState.text`
- Редактор — `<textarea>` (SF Mono, monospaced)
- `breakLines()` и `measureWordPx()` измеряют текст одной строкой canvas `measureText`
- `geometry.ts` считает прогресс по длине строки (включая пробелы)
- PreviewPane и PrompterApp используют идентичный pipeline

## Диагноз
Если просто добавить HTML/markdown в строку:
- `breakLines()` сломается: bold-символы шире normal, переносы съедут
- `measureWordPx()` исказит скорость скролла
- `charAnchorAtLines` / `scrollPosForAnchor` посчитают прогресс по длине с markup-символами — позиция чтения прыгнет

## Решение: сегментная модель
Текст хранится как массив сегментов: `FormattedSegment[]`. Каждый сегмент — `{text, bold?, italic?, underline?, stress?, align?}`.

**Почему сегменты, а не markdown/HTML:**
- Нет парсинга на лету — сразу структурированные данные
- Редактор остаётся `<textarea>` — toolbar вставляет/убирает форматирование у выделения
- `breakLines` меряет каждый сегмент отдельно, суммирует ширину — переносы точные
- `measureWordPx` тоже по сегментам — скорость скролла согласована
- `geometry` считает прогресс по видимым символам (без учёта форматирования)

**Ударения:** inline `<span class="fmt-stress">` с `color: var(--stress-color); font-size: 0.85em` — не меняет высоты строки, заметно на расстоянии.

## Изменения в файлах

### `src/shared/types.ts`
- Добавить `FormattedSegment` interface
- Изменить `PrompterState.text` с `string` на `FormattedSegment[]`
- Добавить `raw: string` для backward-compatible импорта (plain text → массив сегментов по умолчанию)
- Добавить `ViewportBounds` (уже есть) и `onPrompterViewport` в `PrompterApi`

### `src/renderer/src/lib/measure.ts`
- `breakLines(text, fontSize, fontFamily, width)` → `breakLines(segments, fontSize, fontFamily, width)`
  - Для каждого сегмента: `ctx.font = buildFontString(segment)` (bold/italic/normal)
  - Мерять слова внутри сегмента отдельно, суммировать ширину
  - Буфер: `width - Math.max(1, fontSize * 0.02)`
- `measureWordPx(lines, fontSize, fontFamily)` → `measureWordPx(segments, fontSize, fontFamily)`
  - Мерять каждый сегмент отдельно, усреднять по видимым словам
- Добавить `buildFontString(segment)` helper

### `src/renderer/src/lib/geometry.ts`
- Добавить `visibleLength(text: string)` — длина без пробелов в начале/конце (или просто `text.trim().length`)
- `charAnchorAtLines(lines, charIndex)` — искать по `visibleLength(lines[i])`, а не `lines[i].length`
- `scrollPosForAnchor(lines, charIndex, lineH)` — то же самое
- `computeMaxScroll(lines, viewportH, settings)` — без изменений (линейная формула)

### `src/renderer/src/prompter/PrompterApp.tsx`
- Рендерить сегменты: внутри `.line` → массив `<span className={...}>` по каждому сегменту
- Активная строка: `.line.active` → `font-weight: 700`, но inline bold не должен конфликтовать (CSS cascade: inline style/class vs parent class — parent font-weight перебивается inline, если inline имеет `font-weight: 700` явно)
- `textWidthForWindow()` → `textWidthForSegments(segments, ...)`
- `breakLines` вызывать с сегментами
- Поддержка `align` на уровне строки: если последний сегмент строки имеет `align: 'center'`/`'right'`, добавить класс `.align-center`/`.align-right` на `.line`

### `src/renderer/src/operator/PreviewPane.tsx`
- То же рендеринг сегментов, но масштабированный (`scale`)
- `textWidthForWindow()` → `textWidthForSegments()`

### `src/renderer/src/operator/OperatorApp.tsx`
- Добавить toolbar над `<textarea>`:
  - Кнопки: Влево / По центру / Вправо (выравнивание параграфа)
  - Кнопки: **B** (жирный), *I* (курсив), <u>U</u> (подчеркивание), *У* (ударение)
  - Кнопка: Очистить форматирование
- Логика toolbar:
  - Получить `selectionStart` / `selectionEnd` из textarea
  - Определить, к какому сегменту относится выделение (по символьному индексу)
  - Переключить флаг у сегмента (toggle bold/italic/underline/stress)
  - Обновить `draft.segments` и `raw` (plain text из segments)
  - После применения — сериализовать в `PrompterState.text` (segments)
- **Fallback для совместимости:** если `text` пришёл как plain string (старый формат), парсить в `[{text, ...}]` один сегмент без форматирования

### `src/renderer/src/operator/operator.css`
- `.formatting-toolbar` — flex row, 36px высота, gap 4px, padding 4px 8px
- `.fmt-btn` — мини кнопка, 28px, border-radius 4px, active state
- `.fmt-bold`, `.fmt-italic`, `.fmt-underline`, `.fmt-stress` — стили для span в prompter/preview
- `.fmt-stress` — `color: #ffcc00; font-size: 0.85em;` (или тема)
- `.line.align-center` → `text-align: center`
- `.line.align-right` → `text-align: right`

### `src/main/index.ts`
- В `sanitizePatch` или wherever `text` обрабатывается — учесть, что `text` теперь `FormattedSegment[]`, не `string`
- Импорт (`import:txt`) — возвращает plain text → оборачивать в `[{text: raw}]`

## Миграция данных
- Существующие сохранения в `localStorage` / state file имеют `text: string`
- При загрузке: если `typeof text === 'string'`, преобразовать в `[{text}]` (совместимость)
- Экспорт/импорт: `raw` поле хранит plain text для совместимости с внешними форматами

## Валидация
1. Создать сегмент с bold → в PreviewPane и Prompter текст жирный, переносы точные
2. Создать сегмент с italic + underline → комбинируются корректно
3. Stress mark → виден цветной акцент, высота строки не меняется
4. Alignment center/right → текст выровнен, `charAnchor` работает (прогресс-бар не прыгает)
5. Изменить fontSize → пересчёт переносов с учётом форматирования, нет overflow
6. Plain text (старый формат) → импортируется корректно, отображается без форматирования
7. Оконный режим → не сломан

## Риски
- Bold/italic glyphs могут быть на 5-10% шире → переносы сдвинутся на 1-2 символа. Митигация: мерять каждый сегмент отдельно, буфер пропорциональный.
- `charAnchor` на границе сегмента: если `charIndex` падает на границу, `visibleLength` даёт точный индекс.
- Toolbar логика: определение сегмента по выделению — требует аккуратной работы с `selectionStart/End`. Если выделение пересекает сегменты — тоogle применяется ко всем пересекаемым.

## Out of scope
- Цвета текста (кроме stress mark)
- Размеры шрифта внутри строки
- Списки/маркеры
- WYSIWYG editor (остаётся textarea + toolbar)
