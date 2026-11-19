// Загрузка данных объектов университета с бэкенда.

// Загружает перечень объектов университета через API.
// Выполняет запрос к эндпоинту /api/v1/points, валидирует успешность ответа
// и проверяет, что полученные данные являются массивом объектов.
// Возвращает промис с массивом объектов точек.
export async function loadPoints() {
  const response = await fetch('/api/v1/points');
  if (!response.ok) {
    throw new Error(`Не удалось загрузить точки: HTTP ${response.status}`);
  }
  const data = await response.json();
  if (!Array.isArray(data)) {
    throw new Error('Backend вернул точки в неверном формате.');
  }
  return data;
}
