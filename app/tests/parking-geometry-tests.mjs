import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parkingAreaRings, parkingWithinRadius, campusSearchCircle } from '../parking-geometry.js';
const geometry = coordinates => ({ type: 'MultiLineString', coordinates });
const square = [[0, 0], [2, 0], [2, 2], [0, 2], [0, 0]];

test('provided data keeps original geometry and produces closed finite fill rings', () => {
  const data = JSON.parse(fs.readFileSync(new URL('../../backend/data/parking_zones_api.json', import.meta.url)));
  const before = JSON.stringify(data);
  for (const feature of data.features) {
    for (const ring of parkingAreaRings(feature.geometry)) {
      assert.deepEqual(ring[0], ring.at(-1));
      assert.ok(ring.length >= 4 && ring.flat().every(Number.isFinite));
    }
  }
  assert.equal(JSON.stringify(data), before);
});
test('one closed line is enough; multiple open lines do not imply an area', () => {
  assert.equal(parkingAreaRings(geometry([square])).length, 1);
  assert.deepEqual(parkingAreaRings(geometry([[[0, 0], [2, 0]], [[0, 1], [2, 1]]])), []);
});
test('reversed pieces and a dead-end branch do not consume a valid contour', () => {
  const g = geometry([[[0, 0], [2, 0]], [[2, 0], [3, 0]], [[2, 2], [2, 0]], [[2, 2], [0, 2], [0, 0]]]);
  const before = JSON.stringify(g);
  assert.deepEqual(parkingAreaRings(g), [square]);
  assert.equal(JSON.stringify(g), before);
});
test('nearly matching endpoints are closed exactly for GeoJSON', () => {
  const ring = parkingAreaRings(geometry([[[0, 0], [2, 0], [2, 2], [0, 2], [0.00000001, 0]]]))[0];
  assert.deepEqual(ring[0], ring.at(-1));
});
test('degenerate and self-crossing contours do not get a fictitious fill', () => {
  assert.deepEqual(parkingAreaRings(geometry([[[0, 0], [1, 0], [2, 0], [0, 0]]])), []);
  assert.deepEqual(parkingAreaRings(geometry([[[0, 0], [3, 3], [0, 3], [2, 0], [0, 0]]])), []);
});
test('a closed LineString also preserves its enclosed area', () => {
  assert.deepEqual(parkingAreaRings({ type: 'LineString', coordinates: square }), [square]);
});
test('unsupported input polygons are not consumed, and invalid paths are ignored', () => {
  assert.deepEqual(parkingAreaRings({ type: 'Polygon', coordinates: [square] }), []);
  assert.deepEqual(parkingAreaRings(geometry([null, [[NaN, 0], [0, 0]]])), []);
});
test('render and hit-test reuse the same cached rings', () => {
  const g = geometry([square]);
  assert.equal(parkingAreaRings(g), parkingAreaRings(g));
});

test('campus radius uses segments, not just vertices or the parking average', () => {
  assert.equal(parkingWithinRadius(geometry([[[-0.01, 0], [0.01, 0]]]), [0, 0], 500), true);
  assert.equal(parkingWithinRadius(geometry([[[-0.01, 0.01], [0.01, 0.01]]]), [0, 0], 500), false);
  assert.equal(parkingWithinRadius(geometry([square]), [1, 1], 500), true);
});
test('search circle is closed and every vertex has the requested radius in meters', () => {
  const center = [37.61, 55.75];
  const ring = campusSearchCircle(center, 500).geometry.coordinates[0];
  assert.deepEqual(ring[0], ring.at(-1));
  for (const p of ring) {
    const rad = Math.PI / 180;
    const a = Math.sin((p[1] - center[1]) * rad / 2) ** 2
      + Math.cos(p[1] * rad) * Math.cos(center[1] * rad) * Math.sin((p[0] - center[0]) * rad / 2) ** 2;
    assert.ok(Math.abs(2 * 6371008.8 * Math.asin(Math.sqrt(a)) - 500) < 0.001);
  }
});
