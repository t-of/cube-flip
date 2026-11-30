// 最短手数の探索（開発用。アプリ本体からは読まない）。全ステージは立方体（全マス高さ 4）から始まる。
//   node tools/solve.mjs           ステージの最短手数と、矢印の必要性を出す
//   node tools/solve.mjs gen SEED  候補を探して stages の素を出す
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const CF = require('../logic.js');

const CUBE = new Array(16).fill(CF.C);

// 立方体からの全状態を、手数の順に並べる（4×4×4 で 232848 状態）
const states = [];
{
  const seen = new Set([CUBE.join('')]);
  let front = [CUBE];
  for (let d = 0; front.length; d++) {
    const next = [];
    for (const h of front) {
      states.push({ h, d });
      for (const m of CF.moves(h)) {
        const g = CF.apply(h, m);
        const k = g.join('');
        if (!seen.has(k)) { seen.add(k); next.push(g); }
      }
    }
    front = next;
  }
}

// 最短手数。解けなければ -1
function solve(st) {
  for (const s of states) if (CF.walk(s.h, st).ok) return s.d;
  return -1;
}
const plain = (st) => ({ ...st, arrows: st.arrows.map((a) => [a[0], a[1], a[2], 0]) });
const without = (st, k) => ({ ...st, arrows: st.arrows.filter((_, n) => n !== k) });
const worse = (d, base) => d < 0 || d > base;

// 矢印が全部必要か（1 本抜くと遠くなる）、特殊矢印をふつうにすると解けないか
function check(st, base) {
  const needAll = st.arrows.every((_, k) => worse(solve(without(st, k)), base));
  const special = st.arrows.some((a) => a[3]);
  const needSpecial = !special || worse(solve(plain(st)), base);
  return { needAll, needSpecial };
}

if (process.argv[2] === 'gen') {
  let s = Number(process.argv[3] || 1) >>> 0;
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  const ri = (n) => Math.floor(rnd() * n);
  const want = (process.argv[4] || '3,5,7,9,11,12').split(',').map(Number);
  const found = {};
  // 目標の形 H を先に選び、その上を歩いて、曲がる・登る・降りるところに矢印を置く
  const byDepth = (d) => states.filter((x) => x.d === d);
  const pool = {};
  for (let t = 0; t < 30000 && want.some((w) => !found[w]); t++) {
    const w = want[ri(want.length)];
    if (found[w]) continue;
    pool[w] = pool[w] || byDepth(w);
    const H = pool[w][ri(pool[w].length)].h;
    let i = ri(4), j = ri(4), d = ri(4);
    const start = [i, j], dir = d;
    const arrows = [], seenC = new Set([i + ',' + j]);
    const len = 2 + ri(6);
    let ok = true;
    for (let n = 0; n < len && ok; n++) {
      const dirs = [0, 1, 2, 3].filter((e) => {
        const ni = i + CF.DI[e], nj = j + CF.DJ[e];
        return ni >= 0 && nj >= 0 && ni < 4 && nj < 4 && !seenC.has(ni + ',' + nj) && Math.abs(H[ni * 4 + nj] - H[i * 4 + j]) <= 1;
      });
      if (n === 0) { const q = i + CF.DI[d], r = j + CF.DJ[d]; if (!dirs.includes(d) || H[q * 4 + r] !== H[i * 4 + j]) { ok = false; break; } }
      else {
        if (!dirs.length) { ok = false; break; }
        const e = rnd() < 0.5 && dirs.includes(d) ? d : dirs[ri(dirs.length)];
        const ni = i + CF.DI[e], nj = j + CF.DJ[e];
        const df = H[ni * 4 + nj] - H[i * 4 + j];
        if (e !== d || df) arrows.push([i, j, e, df > 0 ? 1 : df < 0 ? 2 : 0]);
        d = e;
      }
      i += CF.DI[d]; j += CF.DJ[d]; seenC.add(i + ',' + j);
    }
    if (!ok || arrows.length < 1 || arrows.length > 4) continue;
    const goal = [i, j];
    if (arrows.some((a) => a[0] === goal[0] && a[1] === goal[1])) continue;
    const st = { start, dir, goal, arrows };
    const m = solve(st);
    if (process.env.DBG) console.log('cand', m, arrows.length);
    if (!want.includes(m) || (found[m] && found[m].arrows.length <= arrows.length)) continue;
    const c = check(st, m);
    if (process.env.DBG) console.log('chk', m, c.needAll, c.needSpecial);
    if (!c.needAll || (m > 3 && !arrows.some((a) => a[3]))) continue;
    found[m] = st;
    console.log(m, JSON.stringify(st));
  }
} else {
  CF.STAGES.forEach((st, n) => {
    const d = solve(st);
    const c = check(st, d);
    console.log(`ステージ${n + 1}: 最短 ${d} 手（best ${st.best}）${d === st.best ? '' : ' 不一致'} 全矢印必要=${c.needAll} 特殊をふつうに変えると最短 ${solve(plain(st))}`);
  });
}
