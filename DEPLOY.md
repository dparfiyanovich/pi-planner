# Деплой

GitHub Pages: ветка `main`, папка `/ (root)` → https://dparfiyanovich.github.io/pi-planner/

## Первичное (сделано 04.12.2026)

1. `gh repo create dparfiyanovich/pi-planner --public --source . --push`
2. Pages включён через API:
   `gh api repos/dparfiyanovich/pi-planner/pages -X POST -f build_type=legacy -f "source[branch]=main" -f "source[path]=/"`

## Передеплой после правок

```bash
node src/build.js && node src/tests.js
git add -A && git commit -m "…" && git push
```

Pages пересобирается автоматически при push в `main` (1–2 минуты).

## Проверка

```bash
curl -s -o /dev/null -w '%{http_code}' https://dparfiyanovich.github.io/pi-planner/
```

Важно: `index.html` генерируется `src/build.js` — правки руками в него не вносить, только пересборка. `.nojekyll` в корне обязателен.
