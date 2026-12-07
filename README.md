# Парковочная инфраструктура кампусов

## Идея продукта
«Парковочная инфраструктура кампусов» — информационный модуль для сайта университета, который в одном месте показывает расположение кампусов и ближайших городских парковочных зон, а также их вместимость, тарифы и доступность.

## Проблема
Сведения о расположении кампусов, ближайших парковках, тарифах и количестве мест обычно разрознены: пользователю приходится искать данные в разных внешних картографических и городских сервисах. На стороне университета отсутствует единое специализированное представление парковочной инфраструктуры рядом с кампусами.

## Целевые пользователи
- **Абитуриенты и студенты** — заранее оценивают расположение парковочных мест рядом с учебными корпусами и общежитиями и планируют поездки.
- **Преподаватели и сотрудники** — регулярно приезжают на автомобиле и подбирают подходящую парковку по расположению и тарифу.
- **Посетители университета** — впервые приезжают на конкретную площадку и быстро находят ближайшие парковки.
- **Администрация** — использует модуль как витрину и основу для анализа обеспеченности кампусов парковочной инфраструктурой.

## Основные функции (на уровне концепции)
- единое представление объектов университета (кампусов, колледжей, лицея, общежитий, спортцентра и ВУЦ);
- информация о ближайших парковочных зонах (контуры и зоны заливки на карте, адрес, вместимость, места для людей с инвалидностью);
- подробная тарифная сетка по дням недели, времени суток и видам транспорта (легковые автомобили, мотоциклы, грузовые автомобили);
- сценарий выбора кампуса или парковки и просмотра связанной информации, включая выбор из нескольких близко расположенных парковок;
- фильтрация объектов университета по типам, факультетам и характеристикам;
- построение пешеходного маршрута от выбранной парковки до входа в кампус через Valhalla, с отображением длины и времени ходьбы;
- построение автомобильного маршрута до парковки через внешние навигационные сервисы (Яндекс Карты, 2ГИС, Google Maps).

## Текущее состояние

- Фронтенд: интерактивная карта кампусов и парковочных зон на MapLibre GL JS (в папке `app/`), с фильтрами объектов университета (`app/filters.js`) и карточками зданий и парковок (`app/map.js`). Оформление и типографика приведены к брендбуку (основной цвет парковок — Pantone 647 C `#236192`, пунктирный маршрут — Pantone 7625 C `#cf3643`). При достаточном приближении карточка парковки открывается по наведению с небольшой задержкой или по клику/касанию; если рядом несколько парковок, показывается цветовой список выбора.
- В карточке парковки возле адреса доступен выбор навигационного сервиса (Яндекс Карты, 2ГИС, Google Maps): в сервис передаются координаты парковки и режим автомобиля; маршрут строится от текущего местоположения пользователя или без пункта отправления. Кнопка адаптирована для мобильной карточки и десктопа.
- Объекты университета загружаются через `GET /api/v1/points`: `app/points.js` теперь содержит только загрузчик и проверку ответа, без копии списка (в реестре 20 реальных объектов университета: кампусы, колледжи, лицей, спортцентр, ВУЦ, общежития). Парковочные зоны один раз загружаются через `GET /api/v1/parking-zones/by-object` и показываются только для выбранного объекта. При ошибке каждого источника есть отдельная кнопка повторной загрузки.
- Backend: FastAPI (`backend/main.py`, `backend/routes.py`) раздаёт фронтенд и API:
  - `GET /api/v1/points` — отдаёт `backend/data/points.json`;
  - `GET /api/v1/parking` — отдаёт `backend/data/parking_api.json`;
  - `GET /api/v1/paid-parking` — отдаёт `backend/data/paid_parking_api.json`;
  - `GET /api/v1/parking-zones` — отдаёт сырой GeoJSON из `backend/data/parking_zones_api.json`;
  - `GET /api/v1/parking-zones/geojson` — читает `backend/data/parking_zones_api.json`, вычисляет центр геометрии каждой парковочной зоны и возвращает нормализованный GeoJSON `FeatureCollection` для фронтенда.
  - `GET /api/v1/parking-zones/by-object` — возвращает радиус поиска и парковки, сгруппированные по ID объекта;
  - `GET /api/v1/points/{id}/walking-metrics` — пешие расстояния в метрах и время в секундах для парковок выбранного объекта, без геометрии маршрутов.
  - `GET /api/v1/points/{id}/walking-route?parking_id={parking_id}` — принимает параметр `parking_id` (например, `"77"`) и читает SQLite; возвращает пешеходный путь до входа, длину в метрах и время в секундах.
