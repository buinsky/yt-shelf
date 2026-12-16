# Откуда брать данные на страницах YouTube

Разметка YouTube меняется несколько раз в год. Всё, что здесь написано, — состояние на дату проверки. Если импорт сломался, сначала проверьте на живой странице и поправьте этот файл и `src/shared/yt-extract.js`. Все селекторы и пути к данным держать в этом одном модуле.

## Страница канала, вкладка «Видео» — ПРОВЕРЕНО 12.12.2026

Проверка: Chrome, вход в аккаунт, `https://www.youtube.com/@dgryzlovart/videos`, интерфейс на русском. В Firefox 162 (без входа, 12.12.2026) — то же самое.

### Карточки и догрузка

- Карточка — `ytd-rich-item-renderer`, внутри `yt-lockup-view-model`. Это новый формат «lockup»; старого `ytd-rich-grid-media` на странице нет.
- Сразу загружено 30 карточек, остальные YouTube подгружает при прокрутке.
- Прокрутка `window.scrollTo(0, document.documentElement.scrollHeight)` 6 раз с паузой 1,5 с загрузила весь канал: 30 → 89 видео. После этого `ytd-continuation-item-renderer` на странице больше нет — значит, загружено всё.
- Правило окончания для автопрокрутки: `ytd-continuation-item-renderer` исчез **или** число карточек не растёт N попыток подряд (сеть медленная, YouTube не ответил). Предел — на случай каналов с тысячами видео (например, 5000 карточек или 10 минут); показывать ход на кнопке, дать отменить.
- Полная загрузка страницы в Chrome один раз зависла на `readyState = loading` (пустая страница больше 20 с); вторая попытка прошла за 1 с. Импорт должен ждать карточки с тайм-аутом и не падать.
- **Фоновая вкладка** (Firefox 162, проверено 12.12.2026). Первые 30 карточек с данными есть и в скрытой вкладке, но прокрутка продолжение не грузит: Firefox не отрисовывает скрытую вкладку, и YouTube не замечает, что `ytd-continuation-item-renderer` стал виден. У элемента есть метод `triggerContinuation()` — его же YouTube вызывает при показе (`data.trigger = "CONTINUATION_TRIGGER_ON_ITEM_SHOWN"`). Вызов через `wrappedJSObject` в скрытой вкладке: 30 → 60 → 89, затем элемента нет. Запрос при этом делает сам YouTube, как при прокрутке. Другие методы элемента (для справки): `onVisible`, `shouldObserveContinuation`, `initializeIntersectionObserver`.
- **Перезагрузка `themeRefresh=1`.** В новом профиле (без cookies темы) YouTube через несколько секунд после загрузки перезагружает страницу с `&themeRefresh=1`, потом ещё раз без него. Content script при этом создаётся заново: сбор надо уметь начать снова (так и сделано в background).

### Данные карточки (основной способ)

У элемента `ytd-rich-item-renderer` есть JS-свойство `data` (данные Polymer):
`data.content.lockupViewModel` (у элемента ещё есть `rowIndex`, `colIndex`).

Из content script в Firefox до этого свойства добираться через `el.wrappedJSObject.data` (Xray vision): обычный `el.data` из изолированного мира не виден. Проверено в Firefox 162 12.12.2026: через `wrappedJSObject` видны `data` у `ytd-rich-item-renderer` и `yt-item-section-renderer`, вызываются методы `#movie_player` и `ytd-continuation-item-renderer`. Запасной путь, если перестанет работать, — скрипт с `"world": "MAIN"` (Firefox 128+), который передаёт данные в content script через `CustomEvent`.

