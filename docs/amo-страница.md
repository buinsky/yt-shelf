# Страница в каталоге addons.mozilla.org (listed)

Задача №31 (Виктор, 13.12.2026: «хочу выложить для всех»). Интерфейс — английский и русский (`_locales/en`, `_locales/ru`, `default_locale: en`: русский — у русского Firefox, английский — у всех остальных).

**Публикация (listed) разрешена Виктором 13.12.2026** — название «Video Shelf for YouTube», лицензия Unlicense, текст ниже. Подпись unlisted «для себя» идёт как раньше.

**Страница:** https://addons.mozilla.org/firefox/addon/video-shelf-for-youtube/ — 0.7.1 отправлена listed 13.12.2026, ждёт проверки AMO (статус дополнения 
ominated, пока проверку не пройдёт — в поиске каталога её нет). Название, адрес (slug), основной язык n-US и 4 снимка с подписями поставлены через API в тот же день.

## Решения

1. **Название — решено: «Video Shelf for YouTube»** (Виктор, 13.12.2026), коротко — «Video Shelf»; одинаково в обоих языках (`extName`, `extShortName`, `shelfTitle`). Было `YT Shelf — a shelf for YouTube videos` (ru: «YT Shelf — полка видео YouTube»). Правила AMO и Google: чужой товарный знак — только вида «… for YouTube», не в начале и не похоже на продукт Google; «YT» — сокращение товарного знака, его могут не пропустить. Варианты: оставить «YT Shelf», или **«Video Shelf for YouTube»** / «Полка видео для YouTube» (короткое на панели — «Video Shelf»). Решение 5 в ТЗ — вида «… for YouTube».
2. **Лицензия — решено: The Unlicense** (Виктор, 13.12.2026; `LICENSE` в репозитории, `version.license: "Unlicense"` в `dev/amo-metadata.json`). Варианты были: MIT, MPL-2.0 (обычна для расширений Firefox), GPL-3.0 или «все права защищены». У модов Виктора — The Unlicense (на AMO такой может не быть в списке).
3. **Категория:** «Фото, музыка и видео» (`photos-music-videos`); можно добавить «Вкладки» не по смыслу — не нужно.

## Краткое описание (summary, до 250 знаков)

- en: Save YouTube channels, playlists and single videos to your own shelf in Firefox. Tag them, sort new videos in an inbox, build your own playlists, keep watch progress. Everything stays in your browser.
- ru: Сохраняйте каналы, плейлисты и отдельные видео YouTube на свою полку в Firefox. Теги, «Неразобранное» для новых видео, свои плейлисты, полоски просмотра. Всё хранится только в вашем браузере.

## Описание (en)

Video Shelf keeps YouTube videos you want to watch later in one place — your own library in a Firefox tab.

