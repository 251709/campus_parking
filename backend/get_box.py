from geopy.distance import geodesic


def get_diagonal_points_gps(lat0, lon0, distance_km=0.5, azimuth_degrees=45.0):
    """
    Расчет GPS-координат двух точек на расстоянии 1 км друг от друга.

    :param lat0: широта центра (в градусах)
    :param lon0: долгота центра (в градусах)
    :param azimuth_degrees: азимут первой точки (0 - север, 90 - восток, 180 - юг, 270 - запад)
    :return: кортеж из двух точек ((lat1, lon1), (lat2, lon2))
    """
    center_point = (lat0, lon0)

    # Азимут для второй точки строго противоположен первой
    azimuth1 = azimuth_degrees
    azimuth2 = (azimuth_degrees + 180) % 360

    # Расчет финальных точек с учетом кривизны Земли
    p1 = geodesic(kilometers=distance_km).destination(center_point, azimuth1)
    p2 = geodesic(kilometers=distance_km).destination(center_point, azimuth2)

    point1 = (p1.latitude, p1.longitude)
    point2 = (p2.latitude, p2.longitude)

    return point1, point2
