// 4×4×4 で印の多い面を作る（開発用。組「多」の素）。node tools/many.mjs
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const CF = require('../logic.js');
const G = require('../gen.js')(CF);
const base = { box: [4,4,4], start: 'rand', turns: 0, walls: 0, pins: 0, stars: 0, springs: 0, rturns: 0 };
const cases0 = [
  { turns: 5, walls: 4, lo: 3, hi: 4 },
  { turns: 5, walls: 4, springs: 1, lo: 4, hi: 5 },
  { turns: 5, walls: 4, rturns: 1, springs: 1, lo: 4, hi: 6 },
  { turns: 4, walls: 3, springs: 1, rturns: 1, stars: 1, lo: 4, hi: 6 },
  { turns: 6, walls: 4, springs: 1, rturns: 1, lo: 5, hi: 7 },
  { turns: 4, walls: 4, springs: 2, rturns: 2, lo: 5, hi: 7 },
  { turns: 6, walls: 5, springs: 1, rturns: 1, lo: 6, hi: 8 },
  { turns: 6, walls: 5, springs: 2, rturns: 1, lo: 6, hi: 9 },
];
const cases = [...cases0, { turns: 7, walls: 5, springs: 2, rturns: 2, lo: 6, hi: 10 }, { turns: 7, walls: 6, springs: 2, rturns: 2, lo: 7, hi: 11 } ];
const fmt = (v) => JSON.stringify(v).replace(/"/g, "'");
let seed = 7;
for (const c of cases) {
  let r;
  for (let k = 0; k < 4 && (!r || r.none); k++) r = G.lab({ ...base, ...c }, seed++, 60000);
  if (r.none) { console.error('NONE', JSON.stringify(c)); continue; }
  const st = r.st, n = G.cnt(st) + (st.stars || []).length;
  const keys = ['h0', 'pins', 'start', 'goal', 'turns', 'walls', 'springs', 'rturns', 'stars'].filter((k) => st[k] && (!Array.isArray(st[k]) || st[k].length));
  console.log('      { ' + keys.map((k) => `${k}: ${fmt(st[k])}`).join(', ') + `, best: ${r.best} },  // 印 ${n}`);
}
