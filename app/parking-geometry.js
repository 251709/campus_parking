// Геометрические вычисления для визуализации на карте.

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
