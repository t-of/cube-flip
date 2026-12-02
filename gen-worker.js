'use strict';

// 実験の画面の「作る」を、画面を止めずに動かす Web Worker。中身は gen.js の lab（node の tools/lab-test.mjs と同じ）。
importScripts('./logic.js', './gen.js');
const G = CFGen(CF);
onmessage = (e) => {
  // 答えのボタン: 面 st の始めから最短の手の列を求める（箱の大きさは st.size）
  if (e.data.solve) {
    const st = e.data.solve;
    CF.setSize(...st.size);
    postMessage({ moves: G.solveMoves(CF.init(st), 40) });
    return;
  }
  const { cfg, seed, limit } = e.data;
  postMessage(G.lab(cfg, seed, limit));
};
