// 実験の画面の「作る」を node で確かめる（開発用）。node tools/lab-test.mjs [回数]
// 箱ごとに数回作り、できた面が logic.js の探索で本当に最短手数で解けるかを調べる。
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const CF = require('../logic.js');
const G = require('../gen.js')(CF);
const n = Number(process.argv[2] || 3);
const base = { start: 'rand', turns: 2, walls: 1, pins: 0, stars: 0, springs: 0, rturns: 0, onces: 0, revisit: false, lo: 3, hi: 6 };
const cases = [
  { box: [3, 3, 3] },
  { box: [3, 3, 3], pins: 1, turns: 3, walls: 2, lo: 4, hi: 8 },
  { box: [3, 3, 3], stars: 1, turns: 3, walls: 2, lo: 4, hi: 8 },
  { box: [3, 3, 4], springs: 1 },
  { box: [3, 3, 3], onces: 1, revisit: true, turns: 3, walls: 1, lo: 2, hi: 5 },
  { box: [3, 3, 4], onces: 2, revisit: true, turns: 3, walls: 1, springs: 1, lo: 4, hi: 7 },
  { box: [3, 3, 4], balls: 2, goals: 'shared', turns: 3, walls: 1, lo: 3, hi: 5 },
  { box: [3, 3, 4], balls: 2, goals: 'color', turns: 3, walls: 1, springs: 1, lo: 3, hi: 5 },
  { box: [4, 4, 4], lo: 3, hi: 6 },
  { box: [4, 4, 4], start: 'cube', lo: 4, hi: 7 },
];
let bad = 0;
for (const c of cases) {
  const cfg = { ...base, ...c };
  for (let k = 0; k < n; k++) {
    const t0 = Date.now();
    const r = G.lab(cfg, 100 + k, 20000);
    const ms = Date.now() - t0;
    if (r.none) { console.log(cfg.box.join('x'), 'なし', r.tries, '回', ms, 'ms'); bad++; continue; }
    CF.setSize(...cfg.box);
    const d = G.solve(r.st, 20);
    const ok = d === r.best && r.metrics.d === d;
    if (!ok) bad++;
    console.log(cfg.box.join('x'), JSON.stringify({ ...c }), 'best', r.best, 'solve', d, 'states', r.metrics.states, '試行', r.tries, ms, 'ms', ok ? 'OK' : 'NG');
  }
}
if (bad) process.exitCode = 1;
