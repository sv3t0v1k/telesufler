# Телесуфлер — комплексный план улучшений

## Контекст (что есть сейчас)

Зрелое Electron-приложение v0.2.3 (≈2600 строк TS). Архитектура:
- `src/main/index.ts` — единый источник состояния, IPC, окна, атомарный persist (`prompter-state.json` + `.bak`), `sanitizePatch`/`sanitizeSettings` (валидация патчей), `electron-updater`.
- `src/preload/index.ts` — `contextBridge` → `window.prompterApi`.
- `src/renderer/src/operator/*` — окно оператора (`OperatorApp.tsx`, `PreviewPane.tsx`).
- `src/renderer/src/prompter/PrompterApp.tsx` — окно суфлёра: rAF-движок, виртуализация, символьный якорь, drag линии чтения.
- `src/renderer/src/lib/{measure,geometry}.ts` — чистые функции геометрии/переноса строк (идеальны для тестов).
- `src/main/importWorker.ts` — изолированный `utilityProcess` для DOCX/PDF/RTF.
- `src/shared/types.ts` — `AppSettings`, `FormattedSegment`, `PrompterState`.

Что уже хорошо: безопасность (sandbox, валидация, zip-бомба), производительность (спящий rAF, виртуализация до 200k символов), два окна синхронизированы.

**Выявленные уязвимые/пропущенные места:**
1. В проекте нет ни тестов, ни lint-конфига (только `typecheck`) — CI гонит только typecheck+build на тегах.
2. Тултипы форматирования обещают `Cmd+B/I/U`, но в `OperatorApp.tsx:262` они не реализованы; `Cmd/Ctrl+I` уже занят под импорт → конфликт/недоработка.
3. `pdf-parse` v2 дёргается динамическим импортом с нестабильным API (`new PDFParse({data})`, `getInfo/getText/destroy`) — хрупкое место.
4. Нет библиотеки скриптов (только один черновик в `localStorage` + автосохранённое состояние), нет маркеров/cues, нет экспорта, нет пульта ДУ.
5. Авто-проверка обновлений есть, ручной кнопки в UI нет. Только русский язык.

## Вне scope (явно)

- Голосовая авто-прокрутка (follow-the-speaker, нужен STT) — не берём в этом плане.
- Поддержка тач-жестов прайзера сложнее текущего drag — мелочь, не выделяем.
- Смена стека (React 19 / Electron 41) — не трогаем.

---

## Phase 1 — Быстрые победы (низкий риск, UX/полиш)

1. **Починить шорткаты форматирования.** В `OperatorApp.tsx` keydown (рядом с `:262`) добавить для `inField` (textarea в фокусе): `Cmd/Ctrl+B`→`applyFormat({bold:true})`, `I`→italic, `U`→underline. Снять конфликт: перенести импорт с `Cmd/Ctrl+I` на `Cmd/Ctrl+O` (кнопка «Импорт» остаётся), обновить `README.md:75` и тултип кнопки импорта.
   - Решение: форматирование применяется к выделению в `<textarea>`; для снятия — повторный вызов тогглит (логика `applyFormat` уже есть).
2. **Ручная «Проверить обновления».** IPC `updates:check` в `main/index.ts` → `autoUpdater.checkForUpdatesAndNotify()`; преload пробрасывает; кнопка в секции «Окно суфлёра» + toast с результатом (есть/нет/ошибка). Ловить события `autoUpdater` `update-available`/`error` и показывать toast.
3. **Мелочи полиша:** в `PrompterApp.tsx` не гасить `cursor:none` во время drag линии чтения (возвращать `row-resize`); добавить индикатор «идёт воспроизведение» в окно суфлёра (тонкая полоса по краю) — опционально.

## Phase 2 — Качество кода (тесты, lint, CI, PDF)

4. **Извлечь валидацию в `src/shared/validate.ts`.** Перенести `SETTINGS_RANGES`, `HEX_COLOR_RE`, `sanitizeSettings`, `sanitizePatch`, `MAX_SCROLL_PX` из `main/index.ts` (они чистые) и импортировать и в main, и в тестах. Это устраняет необходимость мокать `electron` в тестах.
5. **Добавить Vitest** (`devDependencies`), `vitest.config.ts` (environment `node` + `jsdom` для measure/geometry). Юнит-тесты:
   - `geometry.test.ts`: `clamp`, `computeMaxScroll`, `activeLineIndex`, `visibleLineRange`, `charAnchorAtLines`↔`scrollPosForAnchor` (round-trip на детерминированных строках).
   - `measure.test.ts`: `breakLines` корректно переносит по ширине, пустой ввод → одна пустая строка; `measureWordPx` > 0.
   - `validate.test.ts`: `sanitizePatch` отбрасывает лишние ключи, клонит диапазоны (`wpm`, `fontSize`), валидирует hex, обрезает `text` до `MAX_TEXT_LENGTH`; `toSegments`/`segmentsToRaw` округляются.
   - `api` `getApi()`/fallback — смоук в jsdom.
