// レシピの箱ごとの「できる率」と 1 分あたりの件数を手元で測る（開発用。1 スレッド）
//   node tools/rate.mjs <レシピ名> [箱ごとの秒数=15] [1 面の打ち切り秒=8] [箱 例 4x4x4（省くとレシピの箱すべて）]
// 全部の面に印（decoys: 'all'）のレシピなら、できた面で「見えているひし形の数＝印の数」も確かめる。環境変数 REP=N で近道の直しの回数（o.repairs、既定 30）を変える
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { pickConfig } from './mass.mjs';
const require = createRequire(import.meta.url);
const CF = require('../logic.js');
const G = require('../gen.js')(CF);
const R = JSON.parse(readFileSync(new URL('recipes.json', import.meta.url), 'utf8')).recipes[process.argv[2]];
const sec = Number(process.argv[3] || 15), cut = Number(process.argv[4] || 8) * 1000;
let seed = 12345;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
const ri = (n) => Math.floor(rnd() * n);
const nMarks = (st) => [st.start, st.goal].length + G.cnt(st) + (st.stars || []).length;
const only = process.argv[5];
for (const box of R.boxes) {
  if (only && box.join('x') !== only) continue;
  const R1 = { ...R, boxes: [box] };
  let tries = 0, made = 0, to = 0, bad = 0, U1 = 0;
  const t0 = Date.now(), ds = [];
  while (Date.now() - t0 < sec * 1000) {
    const c = pickConfig(R1, rnd, ri);
    CF.setSize(...box);
    tries++;
    G.setDeadline(Date.now() + cut);
    try {
      if (process.env.REP) c.o.repairs = Number(process.env.REP);
      const r = G.candidate(c.o, rnd, ri, c.w);
      if (r) {
        made++; ds.push(r.best); if (r.metrics.U === 1) U1++;
        if (c.o.decoys === 'all') { const s0 = CF.init(r.st); if (nMarks(r.st) !== G.faces(s0.h).length) bad++; }
      }
    } catch (e) { if (e === G.TIMEOUT) to++; else throw e; }
    G.setDeadline(0);
  }
  const min = (Date.now() - t0) / 60000;
  console.log(`${box.join('x')} 試行 ${tries} できた ${made}（率 ${(made / tries * 100).toFixed(2)}%・${(made / min).toFixed(1)} 件/分・U=1 ${U1}）打ち切り ${to} 面と印の数が合わない ${bad} 最短 ${ds.sort((a, b) => a - b).join(',')}`);
}
