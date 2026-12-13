import test from 'node:test';
import assert from 'node:assert/strict';
import { parkingTariff, parkingPriceLabel, initialTariffContext } from '../parking-tariffs.js';

const context = { vehicle: 'Легковой автомобиль', day: 'будни', time: '12:00' };
const fixed = (price, extra = {}) => ({ type: 'фиксированный тариф', vehicleType: context.vehicle,
  period: context.day, timeRange: 'круглосуточно', hourPrice: price, ...extra });
const rate = (rows, extra = {}) => parkingTariff(rows, { ...context, ...extra });

test('vehicle and day must match: free motorcycle and holiday rates do not leak', () => {
  const rows = [fixed(200), fixed(0, { vehicleType: 'Мотоцикл' }), fixed(0, { period: 'праздничные дни' })];
  assert.equal(rate(rows).price, 200);
  assert.equal(rate(rows, { vehicle: 'Мотоцикл' }).price, 0);
  assert.equal(rate(rows, { day: 'праздничные дни' }).price, 0);
  assert.equal(rate(rows, { day: 'выходные дни' }).price, null);
});
test('time boundaries, midnight and last minute of the day', () => {
  const rows = [fixed(40, { timeRange: '00:00-08:00' }), fixed(200, { timeRange: '08:00-21:00' }),
    fixed(80, { timeRange: '21:00-23:59' })];
  for (const [time, price] of [['00:00',40], ['07:59',40], ['08:00',200], ['20:59',200], ['21:00',80], ['23:59',80]])
    assert.equal(rate(rows, { time }).price, price);
  assert.equal(rate(rows, { time: '' }).price, null);
  assert.equal(rate(rows, { time: '24:00' }).price, null);
});
test('rejects non-string time values without coercion', () => {
  assert.equal(rate([fixed(80)], { time: '12:00' }).price, 80);
  assert.equal(rate([fixed(80)], { time: ['12:00'] }).price, null);
  assert.equal(rate([fixed(80)], { time: 720 }).price, null);
});
test('overnight ranges and explicit interval override all-day row', () => {
  const rows = [fixed(200), fixed(60, { timeRange: '21:00–08:00' })];
  assert.equal(rate(rows, { time: '23:00' }).price, 60);
  assert.equal(rate(rows, { time: '07:59' }).price, 60);
  assert.equal(rate(rows, { time: '08:00' }).price, 200);
});
test('differentiated rate ignores free/discounted first minutes and hours', () => {
  for (const first of [0, 50, 100]) {
    const result = rate([fixed(null, { type: 'дифференцированный тариф', firstMinutesNumber: 30,
      firstMinutesPrice: first, restOfTheDayPrice: 150 })]);
    assert.deepEqual(result, { price: 150, afterIntro: true });
    assert.match(parkingPriceLabel(result), /150 ₽\/ч после начального периода/);
  }
  assert.equal(rate([fixed(200, { type: 'дифференцированный тариф', firstHoursNumber: 1, firstHoursPrice: 0 })]).price, 200);
  assert.equal(rate([fixed(null, { type: 'дифференцированный тариф', followingHoursNumber: 1, followingHoursPrice: 200 })]).price, 200);
  assert.equal(rate([fixed(null, { type: 'дифференцированный тариф', firstMinutesPrice: 0, restOfTheDayPrice: 0 })]).price, 0);
});
test('missing, malformed and conflicting prices stay unknown, not zero', () => {
  for (const value of [null, undefined, '', ' ', -1, Infinity, 'abc', false]) assert.equal(rate([fixed(value)]).price, null);
  assert.equal(rate([fixed('0')]).price, 0);
  assert.equal(rate([fixed(80), fixed(200)]).price, null);
  assert.equal(rate([fixed(80), fixed(80)]).price, 80);
  assert.equal(rate([fixed(80, { timeRange: 'unknown' })]).price, null);
  assert.equal(rate([fixed(80, { is_deleted: 1 })]).price, null);
  assert.equal(rate([fixed(null, { type: 'дифференцированный тариф', firstHoursPrice: 0, dayPrice: 500 })]).price, null);
  assert.equal(rate([]).price, null);
});
test('Moscow clock and manual day categories initialize independently of host timezone', () => {
  assert.deepEqual(initialTariffContext(new Date('2026-11-13T22:05:00Z')),
    { vehicle: context.vehicle, day: 'выходные дни', time: '01:05' });
});
