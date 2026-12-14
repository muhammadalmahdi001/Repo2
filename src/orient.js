// CalculiX rejects inside-out elements. This swaps corners 0 and 1 (and the matching midsides).
const SWAP = [1, 0, 2, 3, 4, 6, 5, 8, 7, 9];

export function orient({ nodes, tets }) {
  return {
    nodes,
    tets: tets.map((t) => {
      const [a, b, c] = [1, 2, 3].map((i) => nodes[t[i]].map((v, k) => v - nodes[t[0]][k]));
      const det =
        a[0] * (b[1] * c[2] - b[2] * c[1]) +
        a[1] * (b[2] * c[0] - b[0] * c[2]) +
        a[2] * (b[0] * c[1] - b[1] * c[0]);
      return det > 0 ? t : SWAP.map((i) => t[i]);
    }),
  };
}