| Что | Путь в `lockupViewModel` | Пример |
|---|---|---|
| id видео | `contentId` (при `contentType` = `LOCKUP_CONTENT_TYPE_VIDEO`) | `HLxSbc4Gbf0` |
| Название | `metadata.lockupMetadataViewModel.title.content` | полное, без обрезки «…» |
| Просмотры | `metadata.lockupMetadataViewModel.metadata.contentMetadataViewModel.metadataRows[0].metadataParts[]` — часть с `leadingIcon.name = "PLAY_ARROW_OUTLINED"`, текст в `text.content` | `1,7 тыс.` |
| Когда вышло | `…metadataRows[0].metadataParts` — последняя часть, `text.content` | `3 нед. назад` (относительно и на языке интерфейса) |
| Длительность | `contentImage.thumbnailViewModel.overlays[i].thumbnailBottomOverlayViewModel.badges[0].thumbnailBadgeViewModel.text` | `18:03` |
| Полоска просмотра | `contentImage.thumbnailViewModel.overlays[i].thumbnailBottomOverlayViewModel.progressBar.thumbnailOverlayProgressBarViewModel.startPercent` | `64`, `100`; если `progressBar` нет — видео не смотрели |
| Превью | `contentImage.thumbnailViewModel.image.sources[]` | `https://i.ytimg.com/vi/<id>/hq720.jpg?sqp=…`, размеры 360×202 и 720×404 |

- **Совместные видео** (проверено 12.12.2026 на `@CGBoost/videos`): в той же строке `metadataRows[0]` впереди ещё две части — канал (с иконкой `CHECK_CIRCLE_FILLED`) и «и Louis du Mont», всего 4 части: `CG Boost | и Louis du Mont | 8,3 тыс. | 1 дн. назад`. Поэтому не брать `metadataParts[0]` и `[1]` по номеру: просмотры — часть с `leadingIcon` `PLAY_ARROW_OUTLINED` (у неё и `accessibilityLabel` «8,3 тысячи просмотров»), дата — последняя часть. У обычных видео частей две.
- **Названия переводятся.** YouTube показывает автоматически переведённые названия под язык интерфейса: у Blender Guru при `Accept-Language: ru` «Учебник по основам моделирования в Blender (Donut, часть 2)», а часть видео — по-английски. Сохраняется то название, которое видно; поиск по английскому оригиналу его не найдёт.
- Оверлеи (`overlays[]`) перебирать все: брать тот, где есть `thumbnailBottomOverlayViewModel`, не полагаться на `[0]`.
- На этом канале из 89 видео полоска была у 11: значения 100, 64, 11, 10. Те же видео с полоской видны и на скриншоте Виктора из Firefox — данные аккаунта общие.
- У первой карточки в бейдже было поле `animatedText: "Текущее видео"`: это анимация «сейчас играет» в мини-плеере. Длительность брать из `text`, а `animatedText` игнорировать.
- Дата публикации есть только в относительном виде. Хранить исходный текст и приблизительную дату, вычисленную в момент импорта: «3 нед. назад» → дата импорта минус 21 день. Для сортировки «как на канале» хранить ещё порядковый номер в канале (импорт идёт с сортировкой «Новые»). Точную дату можно взять позже со страницы видео (см. ниже).
- Числа «1,7 тыс.» — тоже текст на языке интерфейса. Хранить как текст, не разбирать.

### Разметка (запасной способ, если `data` недоступно)

| Что | Селектор | Как читать |
|---|---|---|
| Корень карточки | `yt-lockup-view-model > div` | класс `content-id-<videoId>` |
| Ссылка на видео | `a.ytLockupViewModelContentImage` (превью) и `a.ytLockupMetadataViewModelTitle` (название) | `href` = `/watch?v=<id>…` |
| Картинка | `yt-thumbnail-view-model img.ytCoreImageHost` | `src` (у карточек вне экрана может быть пустым: ленивая загрузка) |
| Длительность | `yt-thumbnail-badge-view-model .ytBadgeShapeText` | текст |
| Полоска | `.ytThumbnailOverlayProgressBarHostWatchedProgressBarSegment` | `style.width` = `64%` |
| Название | `a.ytLockupMetadataViewModelTitle` | текст |
| Просмотры, дата | `.ytContentMetadataViewModelMetadataRow .ytContentMetadataViewModelMetadataText` | два элемента по порядку |

Полоска в разметке появляется **позже** самой карточки: первый поиск по DOM её не нашёл, а в `data` она уже была. Это ещё одна причина брать данные из `data`.

Разбор по разметке в коде (`fromLockupDom`) используется для плейлиста в фоновой вкладке. Классы ytCamelCase ищутся по подстроке (`[class*="MetadataText"]`, `[class*="BadgeShapeText"]`), название — из `h3[title]`, id — из `a[href*="/watch?v="]`. У частей строки метаданных есть `aria-label` с полным текстом («1,4 миллиона просмотров», «1 год назад»): просмотры — часть, где в `aria-label` есть «просмотр» / «view». В тексте плейлиста просмотры без слова («1,4 млн», «750»), полка дописывает «просмотров» сама.

