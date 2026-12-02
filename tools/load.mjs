// node の道具用。logic.js を読み、stages.json を CF.SETS に入れて返す。
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
const require = createRequire(import.meta.url);
export const STAGES_FILE = new URL('../stages.json', import.meta.url);
export const readStages = () => JSON.parse(readFileSync(STAGES_FILE, 'utf8'));
export function loadCF() {
  const CF = require('../logic.js');
  CF.loadStages(readStages());
  return CF;
}
