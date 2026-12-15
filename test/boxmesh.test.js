import test from 'node:test';
import assert from 'node:assert/strict';
import { boxMesh } from '../src/engine.js';

test('box mesh tets are all positively oriented and fill the box', () => {
  const { nodes, tets } = boxMesh({ length: 30, width: 20, height: 10 }, [3, 2, 2]);
  let volume = 0;
  for (const tet of tets) {
    const [a, b, c] = [1, 2, 3].map((i) => nodes[tet[i]].map((v, k) => v - nodes[tet[0]][k]));
    const det =
      a[0] * (b[1] * c[2] - b[2] * c[1]) +
      a[1] * (b[2] * c[0] - b[0] * c[2]) +
      a[2] * (b[0] * c[1] - b[1] * c[0]);
    assert.ok(det > 0);
    volume += det / 6;
  }
  assert.ok(Math.abs(volume - 6000) < 1e-6);
});
