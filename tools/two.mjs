// ボール 2 個の面を実験の生成から作る（開発用。組「2個」の素）。node tools/two.mjs [箱 3,3,4] [seed 始め] [回数]
// 各行の「避ける」は、衝突を許すともっと短く解ける面（衝突を避ける形を選ぶ面）。
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const CF = require('../logic.js');
const G = require('../gen.js')(CF);
const box = (process.argv[2] || '3,3,4').split(',').map(Number);
let seed = Number(process.argv[3] || 1);
const rounds = Number(process.argv[4] || 3);
const base = { box, start: 'rand', turns: 0, walls: 0, pins: 0, stars: 0, springs: 0, rturns: 0, balls: 2, avoid: !!process.env.AVOID };
const cases = [];
for (const goals of process.env.GOALS ? [process.env.GOALS] : ['shared', 'color']) {
  for (const [turns, walls, lo, hi, extra] of [[1, 1, 1, 2, {}], [2, 1, 2, 3, {}], [3, 1, 3, 4, {}], [3, 2, 3, 5, {}], [3, 1, 3, 5, { stars: 1 }], [3, 1, 3, 5, { springs: 1 }], [3, 2, 4, 6, { rturns: 1 }], [4, 2, 4, 7, {}]]) cases.push({ goals, turns, walls, lo, hi, ...extra });
}
const fmt = (v) => JSON.stringify(v).replace(/"/g, "'");
for (let r = 0; r < rounds; r++) {
  for (const c of cases) {
    const x = G.lab({ ...base, ...c }, seed++, Number(process.env.LIMIT || 4000));
    if (x.none) continue;
    CF.collide = false;
    const free = G.solve(x.st, x.best);
    CF.collide = true;
    const st = x.st;
    const keys = ['h0', 'pins', 'starts', 'goals', 'turns', 'walls', 'springs', 'rturns', 'stars'].filter((k) => st[k] && (!Array.isArray(st[k]) || st[k].length));
    console.log(`${c.goals === 'color' ? '色' : '共'} 避ける=${free !== x.best}(${free}→${x.best}) 解${x.metrics.W} U${x.metrics.U} | { ` + keys.map((k) => `${k}: ${fmt(st[k])}`).join(', ') + `, best: ${x.best} },`);
  }
}