6. **ESLint + Prettier.** Добавить конфиги, `npm run lint`, запустить `--fix` по коду (проект уже чист по типам). Подключить в `package.json`.
7. **PDF-робастность.** Проверить установленную версию `pdf-parse` (`node_modules/pdf-parse/package.json`), привести `importWorker.ts:31` к реальному API. Если v2 API нестабилен — добавить fallback на `pdfjs-dist` или `mammoth`-подобный лёгкий парсер; обернуть `getText()` в try/catch с понятной ошибкой (уже частично есть).
8. **CI расширить.** В `release.yml` добавить job/триггер `pull_request` (на `main`) с шагами `lint` + `test` + `typecheck` (без публикации). Опционально: матрица `macos arm64` (добавить `--mac --arm64` в build).

## Phase 3 — Новые фичи (ядро продукта)

9. **Библиотека скриптов.** В `PrompterState`/store добавить `scripts: ScriptMeta[]`, где `ScriptMeta = { id, name, text: string|FormattedSegment[], updatedAt }`. IPC: `scripts:list` / `scripts:save` (текущий применённый `draftSegments` или `draft`) / `scripts:load` / `scripts:rename` / `scripts:delete`. Валидировать через `sanitizePatch` (новый белый список). UI оператора: модалка/панель «Мои скрипты» (сохранить/загрузить/переименовать/удалить). Сохранённый `text` хранит форматирование как `FormattedSegment[]`, поэтому `formatRanges` остаётся только живым состоянием редактора.
10. **Маркеры / cues.** Метаданные скрипта расширить `cues: { id, charOffset, label }[]`. В операторе: вставить cue на позицию каретки (кнопка + `Cmd/Ctrl+K`), список cue с переходом. В `PrompterApp.tsx`: компактная пилюля «следующий cue: <label>» + переход по `Home/End`-подобным хоткеям (напр. `,`/`.` или `[`/`]`) — прыжок через `jumpRef` + `wakeRef`, как `End` в `:318`. Прогресс-бар показывает ближайший cue.
11. **Экспорт скрипта.** IPC `export:txt`/`export:md` через `dialog.showSaveDialog` в `main/index.ts`; записывать применённый `draftSegments` как `.txt` (склейка) и `.md` (с `**жирный**`, `*курсив*`, подчёркивание через `<u>`). Кнопка в секции «Сценарий».

## Phase 4 — Продвинутое (по желанию)

12. **Пульт ДУ (foot-pedal).** Рекомендация: **WebHID** в окне оператора (`navigator.hid`, нативно в Chromium/Electron, без новых зависимостей) — поддержка USB-педалей (стандартные HID-consumer/page 0x0C: Play/Pause, Volume). Маппинг: педаль → `togglePlay` / скорость ±. Сетевой пульт (телефон) — **stretch**: локальный `ws`-сервер в main + мини-веб-страница; требует новую зависимость `ws` и выбор порта/безопасности → вынести в отдельную итерацию.
13. **i18n.** Лёгкий словарь `t(key)` + локаль из `app.getLocale()` (ru/en), без тяжёлых фреймворков. Собрать все строки из `OperatorApp.tsx`/`PrompterApp.tsx`. Может быть самостоятельной фазой.

---

## Риски

- **State-файл:** добавление `scripts`/`cues` в тот же JSON — старая схема грузится через `sanitizePatch`, новые поля просто проигнорируются → обратная совместимость есть. Миграцию не писать.
- **WebHID** требует `enableWebHID: true` в `webPreferences` и работает только в окне с фокусом; на части педалей нужна калибровка usage-кодов.
- **breakLines-кэш** (`measure.ts:21`, `MAX_CACHE_ENTRIES=12`, полная очистка) — при больших скриптах может дёргаться; не трогать, пока не подтверждено профилированием.
- **Tests в main**: именно поэтому валидация выносится в `shared/validate.ts` (п.4) — иначе Vitest потянет `electron`.

## Валидация

- `npm run lint && npm run typecheck && npm test` — зелёное в CI и локально.
- Ручной smoke (перечень в PR): импорт DOCX/PDF → применить → сохранить скрипт → перезапуск → скрипт на месте; вставить cue →跳转 в суфлёре; экспорт `.md` открывается; `Cmd+B/I/U` форматируют выделение; кнопка «Проверить обновления» показывает toast; foot-pedal (если п.12) ставит/снимает play.

## Ветка и рабочий процесс

Вся реализация ведётся в **отдельной ветке**, не в `main`/`master`:

- Создать ветку от актуального `HEAD` перед стартом: `git checkout -b feature/telesufler-improvements`.
- Рекомендация: каждую фазу (или крупный пункт) вести отдельным коммитом; при желании — отдельные ветки на фазу (`feature/tests-lint`, `feature/script-library`, …) с последующим merge в `feature/telesufler-improvements`.
- Не пушить и не создавать PR без явной просьбы пользователя.
- Ветка не ломает существующий релизный CI (`.github/workflows/release.yml` триггерится только на теги `v*`), но новый `pull_request`-job из п.8 должен запускаться и на этой ветке.

## Открытые вопросы (решения по умолчанию предложены выше)

- Пульт ДУ: WebHID (без зависимостей) vs сетевой ws-пульт — **рекомендую WebHID сначала**.
- i18n включать в этот план сразу или отдельной фазой — **отдельной фазой (п.13)**.
- Маркеры: char-offset (просто, переживает перенос строк) vs номера строк — **char-offset**.