- **Add with one click.** Open a channel, playlist or video and press the toolbar button: whole channels (Videos, Shorts and Live tabs — your choice) and playlists are collected automatically. Or paste a list of links.
- **Inbox and shelf.** New videos land in the Inbox; pick the ones you want and put them on your Shelf.
- **Tags.** Drag tags onto videos or onto a whole channel; filter by several tags at once (AND / NOT).
- **Your own playlists** with drag-and-drop order — for example, to collect a course that isn't a playlist on YouTube.
- **Watch progress** from YouTube: red progress bars on thumbnails, "hide watched".
- **History with undo** for every action, trash for deleted videos (reloading a channel won't bring them back), export and import to a file.
- Dark and light themes, English and Russian interface.

**Privacy.** The extension stores everything in your browser (`storage.local`) and sends nothing anywhere. It reads only the YouTube pages you open (or opens a channel/playlist in a background tab to collect it) and doesn't use your YouTube account or YouTube APIs.

Not affiliated with YouTube or Google. Source code: https://github.com/buinsky/yt-shelf

## Описание (ru)

Video Shelf собирает видео YouTube, которые вы хотите посмотреть, в одном месте — в своей библиотеке во вкладке Firefox.

- **Добавление в один щелчок.** Откройте канал, плейлист или видео и нажмите кнопку на панели: каналы (вкладки «Видео», Shorts, «Трансляции» — на выбор) и плейлисты загружаются целиком. Можно вставить сразу список ссылок.
- **Неразобранное и полка.** Новые видео попадают в «Неразобранное», нужные вы кладёте на «Полку».
- **Теги.** Перетаскивайте теги на видео или на целый канал; отбор по нескольким тегам сразу (И / НЕ).
- **Свои плейлисты** с порядком перетаскиванием — например, чтобы собрать курс, которого нет плейлистом на YouTube.
- **Полоски просмотра** с YouTube, «Скрыть просмотренные».
- **Журнал с отменой** любого действия, корзина удалённых видео (повторная загрузка канала их не вернёт), сохранение полки в файл и загрузка из файла.
- Тёмная и светлая тема, русский и английский интерфейс.

**Данные.** Всё хранится только в браузере (`storage.local`) и никуда не отправляется. Расширение читает только открытые вами страницы YouTube (или открывает канал и плейлист в фоновой вкладке, чтобы собрать видео) и не пользуется вашим аккаунтом YouTube и YouTube API.

Не связано с YouTube и Google. Исходный код: https://github.com/buinsky/yt-shelf

## Снимки (1280×800, английский Firefox)

Снимает `dev/test-ext.mjs --only amoshots` (канал Blender Guru, 180 видео; см. «Разработка и проверка» в архитектуре):

1. `amo-1-shelf.png` — полка: источники, теги, сетка с отметками «On shelf» и полосками.
2. `amo-2-tags-selection.png` — отбор по тегу, выделение и панель внизу.
3. `amo-3-playlist-menu.png` — свой плейлист «Donut tutorial» и меню видео.
4. `amo-4-popup.png` — окно кнопки на странице канала: вкладки канала и теги.

Снимки в репозиторий не кладутся (на них чужие превью): последние — в `dist\amo\` (13.12.2026).

## Как опубликовать новую версию

1. Название — в `_locales/*/messages.json` (`extName`, `extShortName`, `shelfTitle`) и `name` в `dev/amo-metadata.json`, лицензия — файл `LICENSE` в репозитории и `version.license` в `dev/amo-metadata.json`.
2. `pwsh dev\sign.ps1 -Channel listed` — подпись listed с метаданными `dev/amo-metadata.json` (название, основной язык, описание, категория, лицензия, ссылки). web-ext 10 отправляет этот файл в AMO API как есть (`PUT /addons/addon/<id>/` вместе с `version.upload`, `lib/util/submit-addon.js`), поэтому формат — как у AMO API v5: `categories` — объект по приложениям (`{"firefox": ["photos-music-videos"]}`), `name`, `summary`, `description` (Markdown), `homepage`, `support_url` — по языкам (`en-US`, `ru`), `version.license` — слаг (`MIT`, `MPL-2.0`, `Unlicense` …, проверено по документации 13.12.2026). Для первой listed-версии нужны категории, краткое описание и лицензия. web-ext ждёт одобрения до 15 минут (`--approval-timeout`); не дождался — версия всё равно отправлена, подписанный файл потом — в Developer Hub.
3. Страница без новой версии — `node dev/amo-listing.mjs [--slug <адрес>] [--dry]`: поля `dev/amo-metadata.json` (кроме `version`) — `PATCH` дополнения. Снимки — `node dev/amo-previews.mjs [--replace] dist\amo\amo-1-shelf.png …` (подписи en/ru — в скрипте; без файлов — только показать). Ключи — те же переменные среды, что у web-ext (`dev/amo-api.mjs`, JWT).
4. Listed-версии проходят проверку AMO (автоматическую, иногда ручную) — от минут до нескольких дней.

Найдено при первой публикации (13.12.2026):

- **Название AMO берёт из манифеста только при создании дополнения** (у нас — первая unlisted-загрузка 0.1.0, тогда «YT Shelf — полка видео YouTube», основной язык `ru`). Новые версии его не меняют: listed 0.7.1 вышла со старым названием, только по-русски, и со случайным адресом `3d627cafc17c4632a43a`. Исправлено `dev/amo-listing.mjs --slug video-shelf-for-youtube`; теперь `name` и `default_locale` — в `dev/amo-metadata.json`.
- **Описание — Markdown, не HTML.** С марта 2025 AMO понимает в описании ограниченный Markdown (жирный `**…**`, курсив, ссылки, списки, цитаты, код), а HTML показывает как текст: первая версия описания с `<b>` вышла с видимыми тегами (снимок Виктора), исправлено на `**…**`. Строки с «•» и одиночные переводы строк AMO оставляет как есть. Источник: https://blog.mozilla.org/addons/2025/03/03/markdown/ . API отдаёт описание уже готовым HTML — по нему видно, разобрался ли Markdown (`<strong>`).
- **Подписи снимков:** AMO уменьшает картинку в фоне и при этом перезаписывает запись снимка — подпись, поставленная сразу после загрузки, пропала у 3 снимков из 4. `dev/amo-previews.mjs` ставит подписи после обработки и проверяет.