- При обслуживании запросов backend не обращается к внешнему API портала открытых данных Москвы и читает локальные JSON-файлы из `backend/data/`.
- Мониторинг реальной занятости парковочных мест в реальном времени не реализован: в карточках отображаются паспортная вместимость и условия тарифов.
- Valhalla вызывается только скриптом `backend/run_routes.py`. При выборе парковки API читает готовый пешеходный путь из `backend/data/walking_routes.sqlite3`. Используются профиль `pedestrian` и скорость 4.8 км/ч; длина и время берутся из ответа Valhalla. При ошибке в карточке доступна повторная попытка. Закрытие карточки или смена парковки отменяет ожидание старого маршрута.
- При выборе объекта фронтенд загружает из SQLite компактный словарь пеших расстояний и времени и сохраняет его в памяти до перезагрузки страницы. Ползунок и сортировка используют пешее расстояние до входа; при равной цене сортировка также учитывает это расстояние. В списке показаны метры и минуты. Геометрия пути запрашивается отдельно только при выборе парковки. Во время загрузки метрик список ожидает ответ, при ошибке доступна повторная попытка. Для парковки без маршрута расстояние не подменяется прямой: при заданном ограничении расстояния она исключается, без ограничения остаётся в выдаче с соответствующей пометкой.
- Для проверки фронтенда без сети есть автономные DOM-тесты на Node.js (`app/tests/node-dom-tests.mjs`).

## Структура для запуска

```text
campus_parking/
  app/                         # исходный фронтенд (MapLibre GL JS, фильтры, карточки)
    tests/                     # DOM-тесты на Node.js (без сети)
  backend/
    main.py
    routes.py
    walking.py                 # расчёт в Valhalla и чтение маршрута из SQLite
    run_routes.py              # резервная копия и предрасчёт всех привязок
    run_extractors.py
    get_box.py
    requirements.txt
    extractors/
      .env.example
      fetch_parking_zones.py   # парковочные зоны (датасет 623)
      fetch_parking.py         # парковки (датасет 622)
      fetch_paid_parking.py    # платные парковки (датасет 1681)
    data/
      points.json
      parking_zones_api.json   # создаётся экстрактором, не хранится в Git
  docs/                        # проектная документация
  compose.valhalla.yaml        # запуск отдельной Valhalla этого проекта
  valhalla-data/               # данные Geofabrik, смонтированные в /custom_files
    moscow.osm.pbf
    valhalla.json
    valhalla_tiles.tar
    valhalla_tiles/
    elevation_data/
    ...                        # остальные файлы готовой сборки
```

Папка `valhalla-data/` принадлежит только этому проекту: общие папки и тома не используются. При резервном копировании сохраняй её целиком, включая высоты и служебные файлы. Само имя `moscow.osm.pbf` не определяет поставщика: здесь используется московская вырезка Geofabrik.

`points.json` — JSON-массив объектов университета; `coords` содержит `[долгота, широта]`. Это единственный источник данных для маркеров и фильтров. Изменяй его на backend и обновляй страницу; копировать данные в JavaScript больше не нужно. Сохраняй поля, используемые фильтрами и карточками. `entranceCoords` задаёт вход в том же формате; текущие входы приблизительные и помечены `entranceApproximate: true`. При отсутствии входа используется `coords`.

```json
[
  {
    "id": 1,
    "kind": "Кампус",
    "address": "Москва, пр-кт Ленинградский, д. 49/2",
    "faculties": ["Международных экономических отношений", "Социальных наук и массовых коммуникаций"],
    "coords": [37.52893, 55.8007318],
    "entranceCoords": [37.52908, 55.800682],
    "entranceApproximate": true
  }
]
```

