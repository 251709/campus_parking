// Геометрические вычисления парковок: построение замкнутых контуров заливки,
// генерация зоны поиска вокруг объекта, расчёт геодезических расстояний и валидация координат центра.

// Кэш замкнутых колец для геометрий парковок.
// Используется совместно при отрисовке и проверке попадания курсора (hit-test),
// исключая повторный расчёт контуров при каждом событии движения мыши.
const ringCache = new WeakMap();

// Проверяет совпадение координат двух точек с учётом допустимой погрешности (1e-7 градуса).
const samePoint = (a, b) => Math.abs(a[0] - b[0]) < 1e-7 && Math.abs(a[1] - b[1]) < 1e-7;

// Вычисляет векторное косое произведение векторов (b - a) и (c - a).
// Положительный знак соответствует повороту против часовой стрелки, отрицательный — по часовой стрелке.
const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);

// Проверяет геометрическую корректность замкнутого полигонального контура.
// Требует наличия не менее 4 точек, совпадения начала и конца, ненулевой площади и отсутствия самопересечений.
// path — массив координат точек контура [[lon, lat], ...].
// Возвращает true, если контур формирует валидный простой полигон.
function validRing(path) {
  if (path.length < 4 || !samePoint(path[0], path.at(-1))) return false;

  // Считаем удвоенную ориентированную площадь относительно первой точки для минимизации погрешности округления.
  let area = 0;
  for (let i = 1; i < path.length - 1; i++) area += cross(path[0], path[i], path[i + 1]);
  if (Math.abs(area) < 1e-14) return false;

  // Проверка отсутствия самопересечений рёбер: контур должен ограничивать цельную однозначную область.
  for (let i = 1; i < path.length; i++) {
    for (let j = i + 2; j < path.length; j++) {
      if (i === 1 && j === path.length - 1) continue;
      const [a, b, c, d] = [path[i - 1], path[i], path[j - 1], path[j]];
      if (samePoint(a, c) || samePoint(a, d) || samePoint(b, c) || samePoint(b, d)) return false;
      if (cross(a, b, c) * cross(a, b, d) < 0 && cross(c, d, a) * cross(c, d, b) < 0) return false;
    }
  }
  return true;
}

// Формирует массив замкнутых полигональных колец для слоя площадной заливки парковок.
// Разбирает исходные линии (LineString / MultiLineString), отбирает готовые замкнутые участки,
// а незамкнутые фрагменты объединяет в циклы по совпадающим крайним точкам.
// geometry — GeoJSON-геометрия парковочной зоны.
// Возвращает массив замкнутых колец координат.
export function parkingAreaRings(geometry) {
  if (!geometry || !['MultiLineString', 'LineString'].includes(geometry.type)) return [];
  if (ringCache.has(geometry)) return ringCache.get(geometry);

  const paths = geometry.type === 'LineString' ? [geometry.coordinates] : geometry.coordinates;
  const rings = [];
  const remaining = [];

  for (const raw of paths ?? []) {
    if (!Array.isArray(raw) || raw.length < 2
      || raw.some(p => !Array.isArray(p) || !Number.isFinite(p[0]) || !Number.isFinite(p[1]))) continue;
    const path = raw.filter((point, index) => index === 0 || !samePoint(point, raw[index - 1])).map(p => p.slice(0, 2));
    if (path.length < 2) continue;
    if (samePoint(path[0], path.at(-1))) {
      path[path.length - 1] = [...path[0]];
      if (validRing(path)) rings.push(path);
    } else remaining.push(path);
  }

  // Рекурсивный поиск цикла по совпадающим концам неиспользованных сегментов.
  // Тупиковые ответвления отсекаются, не поглощая валидный замкнутый контур.
  function findCycle(chain, used) {
    if (samePoint(chain[0], chain.at(-1))) {
      const ring = [...chain.slice(0, -1), [...chain[0]]];
      return validRing(ring) ? { ring, used } : null;
    }
    for (let i = 0; i < remaining.length; i++) {
      if (used.has(i)) continue;
      const path = remaining[i];
      const oriented = samePoint(chain.at(-1), path[0]) ? path
        : samePoint(chain.at(-1), path.at(-1)) ? [...path].reverse() : null;
      if (!oriented) continue;
      const end = oriented.at(-1);
      if (!samePoint(end, chain[0]) && chain.some(p => samePoint(p, end))) continue;
      const result = findCycle([...chain, ...oriented.slice(1)], new Set([...used, i]));
      if (result) return result;
    }
    return null;
  }

  while (remaining.length) {
    const result = findCycle(remaining[0], new Set([0]));
    if (result) {
      rings.push(result.ring);
      for (const i of [...result.used].sort((a, b) => b - a)) remaining.splice(i, 1);
    } else remaining.shift();
  }

  ringCache.set(geometry, rings);
  return rings;
}

// Строит GeoJSON-полигон круглой зоны поиска радиусом radius вокруг центральной точки center.
// Рассчитывает вершины с учётом кривизны Земли (сферическая модель WGS84, аппроксимация 96 точками).
// center — координаты центра зоны [долгота, широта];
// radius — радиус зоны в метрах.
// Возвращает Feature с геометрией типа Polygon.
export function campusSearchCircle(center, radius) {
  const rad = Math.PI / 180, lat = center[1] * rad, lon = center[0] * rad;
  const distance = radius / 6371008.8;
  const ring = Array.from({ length: 96 }, (_, i) => {
    const bearing = i * 2 * Math.PI / 96;
    const latitude = Math.asin(Math.sin(lat) * Math.cos(distance)
      + Math.cos(lat) * Math.sin(distance) * Math.cos(bearing));
    const longitude = lon + Math.atan2(Math.sin(bearing) * Math.sin(distance) * Math.cos(lat),
      Math.cos(distance) - Math.sin(lat) * Math.sin(latitude));
    return [longitude / rad, latitude / rad];
  });
  ring.push([...ring[0]]);
  return { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [ring] } };
}

// Вычисляет расстояние по прямой между двумя точками на поверхности Земли в метрах.
// Использует формулу гаверсинусов для средней сферы радиусом 6371008.8 м.
// a, b — координаты точек в формате [долгота, широта].
// Возвращает расстояние в метрах.
export function distanceMeters(a, b) {
  const rad = Math.PI / 180;
  const h = Math.sin((b[1] - a[1]) * rad / 2) ** 2
    + Math.cos(a[1] * rad) * Math.cos(b[1] * rad) * Math.sin((b[0] - a[0]) * rad / 2) ** 2;
  return 2 * 6371008.8 * Math.asin(Math.sqrt(Math.min(1, Math.max(0, h))));
}

// Извлекает и валидирует координаты центра парковки из свойств GeoJSON-объекта.
// Координаты центра рассчитываются на бэкенде и передаются в поле feature.properties.center.
// feature — объект парковки GeoJSON.
// Возвращает массив [долгота, широта] или null, если координаты отсутствуют или некорректны.
export function parkingCenter(feature) {
  const center = feature?.properties?.center;
  return Array.isArray(center) && center.length === 2
    && center.every(Number.isFinite) && Math.abs(center[0]) <= 180 && Math.abs(center[1]) <= 90
    ? center : null;
}
