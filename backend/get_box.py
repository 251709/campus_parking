"""Модуль геодезического расчёта противоположных угловых точек для построения ограничивающего прямоугольника (bbox)."""
from geopy.distance import geodesic


def get_diagonal_points_gps(lat0, lon0, distance_km=0.5, azimuth_degrees=45.0):
    """
    Расчет GPS-координат двух точек на расстоянии 1 км друг от друга.

    Точки рассчитываются по геодезической линии на эллипсоиде с учетом кривизны Земли.
    Используются для формирования ограничивающей рамки (bounding box) при запросах к внешним API.

    Args:
        lat0: Широта центральной точки в градусах.
        lon0: Долгота центральной точки в градусах.
        distance_km: Расстояние от центра до каждой точки в километрах (по умолчанию 0.5 км).
        azimuth_degrees: Азимут направления первой точки в градусах (0 — север, 90 — восток, 180 — юг, 270 — запад).

    Returns:
        Кортеж из двух точек ((lat1, lon1), (lat2, lon2)).
    """
    center_point = (lat0, lon0)

    # Азимут для второй точки строго противоположен азимуту первой точки.
    azimuth1 = azimuth_degrees
    azimuth2 = (azimuth_degrees + 180) % 360

    # Расчет координат точек с учетом геодезической кривизны эллипсоида Земли.
    p1 = geodesic(kilometers=distance_km).destination(center_point, azimuth1)
    p2 = geodesic(kilometers=distance_km).destination(center_point, azimuth2)

    point1 = (p1.latitude, p1.longitude)
    point2 = (p2.latitude, p2.longitude)

    return point1, point2
