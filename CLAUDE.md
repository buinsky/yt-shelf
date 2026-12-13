# Video Shelf for YouTube (раньше YT Shelf) — расширение Firefox «полка видео YouTube»

Перед работой прочитать: `README.md`, `docs/ТЗ.md`, `docs/архитектура.md`, `docs/youtube-данные.md`. Макет библиотеки — `docs/img/макет.png`.

## Правила проекта

- Только Firefox, Manifest V3, фон — event page (`background.scripts`), `strict_min_version` 140. API — `browser.*` с промисами.
- В `src/` нет сборщика и npm-зависимостей: обычные JS и CSS. Так AMO не требует исходников при подписи. Сторонний код, если понадобится, — в `src/vendor/`, неминифицированный, с лицензией.
- Данные — только в `storage.local`, никуда не отправлять (`data_collection_permissions: none`). Не делать запросов к `youtubei/v1/*` с подписью из cookies: данные берём со страниц, которые загрузил сам YouTube (см. `docs/youtube-данные.md`).
- Все селекторы и пути к данным YouTube — только в `src/shared/yt-extract.js`. Сломался разбор — сначала проверить живую страницу (Claude in Chrome или Firefox), затем поправить модуль и `docs/youtube-данные.md` с датой проверки.
- `gecko.id` = `{51ad9ccc-cc36-4b3b-ad77-b1dbf9c095b6}` — не менять, иначе потеряется полка (данные привязаны к id).
- Схема хранения версионируется (`meta.schema`). Изменение формата — только с миграцией в `store.js`: полка пользователя не должна пропадать при обновлении.
- Интерфейс на английском и русском: строки — в `_locales/en/messages.json` и `_locales/ru/messages.json` (одинаковые ключи; новая строка — в оба файла, проверка `node dev/check-i18n.mjs`).
- Проверка перед сдачей: `npx web-ext lint --source-dir src` без ошибок и ручная проверка в Firefox (`npx web-ext run --source-dir src` или about:debugging).
- Проверяя страницу просмотра, не включать видео без нужды: просмотры попадают в историю YouTube пользователя.

## Репозиторий

- Публичный: https://github.com/buinsky/yt-shelf (Виктор, 13.12.2026), ветка `main`, git-идентичность — глобальная (buinsky). Активный аккаунт `gh` бывает другим (victor-ai-mods) — не переключать, а пушить токеном buinsky только для команды (PowerShell): `$env:GH_TOKEN = (gh auth token --user buinsky); git -c credential.helper= -c 'credential.helper=!gh auth git-credential' push; Remove-Item Env:GH_TOKEN`.
- Не публиковать: `dist/` (подписанные .xpi), `docs/img/` (скриншоты YouTube с чужими превью), ключи AMO и личные данные (имена профилей, аккаунты) — см. `.gitignore`. Переводы строк — LF (`.gitattributes`).

## Задачи

Task Board, доска «Разработка»: `tb show -C "D:\Work\vs_projects\yt-shelf" --brief`. Заметки по задачам — в `docs/tasks/`, ссылка `[Файл полный\путь.md]` — в «Материалы» задачи.
