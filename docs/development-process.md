# API Campus Parking

## 1. Обзор

API проекта Campus Parking предназначено для получения данных о кампусах и парковках. На первом этапе планируется REST API, который будет использоваться frontend для отображения карты и карточек.

## 2. Базовый URL

```text
/api
```

## 3. Эндпоинты

### GET /api/campuses

Возвращает список кампусов.

**Пример ответа:**

```json
[
  {
    "id": "campus-main",
    "name": "Главный кампус",
    "address": "Улица Университетская, 1",
    "latitude": 55.123456,
    "longitude": 82.654321
  }
]
```

### GET /api/campuses/{id}

Возвращает данные о кампусе по идентификатору.

### GET /api/parkings

Возвращает список всех парковок.

**Пример ответа:**

```json
[
  {
    "id": "parking-001",
    "name": "Парковка у главного корпуса",
    "address": "Улица Университетская, 10",
    "latitude": 55.124500,
    "longitude": 82.655000,
    "campusId": "campus-main",
    "type": "public",
    "isPaid": false,
    "hasDisabledSpaces": true
  }
]
```

### GET /api/parkings?campusId={id}

Возвращает список парковок рядом с конкретным кампусом.

### GET /api/parkings?radius={meters}

Возвращает парковки, находящиеся в заданном радиусе от кампуса или точки.

### GET /api/parkings/{id}

Возвращает описание конкретной парковки.

## 4. Возможные параметры фильтрации

- `campusId`
- `type`
- `isPaid`
- `hasDisabledSpaces`
- `radius`
- `limit`
- `sort=distance`

## 5. Пример выборки по кампусу

```http
GET /api/parkings?campusId=campus-main&sort=distance
```

## 6. Пример ответа с расстоянием

```json
[
  {
    "id": "parking-001",
    "name": "Парковка у главного корпуса",
    "distanceMeters": 180,
    "campusId": "campus-main",
    "type": "public",
    "isPaid": false
  },
  {
    "id": "parking-002",
    "name": "Парковка Северная",
    "distanceMeters": 420,
    "campusId": "campus-main",
    "type": "staff",
    "isPaid": false
  }
]
```

## 7. Ошибки API

### 404 Not Found

```json
{
  "error": "Campus not found"
}
```

### 400 Bad Request

```json
{
  "error": "Invalid campusId format"
}
```

### 500 Internal Server Error

```json
{
  "error": "Unexpected server error"
}
```

## 8. Рекомендуемые стандарты

- использовать JSON;
- все даты отдавать в ISO 8601;
- использовать camelCase в JS-стиле и соответствующий контракт для backend;
- документировать изменения API в релизах.

## 9. Будущие расширения

- административный API для редактирования записей;
- обновление данных администратором;
- API статистики по загруженности;
- интеграция с маршрутным сервисом.
