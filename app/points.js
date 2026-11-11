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
