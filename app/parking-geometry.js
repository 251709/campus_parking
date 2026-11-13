// Входные данные остаются линиями. Замкнутые контуры нужны только слою заливки.
// Кэш общий для отрисовки и hit-test: не собираем контуры при каждом mousemove.
const ringCache = new WeakMap();
const centerCache = new WeakMap();
const samePoint = (a, b) => Math.abs(a[0] - b[0]) < 1e-7 && Math.abs(a[1] - b[1]) < 1e-7;
const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);

function validRing(path) {
  if (path.length < 4 || !samePoint(path[0], path.at(-1))) return false;
  // Считаем относительно начала: так малые площадки не теряются из-за округления.
  let area = 0;
  for (let i = 1; i < path.length - 1; i++) area += cross(path[0], path[i], path[i + 1]);
  if (Math.abs(area) < 1e-14) return false;
  // Самопересекающаяся линия не задаёт однозначную внутреннюю область.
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

  // Ищем цикл по совпадающим концам. Тупиковая ветка не должна «съесть» контур.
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

// Расстояние по прямой по поверхности Земли, в метрах.
export function distanceMeters(a, b) {
  const rad = Math.PI / 180;
  const h = Math.sin((b[1] - a[1]) * rad / 2) ** 2
    + Math.cos(a[1] * rad) * Math.cos(b[1] * rad) * Math.sin((b[0] - a[0]) * rad / 2) ** 2;
  return 2 * 6371008.8 * Math.asin(Math.sqrt(Math.min(1, Math.max(0, h))));
}

export function parkingCenter(geometry) {
  if (!geometry || !['LineString', 'MultiLineString'].includes(geometry.type)) return null;
  if (centerCache.has(geometry)) return centerCache.get(geometry);
  const rings = parkingAreaRings(geometry);
  let center = null;
  if (rings.length) {
    // Центроид площади; начало координат рядом с парковкой уменьшает погрешность.
    const origin = rings[0][0];
    let weight = 0, longitude = 0, latitude = 0;
    for (const ring of rings) {
      let area = 0, x = 0, y = 0;
      for (let i = 1; i < ring.length; i++) {
        const a = [ring[i - 1][0] - origin[0], ring[i - 1][1] - origin[1]];
        const b = [ring[i][0] - origin[0], ring[i][1] - origin[1]];
        const cross = a[0] * b[1] - b[0] * a[1];
        area += cross; x += (a[0] + b[0]) * cross; y += (a[1] + b[1]) * cross;
      }
      const mass = Math.abs(area);
      longitude += x / (3 * area) * mass;
      latitude += y / (3 * area) * mass;
      weight += mass;
    }
    center = [origin[0] + longitude / weight, origin[1] + latitude / weight];
  } else {
    const paths = geometry.type === 'LineString' ? [geometry.coordinates] : geometry.coordinates;
    const segments = [];
    let total = 0, first = null;
    for (const path of paths ?? []) {
      if (!Array.isArray(path) || path.length < 2
        || path.some(p => !Array.isArray(p) || !Number.isFinite(p[0]) || !Number.isFinite(p[1]))) continue;
      first ??= path[0].slice(0, 2);
      for (let i = 1; i < path.length; i++) {
        const length = distanceMeters(path[i - 1], path[i]);
        if (length > 0) segments.push({ a: path[i - 1], b: path[i], length });
        total += length;
      }
    }
    // Для открытой MultiLineString берём середину суммарной длины частей без соединения разрывов.
    let remaining = total / 2;
    center = first;
    for (const { a, b, length } of segments) {
      if (remaining <= length) {
        const t = remaining / length;
        center = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
        break;
      }
      remaining -= length;
    }
  }
  centerCache.set(geometry, center);
  return center;
}
