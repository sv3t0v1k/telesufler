# План: починка fullscreen-окна суфлера (текст уходит за край + menu bar виден)

## Цель
Сделать так, чтобы в полноэкранном режиме окна суфлера:
1. Текст НЕ уходил за правый край при изменении размера шрифта.
2. Системный menu bar macOS был скрыт (окно занимает весь видео-выход).

## Диагноз

### Почему текст уходит за край в fullscreen
Сейчас fullscreen-окно создаётся как frameless (`frame: false`) с размерами `display.bounds`. На macOS frameless-окно имеет нюансы:
- CSS `100vw` / `100vh` в frameless-окне на macOS может разрешаться в полные `display.bounds`, а не в реальный content area.
- `window.innerWidth` и `getBoundingClientRect()` могут возвращать значения, которые не совпадают с видимой областью.
- `ResizeObserver` + `visualViewport` не дают стабильного результата именно в frameless-окне.

В **оконном** режиме (`frame: true`) этого нет — поэтому там текст не уходит.

### Почему виден menu bar
Окно позиционируется по `display.workArea` (или `display.bounds`), но не использует native fullscreen macOS. `setMenuBarVisibility` / `setAutoHideMenuBar` в Electron работают только на Windows/Linux; на macOS они не скрывают системный menu bar.

## Решение

### 1. Получить надёжный источник truth для ширины контента
Вместо CSS-зависимых методов (`window.innerWidth`, `getBoundingClientRect()`, `visualViewport`) использовать официальный Electron API **`win.getContentBounds()`** — он возвращает именно размер client area (web contents), без рамок и chrome.

**Flow:**
- В `main/index.ts` после создания/показа окна суфлера отправлять в рендерер актуальные content bounds через IPC (`prompter:viewport`).
- При событии `resize` (оконный режим) или `enter-full-screen`/`leave-full-screen` (fullscreen) — обновлять и отправлять заново.
- В рендерере (`PrompterApp.tsx`) получать эти bounds и использовать `contentW` / `contentH` как источник истины для `textWidthForWindow()`.
- `ResizeObserver` оставить как fallback для dev-режима, но в production основным источником делать IPC от main.

### 2. Скрыть menu bar на macOS
Использовать **`win.setSimpleFullScreen(true)`** на macOS для fullscreen-режима. Это эмулирует пре-Lion fullscreen: окно покрывает весь экран включая menu bar, но не уходит в отдельный space. Подходит для суфлера как «киоск».

Для оконного режима менять ничего не нужно.

### 3. Исправить измерение bold/non-bold mismatch (второстепенное, но важное)
Сейчас `breakLines` измеряет текст как `bold`, а неактивные строки рендерятся с `font-weight: 400`. Это даёт консервативный перенос (underfill), а не overflow, но distortion скорости скролла (`measureWordPx` измеряет без bold). Нужно:
- В `breakLines` измерять с тем же `font-weight`, что и рендер (400 для неактивных, 700 для активных). Проще: измерять все строки как `400`, а активную — пересчитывать отдельно, либо измерять как `normal` и добавлять небольшой буфер.
- В `measureWordPx` измерять с тем же `font-weight`, что и `breakLines`.

### 4. CSS: убрать `100vw`/`100vh`
Заменить на `width: 100%; height: 100%` (уже сделано в предыдущем коммите, но нужно убедиться, что это остаётся).

## Изменения в файлах

### `src/main/index.ts`
- В `createPrompterWindow` после `loadRenderer` добавить:
  - Для macOS fullscreen: `win.setSimpleFullScreen(true)`.
  - Слушатель `win.on('resize', ...)` — отправлять `prompter:viewport` с `win.getContentBounds()`.
  - Слушатель `win.on('enter-full-screen', ...)` / `leave-full-screen` — тоже отправлять.
  - На `did-finish-load` отправить первый bounds.
- Добавить IPC handler `prompter:viewport` на стороне main (или отправлять напрямую через `webContents.send`).

### `src/preload/index.ts`
- Добавить метод `onPrompterViewport(cb)` и `getContentBounds()` в exposed API (или просто использовать `webContents.send` из main без preload — можно напрямую, т.к. main → renderer это broadcast).

### `src/renderer/src/prompter/PrompterApp.tsx`
- Добавить `contentBoundsRef` и state для `contentW`/`contentH` от main.
- При получении `prompter:viewport` из main — обновлять `viewport` state.
- `ResizeObserver` оставить как secondary source, но с дебаунсом, чтобы не конфликтовать с IPC.
- Убрать `visualViewport` слушатели (они конфликтуют с правильными данными от main и создают гонку).
- Все `reportScroll` продолжать использовать актуальную ширину.

### `src/renderer/src/lib/measure.ts`
- В `breakLines`: измерять текст с `font-weight: 400` (как у большинства строк) вместо `bold`. Добавить буфер `+ fontSize * 0.015` для активной строки (700), чтобы она не overflow.
- В `measureWordPx`: измерять с `400` (согласовать с `breakLines`).

### `src/renderer/src/prompter/prompter.css`
- Убедиться, что `.prompter-stage` использует `width: 100%; height: 100%` (уже исправлено).

## Валидация
1. Собрать `.app` (`npm run pack:mac`).
2. Открыть суфлер в fullscreen-режиме → menu bar должен быть скрыт.
3. Изменить fontSize через оператор → текст не должен уходить за правый край при любом размере.
4. Переключиться в оконный режим → поведение не должно сломаться.
5. Проверить на Retina-дисплее (если есть) — текст должен быть чётким, без артефактов.

## Риски
- `setSimpleFullScreen` на macOS может не скрыть dock (но menu bar скроет). Если нужно скрыть dock — только kiosk mode, но он агрессивнее.
- `getContentBounds()` возвращает значения в DIP; на Retina нужно убедиться, что мы не делим на `scaleFactor` лишний раз.
- В dev-режиме (`electron-vite dev`) content bounds могут отличаться от production.
