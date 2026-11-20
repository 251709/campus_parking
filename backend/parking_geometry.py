"""Геометрические вычисления для отбора и центрирования парковочных зон на бэкенде."""
import math

# Сферическая модель Земли, используемая для расчётов геодезических расстояний и проекций.
EARTH_RADIUS_METERS = 6371008.8


def search_bbox(center, radius):
    """Рассчитывает описанный вокруг круговой зоны ограничивающий прямоугольник (bbox).

    Args:
        center: Координаты центра круга [долгота, широта] в градусах (WGS84).
        radius: Радиус поиска в метрах.

    Returns:
        Кортеж координат (запад, юг, восток, север) в градусах.
    """
    lon, lat = map(math.radians, center)
    angle = radius / EARTH_RADIUS_METERS
    longitude_span = math.asin(min(1, math.sin(angle) / math.cos(lat)))
    return tuple(map(math.degrees, (lon - longitude_span, lat - angle,
                                    lon + longitude_span, lat + angle)))


def _same(a, b):
    """Проверяет совпадение двух точек с учётом допустимой погрешности вычислений.

    Args:
        a: Координаты первой точки [долгота, широта].
        b: Координаты второй точки [долгота, широта].

    Returns:
        True, если координаты совпадают с точностью до 1e-7 градуса.
    """
    return abs(a[0] - b[0]) < 1e-7 and abs(a[1] - b[1]) < 1e-7


def _cross(a, b, c):
    """Вычисляет векторное косое произведение векторов (b - a) и (c - a).

    Args:
        a: Начальная общая точка векторов.
        b: Конец первого вектора.
        c: Конец второго вектора.

    Returns:
        Ориентированное псевдоскалярное произведение.
    """
    return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])


def _valid_ring(path):
    """Проверяет геометрическую корректность замкнутого полигонального кольца.

    Требует наличия не менее 4 точек, совпадения начала и конца контура, ненулевой
    площади и отсутствия самопересечений не смежных сегментов.

    Args:
        path: Список координат вершин кольца [[lon, lat], ...].

    Returns:
        True, если контур формирует простой замкнутый полигон.
    """
    if len(path) < 4 or not _same(path[0], path[-1]):
        return False
    if abs(sum(_cross(path[0], path[i], path[i + 1]) for i in range(1, len(path) - 1))) < 1e-14:
        return False
    for i in range(1, len(path)):
        for j in range(i + 2, len(path)):
            if i == 1 and j == len(path) - 1:
                continue
            a, b, c, d = path[i - 1], path[i], path[j - 1], path[j]
            if any(_same(p, q) for p in (a, b) for q in (c, d)):
                return False
            if _cross(a, b, c) * _cross(a, b, d) < 0 and _cross(c, d, a) * _cross(c, d, b) < 0:
                return False
    return True


def area_rings(paths):
    """Собирает замкнутые полигональные контуры из переданного набора линейных путей.

    Выделяет готовые замкнутые участки и рекурсивно соединяет разомкнутые отрезки
    по совпадающим концевым координатам в простые циклы.

    Args:
        paths: Список линий, где каждая линия — список координат [[lon, lat], ...].

    Returns:
        Список замкнутых полигональных колец.
    """
    rings, remaining = [], []
    for raw in paths:
        path = [p[:2] for i, p in enumerate(raw) if i == 0 or not _same(p, raw[i - 1])]
        if len(path) < 2:
            continue
        if _same(path[0], path[-1]):
            path[-1] = path[0][:]
            if _valid_ring(path):
                rings.append(path)
        else:
            remaining.append(path)

    def find_cycle(chain, used):
        if _same(chain[0], chain[-1]):
            ring = chain[:-1] + [chain[0][:]]
            return (ring, used) if _valid_ring(ring) else None
        for i, path in enumerate(remaining):
            if i in used:
                continue
            oriented = (path if _same(chain[-1], path[0]) else
                        list(reversed(path)) if _same(chain[-1], path[-1]) else None)
            if oriented is None:
                continue
            end = oriented[-1]
            if not _same(end, chain[0]) and any(_same(p, end) for p in chain):
                continue
            result = find_cycle(chain + oriented[1:], used | {i})
            if result:
                return result
        return None

    while remaining:
        result = find_cycle(remaining[0], {0})
        if result:
            ring, used = result
            rings.append(ring)
            remaining = [path for i, path in enumerate(remaining) if i not in used]
        else:
            remaining.pop(0)
    return rings


