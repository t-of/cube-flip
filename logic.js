'use strict';

// 盤面のきまり（画面から独立）。tools/solve.mjs（最短手数の探索）からも読む。
// h は N*N の平坦な配列（h[i*N+j]）。向き d: 0=+i 1=+j 2=-i 3=-j
(function (root) {
  const N = 4;
  const C = 4;
  const DI = [1, 0, -1, 0];
  const DJ = [0, 1, 0, -1];

  const hAt = (h, i, j, out) => (i < 0 || j < 0 || i >= N || j >= N ? out : h[i * N + j]);

  function canRemove(h, i, j) {
    const v = h[i * N + j];
    return v > 0 && v > hAt(h, i + 1, j, 0) && v > hAt(h, i, j + 1, 0);
  }
  function canPlace(h, i, j) {
    const v = h[i * N + j];
    return v < C && v < hAt(h, i - 1, j, C) && v < hAt(h, i, j - 1, C);
  }

  // 裏返せる角の一覧
  function moves(h) {
    const out = [];
    for (let i = 0; i < N; i++) {
      for (let j = 0; j < N; j++) {
        if (canRemove(h, i, j)) out.push({ kind: 'remove', i, j });
        if (canPlace(h, i, j)) out.push({ kind: 'place', i, j });
      }
    }
    return out;
  }

  function apply(h, m) {
    const g = h.slice();
    g[m.i * N + m.j] += m.kind === 'place' ? 1 : -1;
    return g;
  }
  const inverse = (m) => ({ kind: m.kind === 'place' ? 'remove' : 'place', i: m.i, j: m.j });

  // キャラを歩かせる。path は通ったマス（その場所を出るときの向きつき）。ok はゴールに着いたか。
  // 矢印は [i, j, 向き, 種類]。種類 0=ふつう 1=登り 2=降り（省略は 0）。
  // 登り・降りの矢印に乗ったあとの 1 歩だけは、隣がちょうど 1 段高い・低いときに進む（同じ高さでは止まる）。
  function walk(h, st) {
    let i = st.start[0], j = st.start[1], d = st.dir, need = 0;
    const path = [{ i, j, d }];
    for (let n = 0; n < 64; n++) {
      const ni = i + DI[d], nj = j + DJ[d];
      if (ni < 0 || nj < 0 || ni >= N || nj >= N || h[ni * N + nj] - h[i * N + j] !== need) return { path, ok: false };
      i = ni; j = nj; need = 0;
      const a = st.arrows.find((r) => r[0] === i && r[1] === j);
      if (a) { d = a[2]; need = a[3] === 1 ? 1 : a[3] === 2 ? -1 : 0; }
      path.push({ i, j, d });
      if (i === st.goal[0] && j === st.goal[1]) return { path, ok: true };
    }
    return { path, ok: false };
  }

  // ステージ: 初期は全部立方体（全マスの高さ C）。start/goal は [i, j]、arrows は [i, j, 向き, 種類]
  // tools/solve.mjs で最短手数を確かめた（best）。どの矢印も、抜くと最短が増える（または解けなくなる）
  const CUBE = new Array(N * N).fill(C);
  const STAGES = [
    { start: [2,2], dir: 2, goal: [1,3], arrows: [[1,2,1,2]], best: 3 },
    { start: [0,1], dir: 1, goal: [2,2], arrows: [[0,3,0,2],[2,3,3,0]], best: 5 },
    { start: [3,1], dir: 3, goal: [2,2], arrows: [[3,0,2,1],[2,0,1,2]], best: 7 },
    { start: [3,1], dir: 2, goal: [1,0], arrows: [[1,1,3,1]], best: 9 },
    { start: [2,1], dir: 2, goal: [2,3], arrows: [[0,1,1,2],[0,3,0,2]], best: 11 },
    { start: [2,0], dir: 2, goal: [0,3], arrows: [[1,0,1,0],[1,1,2,1],[0,1,1,0]], best: 12 },
  ].map((s) => ({ ...s, h: CUBE }));

  const api = { N, C, DI, DJ, moves, apply, inverse, walk, canRemove, canPlace, STAGES };
  if (typeof module !== 'undefined') module.exports = api;
  else root.CF = api;
})(typeof self !== 'undefined' ? self : this);
