import { test } from 'node:test';
import assert from 'node:assert/strict';
import { campusSearchCircle } from '../parking-geometry.js';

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
