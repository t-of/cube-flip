// 最短手数の探索（開発用。アプリ本体からは読まない）。
//   node tools/solve.mjs           ステージの最短手数を出す
//   node tools/solve.mjs gen SEED  候補を探して stages の素を出す
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const CF = require('../logic.js');

function solve(st, limit = 12) {
  if (CF.walk(st.h, st).ok) return 0;
  let seen = new Set([st.h.join('')]);
  let front = [st.h];
  for (let d = 1; d <= limit; d++) {
    const next = [];
    for (const h of front) {
      for (const m of CF.moves(h)) {
        const g = CF.apply(h, m);
        const k = g.join('');
        if (seen.has(k)) continue;
        seen.add(k);
        if (CF.walk(g, st).ok) return d;
        next.push(g);
      }
    }
    front = next;
  }
  return -1;
}

if (process.argv[2] === 'gen') {
  let s = Number(process.argv[3] || 1) >>> 0;
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  const ri = (n) => Math.floor(rnd() * n);
  const want = (process.argv[4] || '1,2,4,5,6').split(',').map(Number);
  const found = {};
  for (let t = 0; t < 4000 && want.some((w) => !found[w]); t++) {
    let h = new Array(16).fill(2);
    for (let k = 0; k < 14; k++) { const ms = CF.moves(h); h = CF.apply(h, ms[ri(ms.length)]); }
    const arrows = [];
    const na = 1 + ri(3);
    for (let a = 0; a < na; a++) arrows.push([ri(4), ri(4), ri(4)]);
    const st = { h, start: [ri(4), ri(4)], dir: ri(4), goal: [ri(4), ri(4)], arrows };
    if (st.start.join() === st.goal.join()) continue;
    if (arrows.some((a) => a[0] === st.start[0] && a[1] === st.start[1] || a[0] === st.goal[0] && a[1] === st.goal[1])) continue;
    if (new Set(arrows.map((a) => a[0] + ',' + a[1])).size !== arrows.length) continue;
    const d = solve(st, 6);
    if (want.includes(d) && !found[d]) { found[d] = st; console.log(d, JSON.stringify(st)); }
  }
} else {
  CF.STAGES.forEach((st, n) => console.log(`ステージ${n + 1}: 最短 ${solve(st)} 手（best ${st.best}）`));
}