### Превью — постоянные адреса по id

Ссылку из `sources` с `?sqp=…` не хранить: в ней подпись, срок жизни которой неизвестен. Адрес строить по id:

| Файл | Размер | Замечание |
|---|---|---|
| `https://i.ytimg.com/vi/<id>/mqdefault.jpg` | 320×180, 16:9 | есть у всех видео |
| `https://i.ytimg.com/vi/<id>/hqdefault.jpg` | 480×360 | 4:3 с чёрными полосами |
| `https://i.ytimg.com/vi/<id>/hq720.jpg` | 1280×720 | у большинства новых видео; без `sqp` открывается (проверено 12.12.2026 на 23 видео трёх каналов, все 1280 px) |
| `https://i.ytimg.com/vi/<id>/maxresdefault.jpg` | 1280×720 | есть не у всех |

Для сетки: `hq720.jpg`, а если не загрузилась (`onerror`) — `mqdefault.jpg`.

### Канал (имя, id) — проверено 12.12.2026

- В `ytInitialData` шапка — `header.pageHeaderRenderer`. Вкладки — `contents.twoColumnBrowseResultsRenderer.tabs[].tabRenderer`: Главная, Видео, Shorts, Трансляции, Курсы, Плейлисты, Записи (так на этом канале). Выбранная вкладка: `tabRenderer.selected`. Сетка — `tabRenderer.content.richGridRenderer.contents[]` (30 карточек и в конце `continuationItemRenderer`).
- Имя и id канала — в `ytInitialData.metadata.channelMetadataRenderer`: `title` «CG Boost», `externalId` `UCWWybvw9jnpOdJq_6wTHryA`, `vanityChannelUrl` `http://www.youtube.com/@cgboost` (с `http` и в нижнем регистре — приводить к виду `https://www.youtube.com/@…`). Проверено 12.12.2026 при полной загрузке страницы, без входа в аккаунт.
- `window.ytInitialData` верен только после полной загрузки страницы. Если на канал перешли внутри YouTube (без перезагрузки), там остаются данные **прошлой** страницы. Поэтому имя и id канала берутся из `data` элемента страницы: `ytd-browse[page-subtype="channels"]:not([hidden]).data.metadata.channelMetadataRenderer` — он свежий и после перехода внутри YouTube.
- YouTube не удаляет прошлые страницы из DOM, а скрывает их (`hidden`): карточки и элементы искать только в `ytd-page-manager > :not([hidden])`.

### Прямые запросы к API YouTube — не используем

Следующие видео можно было бы получать запросом `POST /youtubei/v1/browse` с токеном продолжения из `continuationItemRenderer`. Но полоска просмотра есть только у вошедшего пользователя, а для этого запрос нужно подписывать (`Authorization: SAPISIDHASH …`), вычисляя подпись из cookies. Это хрупко и требует лишнего доступа к cookies. Прокрутка страницы проще и надёжнее: данные загружает сам YouTube. В фоновой вкладке расширение лишь вызывает у элемента продолжения его же метод (`triggerContinuation`) или прокручивает к нему — запрос по-прежнему делает код YouTube.

## Вкладки канала Shorts и «Трансляции» — ПРОВЕРЕНО 13.12.2026 (Chrome с входом и Firefox 162 без входа, канал @dgryzlovart)

- **Shorts** (`/@канал/shorts`): `ytd-rich-item-renderer.data.content.shortsLockupViewModel`. id — `onTap.innertubeCommand.reelWatchEndpoint.videoId` (и хвост `entityId`: `shorts-shelf-item-<id>`), название — `overlayMetadata.primaryText.content`, просмотры — `overlayMetadata.secondRow.metadataParts[0].text.content` со словом («1,1 тыс. просмотров»). **Даты, длительности и полоски просмотра у карточки нет.** Превью — вертикальное `sardefault.jpg` (1080×1920); обычное `mqdefault.jpg` / `hq720.jpg` у Shorts есть — вертикальная картинка по центру и размытые края, в карточку 16:9 подходит как есть. Догрузка — тот же `ytd-continuation-item-renderer`: 490 Shorts собрались за ~30 с.
- **Трансляции** (`/@канал/streams`): обычные `lockupViewModel`, но в строках метаданных часто одна часть — «Трансляция закончилась 3 нед. назад» (подпись — «… 3 недели назад»), без просмотров; у некоторых — [просмотры, дата]. Длительность — в значке, как у видео. 63 трансляции — ~20 с.
- Страница одного Shorts — `/shorts/<id>`; данные одиночного видео берутся из `/watch?v=<id>` без cookies, как у обычного видео (страницу Shorts с плеером расширение не трогает).