`parking_zones_api.json` — GeoJSON `FeatureCollection` с парковочными зонами из датасета `623` портала открытых данных Москвы. Для работы `/api/v1/parking-zones/geojson` требуются `geometry` (`LineString` или `MultiLineString`) и объект `properties.attributes` (`ID`, `ParkingZoneNumber`, `Address`, `CarCapacity`, `CarCapacityDisabled`, `Tariffs`). Пример одной упрощённой записи (не замена полного файла):

```json
{
  "type": "FeatureCollection",
  "features": [
    {
      "type": "Feature",
      "geometry": {
        "type": "MultiLineString",
        "coordinates": [[[37.524453, 55.803089], [37.524635, 55.803292]]]
      },
      "properties": {
        "attributes": {
          "ID": 46416,
          "ParkingName": "Парковка №4214 (48)",
          "ParkingZoneNumber": "4214",
          "Address": "Ленинградский проспект, дом 66",
          "CarCapacity": 6,
          "CarCapacityDisabled": 0,
          "Tariffs": [
            {
              "is_deleted": 0,
              "TariffType": "фиксированный тариф",
              "TariffPeriod": "будни",
              "TimeRange": "00:00-08:00",
              "HourPrice": 60,
              "VehicleTypeForThisTariff": "Легковой автомобиль"
            }
          ],
          "global_id": 2755408336
        }
      }
    }
  ]
}
```

Выгрузить данные с портала Москвы можно командой `python backend/run_extractors.py` из корня проекта. Скрипт использует `API_KEY` из `backend/extractors/.env` и сохраняет парковочные зоны (датасет `623`) в `backend/data/parking_zones_api.json`. В папке `backend/extractors/` также подготовлены экстракторы для парковок (датасет `622` → `backend/data/parking_api.json`) и платных парковок (датасет `1681` → `backend/data/paid_parking_api.json`) — при необходимости их можно добавить в кортеж `EXTRACTORS` внутри `backend/run_extractors.py`. Для парковочных зон запрашивается `bbox` вокруг каждого объекта, затем отбрасываются геометрии, не пересекающие круг. Радиус задаётся в `SEARCH_RADIUS_METERS` файла `backend/extractors/fetch_parking_zones.py` (сейчас 500 м). Страницы `$top`/`$skip` позволяют получить все записи, после чего сохраняются уникальные парковки и их привязки к объектам. Выгрузка содержит `searchRadiusMeters`, `objectIds` и `properties.objectIds` каждой парковки; API передаёт фактический радиус фронтенду. После изменения радиуса нужно повторить выгрузку.

Файл `parking_zones_api.json` указан в `.gitignore` и не хранится в Git. Без него ручки `/api/v1/parking-zones` и `/api/v1/parking-zones/geojson` вернут ошибку HTTP 503 (сама карта откроется и покажет маркеры кампусов, но без парковочных зон).

## Требования

- Python и `venv` для backend (подходит Python 3.12+).
- Ключ API портала открытых данных Москвы (`apidata.mos.ru`) для выгрузки `parking_zones_api.json`, если локальный файл ещё не подготовлен.
- Docker Desktop с запущенным Docker Engine и командой `docker compose` (понадобится для развёртывания Valhalla и расчёта расстояний от парковки до входа в кампус).
- Node.js (опционально, только для запуска автономных тестов фронтенда). Сборка фронтенда не требуется.
- Локальные JSON-файлы в `backend/data/`. Карту для Valhalla скачиваем и готовим по инструкции ниже.

Backend запускается на компьютере, Valhalla — в Linux-контейнере Docker.

## Скачать карту Москвы и построить граф с нуля

Этот раздел нужен после клонирования проекта для развёртывания Valhalla: `valhalla-data/` не хранится в Git. Valhalla используется скриптом предрасчёта путей от парковок до входов в объекты.
Если готовый граф Geofabrik уже находится в этой папке, пропусти скачивание и сборку.
Команды ниже предназначены для macOS/Linux (на Windows используй WSL2).

**Все команды выполняются из корня `campus_parking`, где лежит `compose.valhalla.yaml`. Открой Docker Desktop перед началом.**

### 1. Скачать данные Geofabrik

