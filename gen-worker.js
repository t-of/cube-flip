'use strict';

// 実験の画面の「作る」を、画面を止めずに動かす Web Worker。中身は gen.js の lab（node の tools/lab-test.mjs と同じ）。
importScripts('./logic.js', './gen.js');
const G = CFGen(CF);
onmessage = (e) => {
  const { cfg, seed, limit } = e.data;
  postMessage(G.lab(cfg, seed, limit));
};