## Язык страницы и даты — ПРОВЕРЕНО 13.12.2026 (Firefox 162 en-US, без входа, канал @blenderguru)

- Тексты карточек — на языке страницы YouTube (язык браузера, `Accept-Language`). Английская сетка канала пишет коротко: просмотры «798K» (значок `PLAY_ARROW_OUTLINED`, подпись «798 thousand views»), дата «1mo ago» — полностью только в подписи для экранного диктора (`accessibilityLabel`: «1 month ago»). Поэтому дата берётся из подписи, а если её нет — из текста; `util.relToDays` понимает и короткие единицы (mo, w, d, h, m, y).
- Языки дат: ru, uk, en, de, fr, es, pt, it, pl, nl, cs, tr, ja, zh, ko (список единиц — `UNITS` в `shared/util.js`). Незнакомый язык — даты нет (на карточке пусто, при порядке по дате — в конце).

## Плейлист — ПРОВЕРЕНО 12.12.2026 (Firefox 162, без входа)

- Карточки — `yt-lockup-view-model` (не `ytd-playlist-video-renderer`). Данные — у секции-родителя `yt-item-section-renderer` (новый компонент, не Polymer): `data.contents[].lockupViewModel`, у самих карточек данных нет (`rawProps` пустой). Строки метаданных — только [просмотры, дата], просмотры без слова («1,4 млн»); в загрузках канала (`list=UU…`) впереди ещё строка с именем канала.
- Название плейлиста — `ytd-browse[page-subtype="playlist"].data.metadata.playlistMetadataRenderer.title`.
- Сразу 100 видео; в конце `data.contents` — `continuationItemViewModel`, в разметке — `yt-continuation-item-view-model` (у него нет метода `triggerContinuation`). Дальше по 100 при прокрутке.
- **В фоновой вкладке** `data` у `yt-item-section-renderer` не появляется вовсе (карточки нарисованы, данных нет) — берём разметку карточек. Продолжение в скрытой вкладке грузится раз в ~6 с и потом замирает; с `tabs.warmup(tabId)` перед каждой прокруткой — по 100 видео за 1–3 с: плейлист из 584 видео собран за 33 с, вкладка оставалась скрытой (`visibilityState = hidden`).

## Списки плейлистов: «Плейлисты» библиотеки и вкладка «Плейлисты» канала — ПРОВЕРЕНО 14.12.2026

Проверка: Chrome со входом (`/feed/playlists`, `/@blenderguru/playlists`, поиск с фильтром «Плейлисты»), Firefox 162 без входа (`/@dgryzlovart/playlists`). Разбор — `playlistsOnPage` в `yt-extract.js`.

- **«Плейлисты» библиотеки** (`/feed/playlists`, «Вы» → «Плейлисты»): свои и сохранённые плейлисты аккаунта, в том числе «Понравившиеся» (`LL`) и «Смотреть позже» (`WL`). Без входа страница пустая (только «Войти»). Карточки — `ytd-rich-item-renderer.data.content.lockupViewModel` с `contentType = LOCKUP_CONTENT_TYPE_PLAYLIST`, сетка — `ytd-browse.data.contents.twoColumnBrowseResultsRenderer.tabs[0].tabRenderer.content.richGridRenderer`. Над ней чипы «Недавно добавленные ▾ · Плейлисты · Музыка · Ваши» (`chipBarViewModel`); отбор чипом меняет сетку — берётся то, что показано. У аккаунта с 9 плейлистами продолжения не было; длинный список догружается тем же `ytd-continuation-item-renderer` (окно кнопки догружает его до 25 с).
- **Вкладка «Плейлисты» канала** (`/@канал/playlists`): `ytd-item-section-renderer` → `gridRenderer`, карточки — `ytd-grid-renderer.data.items[].lockupViewModel`; типы `LOCKUP_CONTENT_TYPE_PLAYLIST` и `LOCKUP_CONTENT_TYPE_COURSE` (курс: значок «8 уроков», строка «Курс»).
- **Поля карточки плейлиста** (`lockupViewModel`):

