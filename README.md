# Video Shelf for YouTube — полка видео YouTube (расширение Firefox)

*A Firefox extension that keeps YouTube videos on a local shelf: whole channels, playlists or single videos, with tags, your own playlists and watch progress. Data stays in the browser (`storage.local`), nothing is sent anywhere. Interface: English and Russian.*

Название с 13.12.2026 — «Video Shelf for YouTube» (раньше «YT Shelf»; папка, репозиторий и формат файла полки — `yt-shelf`). Расширение сохраняет видео YouTube в свою библиотеку: целыми каналами или по одному, с превью, длительностью, полоской просмотра и названием. Видео раскладываются по спискам, на них вешаются теги (перетаскиванием), по тегам и тексту можно искать.

**Состояние (14.12.2026):** версия 0.8.0 в `src/` — кнопка на панели Firefox, загрузка каналов (вкладки «Видео», Shorts, «Трансляции»), плейлистов и видео, выбор плейлистов списком с «Плейлистов» библиотеки YouTube и вкладки «Плейлисты» канала (уже лежащие на полке отмечены), полка во вкладке: список «Все / Неразобранное / Полка», источники и теги, свои плейлисты, вид карточек, журнал действий с отменой, корзина удалённых видео, зелёная галочка на значке у видео с полки, тёмная и светлая тема, интерфейс на английском и русском. В каталоге Firefox: https://addons.mozilla.org/firefox/addon/video-shelf-for-youtube/ (0.7.1 отправлена 13.12.2026, ждёт проверки AMO). Подписанные сборки «для себя» — `dist/yt-shelf-<версия>.xpi` (последняя 0.8.0). Что сделано и как проверено — [docs/tasks/первая-версия.md](docs/tasks/первая-версия.md), [docs/tasks/доработки-0.5.md](docs/tasks/доработки-0.5.md), [docs/tasks/доработки-0.6.md](docs/tasks/доработки-0.6.md), [docs/tasks/доработки-0.7.md](docs/tasks/доработки-0.7.md), [docs/tasks/плейлисты-списком.md](docs/tasks/плейлисты-списком.md). Макеты — [docs/макет/](docs/макет/).

## Документы

- [docs/ТЗ.md](docs/ТЗ.md) — что должно уметь, полка и кнопка на панели по макетам, решения.
- [docs/youtube-данные.md](docs/youtube-данные.md) — откуда брать данные на страницах YouTube (страница канала проверена 12.12.2026).
- [docs/архитектура.md](docs/архитектура.md) — части расширения, модель данных, черновик `manifest.json`, запуск, подпись.
- [docs/amo-страница.md](docs/amo-страница.md) — черновик страницы в каталоге addons.mozilla.org: название, описание, снимки.
- `docs/img/` — скриншоты YouTube и макет библиотеки (только в локальной копии: в репозиторий не входят — на них чужие превью).
- План работ — Task Board, доска «Разработка» этой папки: `tb show -C "D:\Work\vs_projects\yt-shelf" --brief`.

## Папки

```
yt-shelf/
  README.md, CLAUDE.md
  docs/        документы, макеты, заметки по задачам (docs/tasks)
  dev/         проверки: web-ext lint, тексты, автотест в Firefox (WebDriver BiDi), подпись на AMO
  src/         само расширение — то, что попадает в .xpi (manifest.json в корне src)
```

## Запуск при разработке

```
npx web-ext run --source-dir src        # временный профиль Firefox, перезагрузка при сохранении
npx web-ext lint --source-dir src       # проверка, как на AMO
```

Или в своём Firefox: `about:debugging` → «Этот Firefox» → «Загрузить временное дополнение…» → `src/manifest.json`. Так видны полоски просмотра вашего аккаунта; расширение работает до перезапуска браузера.

Подписанная сборка для постоянной установки — AMO, вариант «On your own» (unlisted): см. «Подпись и установка» в [docs/архитектура.md](docs/архитектура.md).

## Лицензия

The Unlicense — общественное достояние, см. [LICENSE](LICENSE). Значки в `src/shared/icons.js` — Material Icons (Google, Apache 2.0).