Используем актуальную выгрузку Центрального федерального округа, затем вырезаем Москву. Это исходные данные OpenStreetMap в формате PBF.

Страница источника: <https://download.geofabrik.de/russia/central-fed-district.html>.

```bash
mkdir -p valhalla-data/downloads
curl --fail --location --retry 3 \
  https://download.geofabrik.de/russia/central-fed-district-latest.osm.pbf \
  --output valhalla-data/downloads/central-fed-district.osm.pbf
```

Продолжай только после успешного завершения скачивания. Нужен именно `.osm.pbf`. Файл всего округа нужен временно; в Valhalla попадёт только московская вырезка.

### 2. Вырезать Москву

Osmium установится во временный контейнер Ubuntu; устанавливать его на устройство не нужно. Используем административную границу Москвы `r102269`, включая Новую Москву. Стратегия `complete_ways` сохраняет дороги целиком: часть их геометрии может выходить за границу города.

```bash
docker run --rm \
  --mount "type=bind,source=$PWD/valhalla-data,target=/data" \
  ubuntu:24.04 bash -euc '
    apt-get update
    apt-get install -y --no-install-recommends osmium-tool

    osmium getid \
      /data/downloads/central-fed-district.osm.pbf r102269 \
      --add-referenced --remove-tags \
      --output=/data/downloads/moscow-boundary.osm --overwrite

    osmium extract \
      /data/downloads/central-fed-district.osm.pbf \
      --polygon=/data/downloads/moscow-boundary.osm \
      --strategy=complete_ways --set-bounds \
      --output-header=osmosis_replication_timestamp! \
      --output=/data/moscow.osm.pbf

    osmium check-refs /data/moscow.osm.pbf
    osmium fileinfo /data/moscow.osm.pbf
  '
```

Ожидаемый результат проверки: `Nodes in ways missing: 0`. При ошибке не переходи к запуску Valhalla. Если `moscow.osm.pbf` уже существует, команда намеренно не перезапишет его: этот раздел рассчитан на чистую папку, не на обновление работающего графа.

Документация обрезки: <https://docs.osmcode.org/osmium/latest/osmium-extract.html>.

### 3. Собрать граф и запустить Valhalla

В корне репозитория находится файл `compose.valhalla.yaml`. Он запускает собственный контейнер проекта и монтирует только локальную папку `./valhalla-data`:

```yaml
name: campus-parking

services:
  valhalla:
    image: ghcr.io/valhalla/valhalla-scripted:3.9.1
    ports:
      - "127.0.0.1:8002:8002"
    volumes:
      - type: bind
        source: ./valhalla-data
        target: /custom_files
        bind:
          create_host_path: false
    environment:
      build_elevation: "True"
```

Перед запуском папка `valhalla-data` с `moscow.osm.pbf` должна быть создана предыдущими командами. Запусти:

```bash
docker compose -f compose.valhalla.yaml up -d
docker compose -f compose.valhalla.yaml logs -f valhalla
```

На первом запуске готового графа нет: контейнер строит его из `moscow.osm.pbf`, подготавливает вспомогательные данные и загружает высоты. Нужны интернет, свободное место и время; пока идёт сборка, API может быть недоступен. Не прерывай контейнер до завершения. Признаки завершения — запуск `valhalla service` и успешная загрузка тайлов. Количество тайлов зависит от версии данных.

Выйди из просмотра логов через `Ctrl+C` (контейнер продолжит работать) и проверь:

```bash
curl --fail http://127.0.0.1:8002/status
```

После успешной сборки в `valhalla-data` появятся `valhalla.json`, `valhalla_tiles.tar`, папка тайлов и вспомогательные файлы. Не удаляй их: следующие запуски используют готовый граф. При желании временный файл округа можно удалить:

```bash
rm -f ./valhalla-data/downloads/central-fed-district.osm.pbf
```


### 4. Запустить сайт

В другом терминале из корня проекта выполни команды раздела «Первый запуск backend». Файлы `backend/data/points.json` и `backend/data/parking_zones_api.json` нужны отдельно: Geofabrik их не заменяет.

## Первый запуск backend

Команды для macOS/Linux, из корня `campus_parking`:

```bash
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r backend/requirements.txt
```

