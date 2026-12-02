#!/bin/bash
# 候補の面を大量に作る（tools/mass.mjs）。止まったら同じコマンドで続きから足す。
# usage: cd cube-flip && sbatch -p DEF -n 64 -t <時間 例 02:00:00> jobs/job_mass.sh <レシピ名|all> <分>
#   例: sbatch -p DEF -n 64 -t 01:10:00 jobs/job_mass.sh hard 60       激ムズを 60 分
#       sbatch -p DEF -n 64 -t 00:40:00 jobs/job_mass.sh all 30        全レシピを 30 分で等分
# 結果: cand/<レシピ>.<ジョブ id>.jsonl（ジョブごとに別ファイル。同時に何本投げてもぶつからない）。あとで node tools/mass.mjs merge で重複を省く。
#SBATCH -J mass
#SBATCH -p DEF
#SBATCH -N 1
#SBATCH -n 64
#SBATCH -o logs/%x-%j.out
#SBATCH -e logs/%x-%j.out
recipe=${1:-basic}; min=${2:-30}
cd "$SLURM_SUBMIT_DIR"
export PATH=$PATH:$HOME/opt/node/bin
set -eo pipefail   # 確かめが失敗したらそこで止める
mkdir -p logs cand
echo "$(date) start $recipe ${min}分 NTASKS=${SLURM_NTASKS:-?} node=$(node -v)"
# 既知の値の確かめ（ここが通らないと作らない）
node tools/stages.mjs check
node tools/solve.mjs > /dev/null   # 全面の最短・指標が best と合うか（合わなければ終了コード 1）
node tools/lab-test.mjs 1 > /dev/null
node tools/mass.mjs "$recipe" --minutes 0.2 --count 3 --workers 2 --seed 9 > /dev/null   # 作る道具そのものも動くか（できた数件はそのまま残る）
node tools/mass.mjs "$recipe" --minutes "$min" --workers "${SLURM_NTASKS:-8}" --seed "${SLURM_JOB_ID:-1}"
echo "$(date) done"; ls -l cand | tail -20
