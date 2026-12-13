// Расчёт и форматирование тарифов парковок по дням, времени суток и видам транспорта.

// Поддерживаемые типы транспортных средств.
export const PARKING_VEHICLES = ['Легковой автомобиль', 'Мотоцикл', 'Грузовой автомобиль'];

// Поддерживаемые категории дней недели и календаря.
export const PARKING_DAYS = ['будни', 'выходные дни', 'праздничные дни'];

// Преобразует строку времени формата "ЧЧ:ММ" в количество минут от начала суток (0..1439).
// При неверном формате или выходе за границы диапазона суток (часы > 23, минуты > 59) возвращает null.
// value — строка времени в формате "ЧЧ:ММ".
// Возвращает число минут от полуночи или null при ошибке валидации.
export function timeMinutes(value) {
  if (typeof value !== 'string') return null;
  const match = /^(\d{2}):(\d{2})$/.exec(String(value));
  if (!match || Number(match[1]) > 23 || Number(match[2]) > 59) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

// Формирует начальный контекст для расчёта тарифов на основе текущего московского времени.
// Определяет категорию дня (будни или выходные) и текущие часы и минуты в поясе Europe/Moscow.
// Праздничные дни выбираются пользователем вручную через интерфейс.
// now — дата (по умолчанию текущая дата и время клиента).
// Возвращает объект контекста: { vehicle, day, time }.
export function initialTariffContext(now = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Moscow', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  }).formatToParts(now).map(part => [part.type, part.value]));

  // Праздничный тип дня выбирается вручную; автоматического календаря праздников нет.
  return {
    vehicle: PARKING_VEHICLES[0],
    day: ['Sat', 'Sun'].includes(parts.weekday) ? PARKING_DAYS[1] : PARKING_DAYS[0],
    time: `${parts.hour}:${parts.minute}`
  };
}

// Вспомогательная функция валидации и нормализации денежных значений.
// Преобразует входное значение в неотрицательное конечное число либо возвращает null.
const money = value => (typeof value === 'number' || typeof value === 'string' && value.trim() !== '')
  && Number.isFinite(Number(value)) && Number(value) >= 0 ? Number(value) : null;

// Вычисляет базовую почасовую ставку для конкретной записи тарифа.
// Для фиксированного тарифа берётся значение hourPrice.
// Для дифференцированного тарифа берётся последующая почасовая ставка (restOfTheDayPrice
// или hourPrice / followingHoursPrice для 1 часа), игнорируя временный льготный период.
// tariff — объект тарифа из свойств парковки.
// Возвращает объект { price, afterIntro }, где price — числовая ставка, afterIntro — признак действия после льготного периода.
export function tariffHourlyRate(tariff) {
  if (tariff.type === 'фиксированный тариф') return { price: money(tariff.hourPrice), afterIntro: false };
  if (tariff.type !== 'дифференцированный тариф') return { price: null, afterIntro: false };

  // В наборе данных RestOfTheDayPrice — последующая почасовая ставка дневного
  // дифференцированного тарифа (например, первые 30 мин 50 ₽, затем 150 ₽/ч).
  // Описание режима: https://parking.mos.ru/faq/ .
  const rate = money(tariff.restOfTheDayPrice) ?? money(tariff.hourPrice)
    ?? (Number(tariff.followingHoursNumber) === 1 ? money(tariff.followingHoursPrice) : null);
  return { price: rate, afterIntro: rate !== null };
}

// Проверяет попадание минуты суток в заданный интервал и определяет длину интервала в минутах.
// Поддерживает строки вида "ЧЧ:ММ - ЧЧ:ММ", круглосуточные интервалы и переходы через полночь.
// range — строка временного диапазона;
// minute — проверяемая минута суток (0..1439).
// Возвращает протяжённость интервала в минутах или null, если минута не входит в интервал.
function intervalAt(range, minute) {
  const text = String(range ?? '').trim().toLowerCase();
  if (text === 'круглосуточно') return 1440;
  const match = /^(\d{2}:\d{2})\s*[-–—]\s*(\d{2}:\d{2})$/.exec(text);
  if (!match) return null;
  const start = timeMinutes(match[1]);
  // В выгрузке последний интервал заканчивается в 23:59: эта минута включается в диапазон.
  const end = ['23:59', '24:00'].includes(match[2]) ? 1440 : timeMinutes(match[2]);
  if (start === null || end === null || start === end) return null;
  const contains = start < end ? minute >= start && minute < end : minute >= start || minute < end;
  return contains ? (end - start + 1440) % 1440 || 1440 : null;
}

// Вычисляет актуальную ставку тарифа для парковки в заданном контексте.
// Фильтрует тарифы по типу ТС и категории дня, сопоставляет интервалы времени.
// При нескольких совпадениях отдаёт предпочтение наиболее узкому интервалу (приоритет точного времени над круглосуточным).
// При противоречивых ценах для одинакового интервала возвращает неизвестную стоимость.
// tariffs — массив объектов тарифов парковки;
// context — параметры запроса { vehicle, day, time }.
// Возвращает объект { price, afterIntro }.
export function parkingTariff(tariffs, { vehicle, day, time }) {
  const minute = timeMinutes(time);
  const unknown = { price: null, afterIntro: false };
  if (minute === null || !Array.isArray(tariffs)) return unknown;
  const matches = tariffs.filter(t => t && !t.is_deleted && t.vehicleType === vehicle && t.period === day)
    .map(t => ({ t, span: intervalAt(t.timeRange, minute) })).filter(item => item.span !== null);
  if (!matches.length) return unknown;

  // Явный временной интервал приоритетнее общего круглосуточного тарифа.
  const shortest = Math.min(...matches.map(item => item.span));
  const rates = matches.filter(item => item.span === shortest).map(({ t }) => tariffHourlyRate(t));
  const price = rates[0].price;

  // Противоречащие друг другу тарифы не превращаем в заведомо дешёвую парковку.
  if (price === null || rates.some(rate => rate.price !== price)) return unknown;
  return { price, afterIntro: rates.some(rate => rate.afterIntro) };
}

// Форматирует результат расчёта стоимости для отображения в интерфейсе карточек и списков.
// rate — объект расчёта тарифа { price, afterIntro }.
// Возвращает форматированную строку (например, "150 ₽/ч" или "Стоимость неизвестна").
export function parkingPriceLabel(rate) {
  if (rate.price === null) return 'Стоимость неизвестна';
  return `${rate.price.toLocaleString('ru-RU')} ₽/ч${rate.afterIntro ? ' после начального периода' : ''}`;
}