Если файл `backend/data/parking_zones_api.json` ещё не выгружен, настрой ключ и запусти экстрактор:

```bash
cp backend/extractors/.env.example backend/extractors/.env
# укажи свой API_KEY в backend/extractors/.env
python backend/run_extractors.py
```

Запуск сервера (бэкенд по умолчанию использует `http://127.0.0.1:8002`; ранее заданная переменная `VALHALLA_URL` переопределяет этот адрес):

```bash
python -m uvicorn main:app --app-dir backend --reload --host 127.0.0.1 --port 8000
```

Корень backend-данных по умолчанию — `backend/data/`. Для изолированного запуска его можно переопределить переменной `CAMPUS_PARKING_DATA_DIR`.

Для учебного drill без API-ключа и работающей Valhalla создай комплект фикстур и SQLite в отдельном временном каталоге:

```bash
python scripts/drill_setup.py
```

Скрипт выводит `DRILL_DATA_DIR` и конечную координату маршрута; установи этот каталог в `CAMPUS_PARKING_DATA_DIR` перед запуском сервера. После изменения `points.json` пересобери fixture-БД из того же каталога командой `python scripts/drill_setup.py --rebuild --data-dir <DRILL_DATA_DIR>`. При сборке подменяется только вызов Valhalla функцией, совпадающей с фикстурой теста `backend/tests/test_route_database.py`.

Если `.venv` уже создана и зависимости установлены (или используется окружение внутри `backend/.venv`), выполняй только активацию окружения и последнюю команду. Параметр `--app-dir backend` нужен для существующего импорта `from routes import router`.

Открой:

- сайт: <http://127.0.0.1:8000/>;
- данные кампусов: <http://127.0.0.1:8000/api/v1/points>;
- парковочные зоны для карты: <http://127.0.0.1:8000/api/v1/parking-zones/by-object>;
- документацию backend: <http://127.0.0.1:8000/docs>.

Не открывай `index.html` через `file://`: фронтенд загружает данные парковок по относительному адресу API. FastAPI уже раздаёт весь `app/`, отдельный сервер фронтенда не нужен.

На Windows PowerShell создание и активация окружения:

```powershell
py -3 -m venv .venv
.\.venv\Scripts\Activate.ps1
```

Затем используй те же команды `python -m pip ...`, `python backend/run_extractors.py` и `python -m uvicorn ...`.

Для запуска автономных тестов фронтенда из корня проекта:

```bash
source .venv/bin/activate

# API данных, геометрия парковок и тарифы
node --test app/tests/data-api-tests.mjs app/tests/parking-geometry-tests.mjs app/tests/parking-tariffs-tests.mjs

# Бэкенд, включая обработку маршрутов Valhalla
python -m unittest discover -s backend/tests -v

# Дополнительные pytest-проверки журналирования и метрик
python -m pip install -r backend/requirements-test.txt
python -m pytest backend/tests/test_observability.py -v

# Интерфейс: компьютер
node app/tests/node-dom-tests.mjs
node app/tests/node-dom-tests.mjs --reduced-motion
node app/tests/node-dom-tests.mjs --retry --slow-points
node app/tests/node-dom-tests.mjs --slow-parking
node app/tests/node-dom-tests.mjs --cancel-before-parking
node app/tests/node-dom-tests.mjs --invalid-radius
node app/tests/node-dom-tests.mjs --backend-api

# Те же сценарии на телефоне
node app/tests/node-dom-tests.mjs --mobile
node app/tests/node-dom-tests.mjs --mobile --reduced-motion
node app/tests/node-dom-tests.mjs --mobile --retry --slow-points
node app/tests/node-dom-tests.mjs --mobile --slow-parking
node app/tests/node-dom-tests.mjs --mobile --cancel-before-parking
node app/tests/node-dom-tests.mjs --mobile --invalid-radius
node app/tests/node-dom-tests.mjs --mobile --backend-api
```

## Предрасчёт маршрутов в SQLite

После подготовки графа Valhalla и выгрузки парковок, из корня проекта:

```bash
source .venv/bin/activate
docker compose -f compose.valhalla.yaml up -d
curl --fail http://127.0.0.1:8002/status
python backend/run_routes.py
```

