# MacBook / Mac mini Workflow

このプロジェクトを MacBook と Mac mini の両方で触るときの基本ルールです。

## 結論

- コードの正本は GitHub。
- 本番反映は `git push` から Railway auto-deploy。
- 写真とサイト設定の正本は Turso / Cloudflare R2。
- `.env` は GitHub に入れず、各 Mac に同じ内容を置く。
- プロジェクトフォルダを iCloud Drive / Dropbox / Google Drive で丸ごと同期しない。

2台のMacを直接同期するのではなく、GitHub / Railway / Turso / R2 を中心にして、各Macがそこへ参加する形にします。

## 2台目の初回セットアップ

リポジトリは iCloud Drive などの同期フォルダの外に置きます。

```sh
mkdir -p ~/Projects
cd ~/Projects
git clone git@github.com:chi-aki-eguchi/eguchi-portfolio.git eguchi-portfolio-app
cd eguchi-portfolio-app
bun install
cp .env.template .env
```

HTTPS で clone する場合は、GitHub の repo 画面に出ている HTTPS URL を使います。

`.env` には Turso、R2、admin password などを入れます。値は 1Password / Bitwarden / iCloud キーチェーンの安全なメモなどで管理し、チャットや GitHub には貼らないでください。

もっと楽にするなら、`.env` の手入力を自動化できます。

- 1Password CLI: ローカル専用のテンプレートを作り、`op inject -i .env.op.template -o .env` で生成する。
- Railway CLI: Railway にログインしたMacで `railway variables --json` を使い、本番変数を確認する。

どちらの場合も、出力された値や secret 参照用テンプレートは秘密情報として扱います。`.env` や secret を含むテンプレートは commit しません。

既存の本番/共通DBにつなぐだけなら、2台目セットアップ時に `db:push` を実行する必要はありません。`db:push` はスキーマを変える作業をしたときだけ、意図して実行します。

動作確認:

```sh
cd packages/web
bun x tsc -b
bun run build
bun run dev
```

## 作業開始時

```sh
git status --short
git pull --rebase
bun install
bun run dev
```

`git status --short` で未コミット変更が出ているときは、pull 前に commit / stash / 破棄のどれにするか決めます。特に MacBook と Mac mini の両方で同じファイルを同時に触ると conflict になりやすいので、片方の作業を push してからもう片方で pull します。

## 作業終了時

```sh
cd packages/web
bun x tsc -b
bun run build
cd ../..
git status --short
git add <changed-files>
git commit -m "..."
git push
```

`main` への `git push` は Railway の本番 auto-deploy につながります。検証と push の進め方は `AGENTS.md`「検証とpush」が正本です。途中の作業や壊れている状態は `main` へ push せず、必要なら作業ブランチを使います。

## AI作業の引き継ぎ

- 共有したい恒久ルールは `AGENTS.md`、公開済みの状態と残っている課題は `task.md`、途中経過と次の一手は作業台帳の札に書く（`AGENTS.md`「文書と報告」）。
- `.codex/` や各AIの個人設定・記憶はそのMacだけのもの。もう1台へ自動では渡らない。
- Mac を切り替える前に、必要な差分と `task.md` を commit / push し、作業台帳の札を更新しておく。push していない変更は、もう1台では続けられない。

## Gemini（Antigravity）

Gemini は Google の Antigravity で動かす（2026-12-11 から）。コマンド版 `agy` とアプリ Antigravity があり、ログインは共通。どちらもこのリポジトリの `AGENTS.md` をそのまま読むので、Claude・Codex と同じ決まりで動く。担当は `AGENTS.md` の分担を見る。

各 Mac で一度だけ入れる。ほかの道具を更新しないよう `HOMEBREW_NO_AUTO_UPDATE=1` を付ける。

```sh
HOMEBREW_NO_AUTO_UPDATE=1 brew install --cask antigravity-cli antigravity
```

- `agy` の更新は `brew upgrade --cask antigravity-cli`（Homebrew で入れた `agy` は自分では更新しない）。アプリは自分で更新する。
- ログインは江口さん本人が、アプリか、リポジトリのフォルダで起動した `agy` で、Google AI Pro の Google アカウントを選んで行う。`agy` を初めてこのフォルダで起動すると、フォルダを信頼するかを聞かれる。
- 使えるモデルは `agy models`、残りの量は `agy usage`（どちらもログイン後）。Gemini 4 Neon は Google AI Pro の有料プランで使える。無料の試用では Gemini 4 Hydrogen だけ。上限は5時間ごとに戻り、週の上限もある。
- 上限を超えたあとに払って使い続ける「AI クレジット」は使わない（`useG1Credits` は既定の `false` のまま）。
- `~/.gemini/antigravity-cli/settings.json` に、`.env` を読ませない決まりと、`git push` を毎回確かめる決まりを置く。パスは、その Mac のリポジトリと worktree の絶対パスにする。

```json
{
  "permissions": {
    "ask": ["command(git push)"],
    "deny": ["read_file(/Users/<名前>/<リポジトリ>/.env)"]
  }
}
```

Claude や Codex から Gemini に相談するときは `scripts/ai/ask-gemini.sh` を使う。リポジトリのルートで `agy -p` を呼び、この実行の間だけファイルの書き込み・コマンド・外部サイトを禁止するので、Gemini は読んで答えるだけになる。

```sh
scripts/ai/ask-gemini.sh "$(cat 相談.md)" gemini-4-neon
```

送った文と、Gemini が読んだファイルは Google に渡る。秘密の値、人の個人情報、まだ出していない写真や依頼の中身は入れない。

## 避けること

- リポジトリ丸ごとの iCloud / Dropbox 同期。
- `.env`、APIキー、admin password の commit。
- `node_modules` や `dist` を手動で別Macへコピーすること。
- 片方のMacで未pushのまま、もう片方で同じ作業を進めること。
