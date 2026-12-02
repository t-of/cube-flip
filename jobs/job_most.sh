#!/bin/bash
# 印が多く、どの印を 1 つ抜いても解けない面を探す（tools/most.mjs。章「極」の素）。
# usage: cd cube-flip && sbatch -p DEF -n 64 -t <時間 例 01:10:00> jobs/job_most.sh <分> [箱 例 3x4x4,4x4x4] [残す印の数の下限]
#   例: sbatch -p DEF -n 64 -t 01:10:00 jobs/job_most.sh 60 3x4x4,4x4x4 22
# 結果: cand/most.<ジョブ id>.jsonl（1 行 { n, check, stage }。n の大きい順に見て、tools/stages.mjs add ch11 で足す）
#SBATCH -J most
#SBATCH -p DEF
#SBATCH -N 1
#SBATCH -n 64
#SBATCH -o logs/%x-%j.out
#SBATCH -e logs/%x-%j.out
min=${1:-30}; boxes=${2:-3x4x4,4x4x4}; keep=${3:-22}
cd "$SLURM_SUBMIT_DIR"
export PATH=$PATH:$HOME/opt/node/bin
set -eo pipefail
mkdir -p logs cand
echo "$(date) start most ${min}分 箱 $boxes 下限 $keep NTASKS=${SLURM_NTASKS:-?} node=$(node -v)"
node tools/stages.mjs check
node tools/most.mjs --minutes "$min" --workers "${SLURM_NTASKS:-8}" --seed "${SLURM_JOB_ID:-1}" --boxes "$boxes" --keep "$keep" --nodes 30000
echo "$(date) done"