| Что | Путь | Пример |
|---|---|---|
| id плейлиста | `contentId` | `PLjEao…`, `LL`, `WL`; бывают и короткие, 13 знаков (`PLF91PnMEz1qI`) |
| Название | `metadata.lockupMetadataViewModel.title.content` | «Maphra» |
| Число видео | `contentImage.collectionThumbnailViewModel.primaryThumbnail.thumbnailViewModel.overlays[].thumbnailOverlayBadgeViewModel.thumbnailBadges[].thumbnailBadgeViewModel.text` | «1 084 видео», «8 уроков» (число — первые цифры) |
| Превью | `…primaryThumbnail.thumbnailViewModel.image.sources[0].url` | `https://i.ytimg.com/vi/<id видео>/hqdefault.jpg?…` — в окне кнопки по id видео строится `mqdefault.jpg` |
| Владелец | `metadataRows[0].metadataParts[]` — часть со ссылкой на канал (`text.commandRuns[0].onTap.innertubeCommand.browseEndpoint`, `browseId` = `UC…`, `canonicalBaseUrl` = `/@…`) **перед** последней частью строки | у чужих (поиск): «Blender Guru \| Плейлист» — ссылка на канал у обеих частей; у своих в библиотеке — «Ограниченный доступ \| Плейлист» без ссылок; на вкладке канала — одно слово «Плейлист» со ссылкой на этот канал (не владелец) |

- Сохранённые чужие плейлисты в библиотеке не проверены (у проверочного аккаунта их нет); ожидается та же строка, что в поиске: «Канал | Плейлист».
- **Разметка (запасной путь)**: `yt-lockup-view-model` — ссылка `a[href*="/playlist?list="]`, название `h3[title]`, число — `[class*="BadgeShapeText"]`, владелец — `a[href^="/@"]`, превью — `img`. На библиотеке со входом разметка дала те же 9 плейлистов, что и данные.
- Страница плейлиста `LL` / `WL` открывается только со входом; фоновая вкладка расширения открывается в обычном профиле Firefox, вход там есть.

## Страница просмотра `/watch` — проверено 12.12.2026 (Firefox 162, без входа, автозапуск выключен)

- id: `new URL(location.href).searchParams.get('v')`; ещё есть атрибут `ytd-watch-flexy[video-id]`.
- Название и канал: `ytd-watch-metadata h1`, ссылка канала — `ytd-watch-metadata ytd-channel-name a`; у плеера `#movie_player` (через `wrappedJSObject`) — `getVideoData()` → `video_id`, `title`, `author`.
- Длительность, просмотры, канал, точная дата: `#movie_player.getPlayerResponse()` → `videoDetails` (`videoId`, `lengthSeconds`, `viewCount`, `channelId`) и `microformat.playerMicroformatRenderer` (`publishDate`, `ownerProfileUrl` с `@handle`). Работает и после перехода внутри YouTube; при полной загрузке то же есть в `window.ytInitialPlayerResponse` и в `ytd-watch-flexy.playerData`.
- `video.duration` и `.ytp-time-duration` могут показывать рекламу (6 с, 60 с) — длительность видео брать только из ответа плеера.
- Позиция просмотра: `video.html5-main-video` → `currentTime` / `duration`; события `timeupdate` (сохранять не чаще раза в 12 с), `pause`, `ended`, `pagehide`. Процент = `currentTime / duration × 100`; после `ended` — 100. Пока на `#movie_player` есть класс `ad-showing`, позицию не записывать (реклама играет в том же `<video>`).

### Видео внутри плейлиста (`watch?v=…&list=…`) — проверено 12.12.2026

- Плейлист — `ytd-watch-flexy.data.contents.twoColumnWatchNextResults.playlist.playlist` (данные страницы, свежие и после перехода внутри YouTube; сверять `ytd-watch-flexy.data.currentVideoEndpoint.watchEndpoint.videoId`). То же — у панели справа `ytd-playlist-panel-renderer#playlist.data` и в `ytInitialData` при полной загрузке.
- Поля: `title` (строка), `playlistId`, `totalVideos` (число), `ownerName.simpleText`, `isInfinite` (true у «Микса» `RD…` — его не предлагаем), `contents[]` — видео плейлиста.