Скрипт последовательно рассчитывает путь **от центра каждой привязанной парковки к входу объекта**. Одна парковка, связанная с несколькими объектами, имеет отдельный маршрут к каждому. Центры вычисляются только на бэкенде функцией `parking_center`: API передаёт их в `properties.center`, а скрипт использует те же координаты. Фронтенд читает готовый центр без повторного расчёта. Исходная геометрия парковок не меняется.

Перед расчётом существующая БД копируется средствами SQLite в `backend/data/route_backups/walking_routes_<дата UTC>.sqlite3`. При первом запуске резервировать нечего. Новая база собирается во временном файле и заменяет `backend/data/walking_routes.sqlite3` только после завершения всех расчётов. Старый снимок доступен сайту во время сборки, если исходные JSON ещё соответствуют ему.

В БД сохраняются ID пары, исходные координаты, геометрия маршрута, расстояние в метрах и время в секундах. Ответ Valhalla «маршрут не найден» сохраняется отдельно; сайт возвращает для него 404. Сетевая ошибка, таймаут, некорректный ответ или Ctrl+C прерывают сборку, сохраняя рабочую БД. Повторный запуск заново рассчитывает все пары. Одновременный запуск двух сборок запрещён.

После изменения `points.json`, выгрузки парковок или графа Valhalla повтори `python backend/run_routes.py`. Если изменился состав объектов, сначала повтори `python backend/run_extractors.py`. Изменение исходных JSON обнаруживается API автоматически; обновление графа требует ручного запуска расчёта. Во время сборки не обновляй граф. Фильтры стоимости не влияют на подготовку: считаются все привязки.

После успешного расчёта Valhalla можно остановить:

```bash
docker compose -f compose.valhalla.yaml stop valhalla
```

БД и бэкапы не хранятся в Git. Для восстановления останови бэкенд и замени `walking_routes.sqlite3` выбранной резервной копией; исходные JSON должны соответствовать этой копии. Если процесс был принудительно завершён через kill или выключение компьютера, после проверки, что расчёт больше не работает, удали оставшуюся пустую папку `backend/data/walking_routes.lock` командой `rmdir` и повтори запуск.

## Запуск Valhalla

Открой второй терминал в корне проекта (при наличии `compose.valhalla.yaml`). Docker Desktop должен быть запущен:

```bash
docker compose -f compose.valhalla.yaml up -d
docker compose -f compose.valhalla.yaml logs -f valhalla
```

В логах дождись запуска сервиса; `Ctrl+C` завершит просмотр логов, контейнер продолжит работать.

Проверка:

```bash
docker compose -f compose.valhalla.yaml ps
curl --fail http://127.0.0.1:8002/status
```

Valhalla слушает только `127.0.0.1:8002`. В Compose закреплён образ `ghcr.io/valhalla/valhalla-scripted:3.9.1`, папка `./valhalla-data` подключается как `/custom_files`, включено `build_elevation: "True"`.

Готовый граф повторно используется при обычном запуске. Если готовых тайлов нет, контейнер может начать построение из PBF — это займёт время. Загрузка образа и недостающих данных, включая высоты, может потребовать интернет.

После заполнения SQLite сайт, включая пешеходные маршруты, работает без запущенной Valhalla. Если БД отсутствует или устарела после изменения исходных JSON, API возвращает 503: необходимо запустить `python backend/run_routes.py`. Сайт не обращается к Valhalla даже при отсутствии записи. Фоновая карта, библиотека MapLibre и её CSS загружаются фронтендом из внешних источников; локальный контейнер Valhalla их не заменяет.

## Повторный запуск и остановка

Из корня проекта:

```bash
docker compose -f compose.valhalla.yaml up -d   # только если нужно пересчитать базу маршрутов
source .venv/bin/activate
python -m uvicorn main:app --app-dir backend --reload --host 127.0.0.1 --port 8000
```

Для остановки backend нажми `Ctrl+C` в его терминале. Затем (если запускалась Valhalla):

```bash
docker compose -f compose.valhalla.yaml down
```

Эта команда останавливает контейнер, но не удаляет папку `valhalla-data`.
