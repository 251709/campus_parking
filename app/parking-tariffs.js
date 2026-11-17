// Одна оценка для фильтра, списка и карточки. Это ставка в выбранный момент,
// а не итоговая стоимость сессии: длительность стоянки пока не задаётся.
export const PARKING_VEHICLES = ['Легковой автомобиль', 'Мотоцикл', 'Грузовой автомобиль'];
export const PARKING_DAYS = ['будни', 'выходные дни', 'праздничные дни'];

export function timeMinutes(value) {
  const match = /^(\d{2}):(\d{2})$/.exec(String(value));
  if (!match || Number(match[1]) > 23 || Number(match[2]) > 59) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

export function initialTariffContext(now = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Moscow', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  }).formatToParts(now).map(part => [part.type, part.value]));
  // Праздничный тип дня выбирается вручную; календаря праздников здесь нет.
  return { vehicle: PARKING_VEHICLES[0], day: ['Sat', 'Sun'].includes(parts.weekday) ? PARKING_DAYS[1] : PARKING_DAYS[0],
    time: `${parts.hour}:${parts.minute}` };
}

const money = value => (typeof value === 'number' || typeof value === 'string' && value.trim() !== '')
  && Number.isFinite(Number(value)) && Number(value) >= 0 ? Number(value) : null;

export function tariffHourlyRate(tariff) {
  if (tariff.type === 'фиксированный тариф') return { price: money(tariff.hourPrice), afterIntro: false };
  if (tariff.type !== 'дифференцированный тариф') return { price: null, afterIntro: false };
  // В наборе 623 RestOfTheDayPrice — последующая почасовая ставка дневного
  // дифференцированного тарифа (например, первые 30 мин 50 ₽, затем 150 ₽/ч).
  // Описание режима: https://parking.mos.ru/faq/ . Не делим плату за день на 24.
  const rate = money(tariff.restOfTheDayPrice) ?? money(tariff.hourPrice)
    ?? (Number(tariff.followingHoursNumber) === 1 ? money(tariff.followingHoursPrice) : null);
  return { price: rate, afterIntro: rate !== null };
}

function intervalAt(range, minute) {
  const text = String(range ?? '').trim().toLowerCase();
  if (text === 'круглосуточно') return 1440;
  const match = /^(\d{2}:\d{2})\s*[-–—]\s*(\d{2}:\d{2})$/.exec(text);
  if (!match) return null;
  const start = timeMinutes(match[1]);
  // В выгрузке последний интервал заканчивается 23:59: эта минута включена.
  const end = ['23:59', '24:00'].includes(match[2]) ? 1440 : timeMinutes(match[2]);
  if (start === null || end === null || start === end) return null;
  const contains = start < end ? minute >= start && minute < end : minute >= start || minute < end;
  return contains ? (end - start + 1440) % 1440 || 1440 : null;
}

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

export function parkingPriceLabel(rate) {
  if (rate.price === null) return 'Стоимость неизвестна';
  return `${rate.price.toLocaleString('ru-RU')} ₽/ч${rate.afterIntro ? ' после начального периода' : ''}`;
}