### Канал у карточек плейлиста — проверено 12.12.2026

В строках метаданных плейлиста канала нет. Он есть у аватара карточки: `lockupMetadataViewModel.image.decoratedAvatarViewModel.a11yLabel` = «Перейти на канал "Danil Gryzlov"» (имя — в кавычках), @handle — `…decoratedAvatarViewModel.rendererContext.commandContext.onTap.innertubeCommand.browseEndpoint.canonicalBaseUrl`. В разметке — `aria-label` у `[class*="AvatarShape"]` с тем же текстом.

Проверено 13.12.2026 (Chrome, плейлист «Мини-курс по созданию анимационного персонажа», `PLy1fGX_BWzcmmXct2z-H_0Jo3UEK-tq_l`): ссылок `a[href^="/@"]` или `/channel/` в разметке карточек плейлиста нет — в фоновой вкладке (только разметка) у видео плейлиста известно лишь имя канала. Поэтому видео с источником канала сверяются по id канала, иначе по @handle, иначе по имени (`store.ofChannel`). Все 7 уроков курса есть и на вкладке «Видео» канала (89 видео), но на местах 34–40 — за первыми 30 карточками: если продолжение канала не догрузилось, уроков в источнике канала не было бы.

### Страница видео, загруженная без cookies (`fetch` из background)

- Без входа YouTube может ответить «Войдите в аккаунт, чтобы подтвердить, что вы не бот»: в `ytInitialPlayerResponse` есть только `playabilityStatus.status = "LOGIN_REQUIRED"`, `videoDetails` нет. Микроразметки `itemprop` в странице тоже нет.
- `ytInitialData` при этом есть: `contents.twoColumnWatchNextResults.results.results.contents[]` →
  - `videoPrimaryInfoRenderer`: `title.runs`, `viewCount.videoViewCountRenderer.shortViewCount` («10 тыс. просмотров»), `dateText` («6 сент. 2026 г.» — точная дата), `relativeDateText` («3 мес. назад»);
  - `videoSecondaryInfoRenderer.owner.videoOwnerRenderer`: `title.runs[0].text` — канал, `title.runs[0].navigationEndpoint.browseEndpoint` — `browseId` (UC…) и `canonicalBaseUrl` (`/@handle`).
  - `currentVideoEndpoint.watchEndpoint.videoId` — сверка id.
- Длительности нет (найденные `lengthText` — у похожих видео справа): она допишется, когда видео встретится на странице канала или плейлиста.

## Переходы внутри YouTube

YouTube — одностраничное приложение: страницы меняются без перезагрузки, content script загружается один раз. Content script слушает `yt-navigate-finish` на `document` (есть ли ещё это событие, отдельно не проверялось) и, кроме того, `MutationObserver` на всей странице — полоски обновляются и без события. Окно кнопки спрашивает content script, что за страница, в момент открытия.

## Видео по ссылке без открытой страницы YouTube

oEmbed: `https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v=<id>&format=json` → `title`, `author_name`, `author_url`, `thumbnail_url`. Длительности и полоски там нет. Из background работает с `host_permissions` на youtube.com (проверено 12.12.2026). Сейчас это запасной путь: сначала страница `/watch` без cookies (см. выше).

## Правый щелчок по превью

В Firefox у `menus.onClicked` есть `info.targetElementId`. В content script `browser.menus.getTargetElement(targetElementId)` возвращает элемент под щелчком. Отсюда `closest('ytd-rich-item-renderer, yt-lockup-view-model, ytd-video-renderer, ytd-compact-video-renderer')`, затем его `data`: так видео сохраняется сразу с длительностью и полоской. Если карточки нет (просто ссылка), id берётся из `info.linkUrl`, остальное — через oEmbed.

Карточки на других страницах (главная, рекомендации справа от плеера, поиск, плейлисты) могут быть и в старых форматах (`ytd-video-renderer`, `ytd-compact-video-renderer`, `ytd-playlist-video-renderer`). **Проверить каждую страницу** и описать здесь.
