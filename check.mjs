import assert from 'node:assert/strict';
import { parkingTariff } from './app/parking-tariffs.js';

const tariffs = [{
  type: 'фиксированный тариф',
  vehicleType: 'Легковой автомобиль',
  period: 'будни',
  timeRange: '08:00-21:00',
  hourPrice: 80,
}];
const priceAt = time => parkingTariff(tariffs, {
  vehicle: 'Легковой автомобиль',
  day: 'будни',
  time,
}).price;

assert.equal(priceAt('12:00'), 80);
assert.equal(priceAt(['12:00']), null);
assert.equal(priceAt('24:00'), null);
console.log('OK: string time accepted; array and out-of-day time rejected');
