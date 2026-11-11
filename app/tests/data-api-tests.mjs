import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadPoints } from '../points.js';

const point = { id: 1, kind: 'Кампус', address: 'Адрес из API', coords: [37.5, 55.7], faculties: ['Факультет из API'] };
const respond = data => { globalThis.fetch = async () => ({ ok: true, json: async () => data }); };

test('markers receive exactly the backend values, including changes after reload', async () => {
  respond([point]);
  assert.deepEqual(await loadPoints(), [point]);
  respond([{ ...point, address: 'Изменённый адрес' }]);
  assert.equal((await loadPoints())[0].address, 'Изменённый адрес');
});
test('empty data is a valid response, not a local fallback', async () => {
  respond([]);
  assert.deepEqual(await loadPoints(), []);
});
test('a non-array response is rejected', async () => {
  for (const data of [{ features: [] }, null, 'points', 42]) {
    respond(data);
    await assert.rejects(loadPoints(), /неверном формате/);
  }
});
test('HTTP errors propagate and a subsequent attempt can recover', async () => {
  globalThis.fetch = async () => ({ ok: false, status: 503 });
  await assert.rejects(loadPoints(), /HTTP 503/);
  respond([point]);
  assert.equal((await loadPoints()).length, 1);
});
test('invalid JSON is not treated as an empty campus list', async () => {
  globalThis.fetch = async () => ({ ok: true, json: async () => { throw new SyntaxError('JSON'); } });
  await assert.rejects(loadPoints(), SyntaxError);
});
test('network failure propagates', async () => {
  globalThis.fetch = async () => { throw new TypeError('offline'); };
  await assert.rejects(loadPoints(), /offline/);
});
