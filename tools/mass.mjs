// 候補の面を大量に作って、指標つきで cand/ に書き出す（開発用。選ぶのは別の仕事）。素の node だけで動く（?. ?? など新しい文法は使わない）。
//   node tools/mass.mjs <レシピ名|all> [--minutes N] [--count N] [--workers K] [--seed S]
//       tools/recipes.json のレシピで作る。時間（--minutes。all のときは全体を等分）か、新しい面の件数（--count、レシピごと）で止まる。
//       --workers の既定は環境変数 SLURM_NTASKS、なければ 8。止めても、もう一度動かすと続きから足す（同じ面は書かない）。
//   node tools/mass.mjs list                       レシピの一覧と、cand/ にある件数
//   node tools/mass.mjs merge [レシピ名|all]       cand/<レシピ>.jsonl と cand/<レシピ>.<ジョブ>.jsonl をまとめ、重複を省いて cand/merged/<レシピ>.jsonl に書く
//   node tools/mass.mjs check <ファイル> [件数]    面を数件選んで solve で best を確かめる（おとりの面は、おとりを抜いても同じ最短か・左右を入れ替えても同じかも）
// 書き出し: cand/<レシピ>.jsonl（手元）か cand/<レシピ>.<SLURM_JOB_ID>.jsonl（ジョブ。ジョブごとに別ファイルなので同時に回してよい）。1 面 1 行:
//   { r: レシピ名, key: 正規化したキー, stage: { size, …, best }（stages.json にそのまま入る形）, m: 指標 }
//   m: d W states U（最短で解ける形の数）guess（当てずっぽう率）near greedy rev steps（道の歩数）marks（印の数）decoys（おとりの数）decoyIdx（おとりの番号）road（道のマスの列）box start w
import { createRequire } from 'node:module';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { readFileSync, appendFileSync, existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { createHash } from 'node:crypto';

const require = createRequire(import.meta.url);
const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const CAND = join(ROOT, 'cand');
const RECIPES = JSON.parse(readFileSync(join(HERE, 'recipes.json'), 'utf8')).recipes;

// ---- 正規化したキー（重複を省く）。左右の入れ替え i↔j で同じになる面は同じキーにする ----
const FLIPD = (d) => d ^ 1;   // 向き 0..3（i+ j+ i- j-）は i↔j で 0↔1・2↔3
function mirrorStage(st) {
  const [A, B, C] = st.size;
  const P = (x) => [x[1], x[0], ...x.slice(2)];
  const out = Object.assign({}, st, { size: [B, A, C] });
  if (st.h0) { const h = new Array(A * B); for (let i = 0; i < A; i++) for (let j = 0; j < B; j++) h[j * A + i] = st.h0[i * B + j]; out.h0 = h; }
  if (st.pins) out.pins = st.pins.map(P);
  if (st.start) out.start = [st.start[1], st.start[0], FLIPD(st.start[2])];
  if (st.starts) out.starts = st.starts.map((x) => [x[1], x[0], FLIPD(x[2])]);
  if (st.goal) out.goal = P(st.goal);
  if (st.goals) out.goals = st.goals.map(P);
  if (st.turns) out.turns = st.turns.map((x) => [x[1], x[0], FLIPD(x[2])]);
  if (st.springs) out.springs = st.springs.map((x) => [x[1], x[0], FLIPD(x[2])]);
  if (st.rturns) out.rturns = st.rturns.map((x) => [x[1], x[0], x[2] === 'R' ? 'L' : 'R']);
  const wallMirror = (x) => [x[0] === 'p' ? 'c' : 'p', ...x.slice(1)];
  if (st.walls) out.walls = st.walls.map((x) => wallMirror(x.length > 4 ? x : [...x, x[0] === 'p' ? A : B]));
  if (st.stars) out.stars = st.stars.map((x) => (typeof x[0] === 'string' ? wallMirror(x.length > 3 ? x : [...x, x[0] === 'p' ? A : B]) : [x[1], x[0]]));
  return out;
}
function norm(st) {
  const [A, B, C] = st.size, O = st.once || {};
  const flag = (key) => (x, n) => JSON.stringify(x) + ((O[key] || []).indexOf(n) >= 0 ? '!' : '');
  const sorted = (key, list, fix) => (list || []).map((x, n) => flag(key)(fix ? fix(x) : x, n)).sort();
  const wallFix = (x) => (x.length > 4 ? x : [...x, x[0] === 'p' ? A : B]);
  const starFix = (x) => (typeof x[0] === 'string' && x.length <= 3 ? [...x, x[0] === 'p' ? A : B] : x);
  return JSON.stringify([
    st.size, st.h0 || new Array(A * B).fill(C), (st.pins || []).map((x) => JSON.stringify(x)).sort(),
    st.starts || [st.start], (st.goals || [st.goal]).map((x) => JSON.stringify(x)).sort(),
    sorted('turns', st.turns), sorted('springs', st.springs), sorted('rturns', st.rturns), sorted('walls', st.walls, wallFix),
    (st.stars || []).map((x) => JSON.stringify(starFix(x))).sort(),
  ]);
}
export function canonKey(st) {
  const a = norm(st), b = norm(mirrorStage(st));
  return createHash('sha1').update(a < b ? a : b).digest('hex').slice(0, 20);
}

// ---- 乱数 ----
function rng(seed) {
  let a = seed >>> 0;
  const rnd = () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  return { rnd, ri: (n) => Math.floor(rnd() * n) };
}

// ---- 1 つの候補の設定を、レシピから決める ----
const KINDS = ['pins', 'stars', 'springs', 'rturns', 'onces'];
export function pickConfig(R, rnd, ri) {
  const rr = (v, d) => (v == null ? d : Array.isArray(v) ? v[0] + ri(v[1] - v[0] + 1) : v);
  const box = R.boxes[ri(R.boxes.length)];
  const start = R.start === 'both' ? (ri(2) ? 'rand' : 'cube') : R.start || 'rand';
  const wr = (R.wBy && R.wBy[box.join('x')]) || R.w;
  const w = rr(wr);
  const cnt = {};
  const chosen = new Set(KINDS);
  if (R.combo) {
    const pool = R.combo.of.slice(), n = Math.min(rr(R.combo.pick), pool.length);
    chosen.clear();
    while (chosen.size < n) chosen.add(pool.splice(ri(pool.length), 1)[0]);
  }
  for (const k of KINDS) cnt[k] = chosen.has(k) ? rr((R.counts || {})[k], 0) : 0;
  const minT = rr(R.minT, 0);
  const nMarks = minT + cnt.springs + cnt.rturns + cnt.onces;
  const o = {
    rand: start === 'rand', nPins: cnt.pins, wantSprings: cnt.springs, wantR: cnt.rturns, minT, noWall: false,
    nStars: cnt.stars, starWall: false, minM: 0, maxM: R.maxM || 99, nOnce: cnt.onces, revisit: !!R.revisit || cnt.onces > 0,
    jump2: typeof R.jump2 === 'number' ? rnd() < R.jump2 : !!R.jump2, lenSpan: rr(R.lenSpan, Math.max(6, nMarks + 3)),
    mono: R.mono != null ? !!R.mono : w > 10, uniq: !!R.uniq,
  };
  if (R.decoys != null) {
    o.decoys = R.decoys === 'full' || R.decoys === 'all' ? R.decoys : rr(R.decoys);
    if (R.pathStar) o.pathStar = R.pathStar;
    if (R.decoyKinds) o.decoyKinds = R.decoyKinds;
    if (R.decoyWalls != null) o.decoyWalls = rr(R.decoyWalls);
    if (R.decoyOnce) o.decoyOnce = R.decoyOnce;
  }
  if (R.balls === 2) {
    o.balls = 2; o.avoid = !!R.avoid;
    o.colored = R.goals === 'color' || (R.goals === 'mix' && ri(2) === 1);
  }
  return { box, start, w, o };
}

// ---- 作業（ワーカー）----
function worker() {
  const { recipe, seed, endAt, perMs, stopFlag } = workerData;
  const R = RECIPES[recipe];
  const CF = require(join(ROOT, 'logic.js'));
  const G = require(join(ROOT, 'gen.js'))(CF);
  const { rnd, ri } = rng(seed);
  const stop = new Int32Array(stopFlag);
  let tries = 0, made = 0, timeouts = 0, errors = 0, lastPost = Date.now();
  const post = () => { parentPost({ type: 'stat', tries, made, timeouts, errors }); lastPost = Date.now(); };
  const parentPost = (m) => parentPort.postMessage(m);
  while (Date.now() < endAt && !Atomics.load(stop, 0)) {
    const c = pickConfig(R, rnd, ri);
    CF.setSize(c.box[0], c.box[1], c.box[2]);
    tries++;
    G.setDeadline(Date.now() + (R.timeoutMs || perMs));
    try {
      const r = G.candidate(c.o, rnd, ri, c.w);
      if (r) {
        made++;
        const st = r.st, mt = r.metrics;
        const stage = Object.assign({ size: c.box }, st, { best: r.best });
        const dIdx = r.decoys || {};
        const nDec = Object.keys(dIdx).reduce((s, k) => s + dIdx[k].length, 0);
        const m = {
          d: mt.d, W: mt.W, states: mt.states, U: mt.U, guess: Math.round(mt.guess * 1e5) / 1e5, near: mt.near, greedy: mt.greedy, rev: mt.rev,
          steps: mt.steps, marks: G.cnt(st) + (st.stars || []).length, decoys: nDec, decoyIdx: nDec ? dIdx : undefined, road: mt.road,
          box: c.box.join('x'), start: c.start, w: c.w,
        };
        parentPost({ type: 'cand', rec: { r: recipe, key: canonKey(stage), stage, m } });
      }
    } catch (e) {
      if (e === G.TIMEOUT) timeouts++;
      else { errors++; if (errors <= 3) parentPost({ type: 'err', msg: String(e && e.stack || e).split('\n').slice(0, 3).join(' | ') }); }
    }
    G.setDeadline(0);
    if (Date.now() - lastPost > 2000) post();
  }
  post();
  parentPost({ type: 'done' });
}

// ---- 親 ----
const shardPath = (recipe) => join(CAND, recipe + (process.env.SLURM_JOB_ID ? '.' + process.env.SLURM_JOB_ID : '') + '.jsonl');
const shardsOf = (recipe) => (existsSync(CAND) ? readdirSync(CAND).filter((f) => f === recipe + '.jsonl' || (f.startsWith(recipe + '.') && f.endsWith('.jsonl') && !f.slice(recipe.length + 1, -6).includes('.') && /^[0-9A-Za-z_]+$/.test(f.slice(recipe.length + 1, -6)))) : []).map((f) => join(CAND, f));
function readRecs(file) {
  const out = [];
  for (const line of readFileSync(file, 'utf8').split('\n')) { if (!line) continue; try { out.push(JSON.parse(line)); } catch (e) { /* 書きかけの最後の行 */ } }
  return out;
}

function runRecipe(recipe, ms, opts) {
  return new Promise((resolve) => {
    mkdirSync(CAND, { recursive: true });
    const seen = new Set();
    for (const f of shardsOf(recipe)) for (const r of readRecs(f)) seen.add(r.key || canonKey(r.stage));
    const before = seen.size;
    const file = shardPath(recipe);
    const t0 = Date.now(), endAt = t0 + ms;
    const stopFlag = new SharedArrayBuffer(4), stop = new Int32Array(stopFlag);
    let fresh = 0, dup = 0, finished = 0;
    const stats = new Array(opts.workers).fill(null).map(() => ({ tries: 0, made: 0, timeouts: 0, errors: 0 }));
    const kinds = {};
    const ws = [];
    const line = () => {
      const t = stats.reduce((a, s) => ({ tries: a.tries + s.tries, made: a.made + s.made, timeouts: a.timeouts + s.timeouts, errors: a.errors + s.errors }), { tries: 0, made: 0, timeouts: 0, errors: 0 });
      const min = (Date.now() - t0) / 60000;
      console.log(`[${recipe}] ${Math.round(min * 60)}秒 新 ${fresh}（重複 ${dup}）合計 ${seen.size} ・${min > 0 ? (fresh / min).toFixed(1) : '-'} 件/分 ・試行 ${t.tries} 打ち切り ${t.timeouts} 失敗 ${t.errors}`);
    };
    const tm = setInterval(line, 15000);
    for (let k = 0; k < opts.workers; k++) {
      const w = new Worker(fileURLToPath(import.meta.url), { workerData: { recipe, seed: (opts.seed + k * 7919 + Math.floor(Date.now() / 1000) * 31 + process.pid) >>> 0, endAt, perMs: 30000, stopFlag } });
      ws.push(w);
      w.on('message', (m) => {
        if (m.type === 'cand') {
          if (seen.has(m.rec.key)) { dup++; return; }
          seen.add(m.rec.key); fresh++;
          appendFileSync(file, JSON.stringify(m.rec) + '\n');
          if (opts.count && fresh >= opts.count) Atomics.store(stop, 0, 1);
        } else if (m.type === 'stat') stats[k] = m;
        else if (m.type === 'err') console.log('エラー', m.msg);
        else if (m.type === 'done') { if (++finished === opts.workers) { clearInterval(tm); line(); console.log(`[${recipe}] おわり。新しく ${fresh} 件（前から ${before} 件）→ ${file}`); resolve({ recipe, fresh, minutes: (Date.now() - t0) / 60000 }); } }
      });
      w.on('error', (e) => { console.log('ワーカーの異常', e && e.message); if (++finished === opts.workers) { clearInterval(tm); resolve({ recipe, fresh, minutes: (Date.now() - t0) / 60000 }); } });
    }
  });
}

function merge(names) {
  const outDir = join(CAND, 'merged');
  mkdirSync(outDir, { recursive: true });
  for (const name of names) {
    const seen = new Set(), lines = [];
    let all = 0;
    for (const f of shardsOf(name)) for (const r of readRecs(f)) { all++; const k = r.key || canonKey(r.stage); if (seen.has(k)) continue; seen.add(k); r.key = k; lines.push(JSON.stringify(r)); }
    if (!all) continue;
    writeFileSync(join(outDir, name + '.jsonl'), lines.join('\n') + '\n');
    console.log(`${name}: ${all} 行 → 重複を省いて ${lines.length} 件 → cand/merged/${name}.jsonl`);
  }
}

function check(file, n) {
  const CF = require(join(ROOT, 'logic.js'));
  const G = require(join(ROOT, 'gen.js'))(CF);
  const recs = readRecs(file);
  const pickN = Math.min(n, recs.length), step = recs.length / pickN;
  let bad = 0;
  for (let q = 0; q < pickN; q++) {
    const r = recs[Math.floor(q * step)], st = r.stage;
    CF.setSize(...st.size);
    const msg = [];
    const d = G.solve(st, st.best + 2);
    if (d !== st.best) msg.push(`solve ${d} ≠ best ${st.best}`);
    if (r.m.decoyIdx) {
      // おとりを抜いても、最短が同じ（おとりで近道ができていない）
      let free = st;
      for (const key of Object.keys(r.m.decoyIdx)) for (const idx of r.m.decoyIdx[key].slice().sort((a, b) => b - a)) free = G.dropAt(free, key, idx);
      const df = G.solve(free, st.best + 2);
      if (df !== st.best) msg.push(`おとりを抜くと ${df}（best ${st.best}）`);
      if (!(r.m.decoys > 0)) msg.push('おとりの数が 0');
    }
    const mir = mirrorStage(st);
    CF.setSize(...mir.size);
    if (G.solve(mir, st.best + 2) !== st.best) msg.push('左右を入れ替えると最短が変わる');
    if (canonKey(mir) !== canonKey(st)) msg.push('左右を入れ替えるとキーが変わる');
    if (msg.length) bad++;
    console.log(`${r.r} ${r.m.box} ${r.m.start} best ${st.best} U ${r.m.U} 印 ${r.m.marks} おとり ${r.m.decoys} ${msg.length ? 'NG ' + msg.join(' / ') : 'OK'}`);
  }
  if (bad) process.exitCode = 1;
}

async function main() {
  const args = process.argv.slice(2);
  const cmd = args[0];
  const flag = (name, d) => { const i = args.indexOf('--' + name); return i >= 0 ? Number(args[i + 1]) : d; };
  if (!cmd || cmd === 'help') { console.log('node tools/mass.mjs <レシピ名|all> [--minutes N] [--count N] [--workers K] [--seed S] | list | merge [レシピ|all] | check <ファイル> [件数]'); return; }
  if (cmd === 'list') {
    for (const [k, R] of Object.entries(RECIPES)) console.log(k.padEnd(11), String(shardsOf(k).reduce((s, f) => s + readRecs(f).length, 0)).padStart(7), R.desc);
    return;
  }
  if (cmd === 'merge') { merge(args[1] && args[1] !== 'all' ? [args[1]] : Object.keys(RECIPES)); return; }
  if (cmd === 'check') { check(args[1], Number(args[2] || 6)); return; }
  const names = cmd === 'all' ? Object.keys(RECIPES) : [cmd];
  for (const n of names) if (!RECIPES[n]) { console.error('レシピがない:', n, '（', Object.keys(RECIPES).join(' '), '）'); process.exitCode = 1; return; }
  const workers = flag('workers', Number(process.env.SLURM_NTASKS) || 8);
  const minutes = flag('minutes', 1), count = flag('count', 0), seed = flag('seed', 1);
  console.log(`ワーカー ${workers} 個・${cmd === 'all' ? `全体 ${minutes} 分を ${names.length} 個のレシピで等分` : `${minutes} 分`}${count ? `・新しい面が ${count} 件で止める` : ''}`);
  const res = [];
  for (const n of names) res.push(await runRecipe(n, (minutes * 60000) / names.length, { workers, count, seed }));
  if (names.length > 1) for (const r of res) console.log(r.recipe.padEnd(11), String(r.fresh).padStart(6), '件', (r.fresh / r.minutes).toFixed(1), '件/分');
}

// select.mjs などから canonKey を読むときは、何も動かさない
if (!isMainThread) worker();
else if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) main();