def _paths(geometry):
    """Извлекает и валидирует координатные пути из словаря GeoJSON-геометрии.

    Поддерживает геометрии типов LineString и MultiLineString. Проверяет корректность
    числовых значений и допустимость диапазонов координат долготы и широты.

    Args:
        geometry: Словарь GeoJSON-геометрии.

    Returns:
        Список путей координат [[lon, lat], ...] либо пустой список при ошибках валидации.
    """
    if not isinstance(geometry, dict):
        return []
    kind, coordinates = geometry.get('type'), geometry.get('coordinates')
    paths = [coordinates] if kind == 'LineString' else coordinates if kind == 'MultiLineString' else None
    if not isinstance(paths, list) or not paths:
        return []
    for path in paths:
        if not isinstance(path, list) or len(path) < 2:
            return []
        for p in path:
            if (not isinstance(p, list) or len(p) < 2
                    or any(isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v) for v in p)
                    or abs(p[0]) > 180 or abs(p[1]) > 90):
                return []
    return paths


def intersects_search_circle(geometry, center, radius):
    """Проверяет пересечение геометрии парковки с круговой зоной поиска заданного радиуса.

    Координаты проецируются в локальную азимутальную эквидистантную проекцию с центром в центре круга.
    Проверяется как расстояние от центра до каждого сегмента парковочных линий, так и вхождение
    центра внутрь замкнутых площадок (ray casting).

    Args:
        geometry: GeoJSON-геометрия парковки.
        center: Координаты центра круга поиска [долгота, широта].
        radius: Радиус круга поиска в метрах.

    Returns:
        True, если геометрия парковки пересекает круг или содержит его центр.
    """
    paths = _paths(geometry)
    if not paths:
        return False
    lon0, lat0 = map(math.radians, center)

    def project(point):
        # Азимутальная эквидистантная проекция: вычисляет расстояние от центра в метрах.
        lon, lat = map(math.radians, point[:2])
        delta = lon - lon0
        east = math.cos(lat) * math.sin(delta)
        north = math.cos(lat0) * math.sin(lat) - math.sin(lat0) * math.cos(lat) * math.cos(delta)
        sine = math.hypot(east, north)
        cosine = math.sin(lat0) * math.sin(lat) + math.cos(lat0) * math.cos(lat) * math.cos(delta)
        scale = EARTH_RADIUS_METERS * math.atan2(sine, cosine) / sine if sine else 0
        return east * scale, north * scale

    projected = [[project(p) for p in path] for path in paths]
    for path in projected:
        for (x, y), (bx, by) in zip(path, path[1:]):
            dx, dy = bx - x, by - y
            t = max(0, min(1, -(x * dx + y * dy) / (dx * dx + dy * dy))) if dx or dy else 0
            if math.hypot(x + t * dx, y + t * dy) <= radius + 1e-6:
                return True

    # Проверка случая, когда круг поиска целиком находится внутри замкнутой площадки.
    for ring in area_rings(paths):
        ring = [project(p) for p in ring]
        inside = False
        for (x, y), (u, v) in zip(ring, ring[1:]):
            if (y > 0) != (v > 0) and 0 < x + (u - x) * -y / (v - y):
                inside = not inside
        if inside:
            return True
    return False


def parking_center(geometry):
    """Вычисляет координаты репрезентативного центра парковочной зоны.

    Для замкнутых контуров (площадок) рассчитывает взвешенный геометрический центр масс (центроид).
    Для линейных геометрий (LineString / MultiLineString) находит точку, делящую суммарную длину
    всех сегментов парковки пополам.

    Args:
        geometry: Словарь GeoJSON-геометрии парковки.

    Returns:
        Координаты центра [долгота, широта].

    Raises:
        ValueError: При некорректной или пустой геометрии.
    """
    paths = _paths(geometry)
    if not paths:
        raise ValueError('Некорректная геометрия парковки')
    rings = area_rings(paths)
    if rings:
        origin = rings[0][0]
        weight = longitude = latitude = 0
        for ring in rings:
            area = x = y = 0
            for a, b in zip(ring, ring[1:]):
                ax, ay = a[0] - origin[0], a[1] - origin[1]
                bx, by = b[0] - origin[0], b[1] - origin[1]
                cross = ax * by - bx * ay
                area += cross
                x += (ax + bx) * cross
                y += (ay + by) * cross
            mass = abs(area)
            longitude += x / (3 * area) * mass
            latitude += y / (3 * area) * mass
            weight += mass
        return [origin[0] + longitude / weight, origin[1] + latitude / weight]

    segments = []
    for path in paths:
        for a, b in zip(path, path[1:]):
            lon1, lat1, lon2, lat2 = map(math.radians, (*a[:2], *b[:2]))
            h = math.sin((lat2-lat1)/2)**2 + math.cos(lat1)*math.cos(lat2)*math.sin((lon2-lon1)/2)**2
            length = 2 * EARTH_RADIUS_METERS * math.asin(math.sqrt(min(1, max(0, h))))
            if length:
                segments.append((a, b, length))
    remaining = sum(s[2] for s in segments) / 2
    for a, b, length in segments:
        if remaining <= length:
            t = remaining / length
            return [a[0] + (b[0]-a[0])*t, a[1] + (b[1]-a[1])*t]
        remaining -= length
    return paths[0][0][:2]
