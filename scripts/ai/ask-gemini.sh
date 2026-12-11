#!/bin/sh
# Gemini（Antigravity CLI の agy）に、読むだけの約束で相談する。
#
# 使い方:
#   scripts/ai/ask-gemini.sh "相談の文" [モデル]
#   scripts/ai/ask-gemini.sh "$(cat 相談.md)" gemini-4-neon
# 使えるモデルは `agy models`、残りの量は `agy usage`（どちらもログイン後）。
#
# - リポジトリのルートで動かすので、Gemini は AGENTS.md を読んだうえで答える。
# - この実行の間だけ、ファイルの書き込み・コマンドの実行・外部サイト・MCP を禁止する（--settings は保存されない）。
#   --settings の permissions がユーザー設定の permissions と置き換わっても困らないよう、.env を読ませない決まりもここに書く。
# - 送った文と Gemini が読んだファイルは Google に渡る。秘密の値、人の個人情報、まだ出していない写真や依頼の中身は入れない。
set -eu

prompt="${1:?相談の文を1つ目の引数に渡す}"
model="${2:-}"

root="$(git rev-parse --show-toplevel)"
cd "$root"

# ログインしていないと、agy -p はログイン画面の URL を出したまま待ち続ける（1.5.25 で確認）。先に確かめて止める。
if ! agy usage < /dev/null > /dev/null 2>&1; then
  echo "Gemini（agy）にログインしていない。江口さんが、リポジトリのフォルダで agy を起動してログインする。" >&2
  exit 1
fi

settings=$(printf '{"agentMode":"","permissions":{"deny":["write_file(*)","command(*)","read_url(*)","execute_url(*)","download_url(*)","mcp(*)","read_file(%s/.env)","read_file(%s/packages/web/.env)"]}}' "$root" "$root")

set -- -p "$prompt" --output-format text --print-timeout 900s --settings "$settings"
if [ -n "$model" ]; then
  set -- "$@" --model "$model"
fi

exec agy "$@"
