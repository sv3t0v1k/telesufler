# Телесуфлер

Профессиональный телесуфлер: операторское окно + полноэкранное окно суфлера.

## Сборка

```bash
npm ci
npm run typecheck
npm run build
npm run pack:mac      # macOS
npm run pack:win      # Windows x64
npm run pack:all      # macOS + Windows x64
```

## Разработка

```bash
npm run dev
```

## GitHub Actions

При пуше тега `v*` workflow автоматически собирает macOS и Windows и публикует релиз на GitHub.
