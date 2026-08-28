# План: Телесуфлер — Phase 1-2 из оригинального roadmap

## Контекст

Зрелое Electron-приложение v0.2.6. Реализуем оставшиеся пункты из оригинального roadmap (.kilo/plans/1787578793706-telesufler-improvement-roadmap.md), фазы 1-2.

**Исключаем:** Script Lock (Phase 1.3 из broadcast-improvements).

**Что НЕ готово из оригинального roadmap:**

1. **Ручная «Проверить обновления»** — IPC `updates:check` есть, preload пробрасывает, но кнопки в UI нет
2. **Индикатор воспроизведения** — в окне суфлера нет визуального индикатора «играет»
3. **ESLint** — только Prettier, ESLint конфиг отсутствует
4. **PDF-робастность** — `pdf-parse` использует `PDFParse` класс (потенциально нестабильный API), нет fallback

---

## Phase 1 — Быстрые победы

### 1.1 Ручная «Проверить обновления»

**Проблема:** Автопроверка обновлений работает при запуске, но нет ручной кнопки в UI.

**Решение:**
- Добавить кнопку «Проверить обновления» в секцию «Окно суфлера» в `OperatorApp.tsx`
- Кнопка вызывает `api.checkForUpdates()` (уже реализован в preload)
- Показывать toast с результатом (события `updates:available`/`not-available`/`error` уже подключены)

**Затронутые файлы:**
- `src/renderer/src/operator/OperatorApp.tsx` — кнопка + обработчик

### 1.2 Индикатор воспроизведения в суфлере

**Проблема:** Когда суфлер на другом дисплее, не видно идёт ли воспроизведение.

**Решение:**
- Добавить тонкую цветную полосу (4px) по краю окна суфлера когда `playing=true`
- Цвет — accent (`#3a6bd8`) или цвет темы
- Полоса видна только при `playing=true`, при `playing=false` — прозрачная

**Затронутые файлы:**
- `src/renderer/src/prompter/PrompterApp.tsx` — div-индикатор
- `src/renderer/src/prompter/prompter.css` — стили индикатора

---

## Phase 2 — Качество кода

### 2.1 ESLint

**Проблема:** В `package.json` есть `lint` скрипт (Prettier check), но нет ESLint конфига. CI гоняет `npm run lint`.

**Решение:**
- Добавить ESLint конфиг (flat config `eslint.config.mjs`)
- Использовать `@eslint/js` (уже в devDependencies) + `eslint-plugin-react` (уже в devDependencies)
- Интегрировать Prettier через `eslint-config-prettier` (уже в devDependencies)
- Добавить правила для TypeScript (`@typescript-eslint` — есть в devDependencies)
- Обновить `lint` скрипт: `prettier --check && eslint`

**Затронутые файлы:**
- `eslint.config.mjs` — новый файл
- `package.json` — обновить `lint` скрипт

### 2.2 PDF-робастность

**Проблема:** `pdf-parse` v2 использует `PDFParse` класс с методами `getInfo()`/`getText()`/`destroy()`. API может быть нестабильным между версиями.

**Решение:**
- Проверить текущую версию `pdf-parse` в `node_modules`
- Обернуть `PDFParse` в try/catch с понятным сообщением об ошибке
- Добавить fallback на `pdfjs-dist` (установить как опциональную зависимость) если `PDFParse` не сработал
- Добавить валидацию результата (пустой текст = ошибка)

**Затронутые файлы:**
- `src/main/importWorker.ts` — улучшить обработку PDF
- `package.json` — добавить `pdfjs-dist` (если нужен fallback)

---

## Приоритет и порядок реализации

```
1.1 → 1.2 → 2.1 → 2.2
```

Обоснование: сначала UX-полировка (обновления, индикатор), затем качество кода (ESLint, PDF).

---

## Ветка и рабочий процесс

- Ветка: `feature/roadmap-phase1-2` (от текущего `main`)
- Каждый пункт — отдельный коммит
- Не пушить без явной просьбы

---

## Валидация

- `npm run typecheck && npm test && npm run lint` — зелёное
- Ручной smoke:
  - Кнопка «Проверить обновления» показывает toast
  - При воспроизведении в суфлере видна полоса-индикатор
  - ESLint проходит без ошибок
  - PDF импорт работает корректно, ошибки понятны

---

## Открытые вопросы

1. **ESLint:** использовать flat config (eslint 9+) или legacy? → **Flat config** (eslint 9 уже в devDependencies)
2. **PDF fallback:** добавлять `pdfjs-dist` сразу или только если текущий API сломается? → **Сначала проверить текущий API, fallback по необходимости**
3. **Индикатор воспроизведения:** полоса по всему периметру или только снизу? → **Снизу, 4px**
