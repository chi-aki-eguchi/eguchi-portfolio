import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  isEnglishLabel,
  isEnglishProse,
  linesFromEnd,
  onCompact,
  onStop,
  onTool,
  turnTexts,
  visibleToolText,
} from "./reply-language.mjs";

const SCRIPT = resolve(dirname(fileURLToPath(import.meta.url)), "reply-language.mjs");

const EN_REPORT =
  "I've reviewed every screen of the draft, fixed what I found, and it's now live. Only you can see it; the public site looks the same.";
const JA_REPORT =
  "下書きを全部の画面で見直し、見つけた所を直して本番に出しました。見えるのは江口さんだけで、公開中のサイトは変わりません。" +
  "Chromium と WebKit で確かめ、build 9d2aa7d5 を本番で見ました。smoke の public-site も通っています。";

// 記録（JSONL）の一行ずつ
const prompt = (text) => JSON.stringify({ type: "user", isSidechain: false, message: { role: "user", content: text } });
const said = (text, extra = {}) =>
  JSON.stringify({ type: "assistant", isSidechain: false, ...extra, message: { role: "assistant", content: [{ type: "text", text }] } });
const thought = (thinking) =>
  JSON.stringify({
    type: "assistant",
    isSidechain: false,
    message: { role: "assistant", content: [{ type: "thinking", thinking, signature: "署名" }] },
  });
const called = (name, input = {}) =>
  JSON.stringify({ type: "assistant", isSidechain: false, message: { role: "assistant", content: [{ type: "tool_use", id: "t", name, input }] } });
const result = () =>
  JSON.stringify({ type: "user", isSidechain: false, message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t", content: "ok" }] } });
const fromEnd = (lines) => () => lines.slice().reverse();

test("英語の報告は英語、用語やコミット番号の混ざる日本語の報告は日本語と見る", () => {
  assert.equal(isEnglishProse(EN_REPORT), true);
  assert.equal(isEnglishProse(JA_REPORT), false);
});

test("日本語を引いた短い英語の一言も英語と見る", () => {
  assert.equal(isEnglishProse("「戻る」 returned to the same spread in the book. Next: the contents page."), true);
  assert.equal(isEnglishProse('I\'ll press "大きく" and count how many frames are showing.'), true);
  assert.equal(isEnglishProse("Now the CSS."), true);
});

test("日本語の文に英語の題が少し混ざる程度では止めない", () => {
  const text =
    "英語の本の題は “The Book of Light” にする案と、“Light is here” にする案があります。" +
    "どちらも短く、写真集の題として読みやすい。日本語の題と並べたときの釣り合いも見て決めます。";
  assert.equal(isEnglishProse(text), false);
  assert.equal(isEnglishProse("OK"), false);
  assert.equal(isEnglishProse("了解です。"), false);
});

test("コード・引用・URL・パスの英語は数えない", () => {
  assert.equal(isEnglishProse("次を走らせます。\n```bash\nbun run check && echo the build is done for you\n```"), false);
  assert.equal(isEnglishProse("`git push origin main` を送ります。"), false);
  assert.equal(isEnglishProse("> The quick brown fox jumps over the lazy dog, and it is fine.\n\n英語の本の案です。"), false);
  assert.equal(isEnglishProse("https://example.com/this/is/the/page を開きました。"), false);
});

test("短い説明は、日本語の字が無く2語以上なら英語と見る", () => {
  assert.equal(isEnglishLabel("Show working tree status"), true);
  assert.equal(isEnglishLabel("作業ツリーの状態を見る"), false);
  assert.equal(isEnglishLabel("Chromium と WebKit で撮る"), false);
  assert.equal(isEnglishLabel("build"), false);
});

test("画面に出る説明・題・質問だけを拾う", () => {
  assert.deepEqual(visibleToolText("Bash", { command: "git status", description: "状態を見る" }), ["状態を見る"]);
  assert.deepEqual(visibleToolText("SendUserFile", { files: ["a.png"], caption: "前と後" }), ["前と後"]);
  assert.deepEqual(visibleToolText("mcp__ccd_session__mark_chapter", { title: "題", summary: "要約" }), ["題", "要約"]);
  assert.deepEqual(visibleToolText("AskUserQuestion", { questions: [{ question: "どちらにしますか？" }] }), ["どちらにしますか？"]);
  assert.deepEqual(visibleToolText("Read", { file_path: "/a/b" }), []);
  assert.deepEqual(visibleToolText("Bash", { command: "ls" }), []);
});

test("この回の返答の文：最後の発言より後だけを集め、ツールの結果では区切らない", () => {
  const lines = [
    prompt("前の発言"),
    said("Earlier English text that belongs to the previous turn."),
    prompt("今の発言"),
    said("一言目"),
    called("Bash", { description: "見る" }),
    result(),
    said("二言目"),
  ];
  assert.deepEqual(turnTexts(fromEnd(lines)()), [
    { kind: "reply", text: "一言目" },
    { kind: "reply", text: "二言目" },
  ]);
});

test("この回の返答の文：圧縮の要約の行は区切りにせず、その前の文も見る", () => {
  const summary = JSON.stringify({
    type: "user",
    isSidechain: false,
    isCompactSummary: true,
    isVisibleInTranscriptOnly: true,
    message: { role: "user", content: "This session is being continued from a previous conversation." },
  });
  const lines = [prompt("今の発言"), said("Put back to the original size, all frames showing."), summary, said("日本語の報告")];
  assert.deepEqual(
    turnTexts(fromEnd(lines)()).map((s) => s.text),
    ["Put back to the original size, all frames showing.", "日本語の報告"],
  );
});

test("この回の返答の文：サイドチェーン・仕組みの知らせ・API の写しは見ない", () => {
  const blob = JSON.stringify({ type: "api-request-blob", message: { role: "assistant", content: [{ type: "text", text: EN_REPORT }] } });
  const lines = [
    prompt("今の発言"),
    said("Subagent text in English is not shown to the owner here.", { isSidechain: true }),
    said("You've hit your limit and it resets soon.", { isApiErrorMessage: true }),
    blob,
    said("日本語の報告"),
  ];
  assert.deepEqual(turnTexts(fromEnd(lines)()), [{ kind: "reply", text: "日本語の報告" }]);
});

test("この回の返答の文：画面に出る考える過程の要約も見て、暗号化された考え（中身が空）は見ない", () => {
  const lines = [
    prompt("今の発言"),
    thought(""),
    thought("I confirmed in production that the arrow key moves one spread."),
    called("Bash"),
    result(),
    said("日本語の報告"),
  ];
  assert.deepEqual(turnTexts(fromEnd(lines)()), [
    { kind: "thought", text: "I confirmed in production that the arrow key moves one spread." },
    { kind: "reply", text: "日本語の報告" },
  ]);
});

test("記録を末尾から読む：小さく区切って読んでも、多バイトの字を壊さず逆順に返す", () => {
  const dir = mkdtempSync(join(tmpdir(), "reply-language-"));
  try {
    const path = join(dir, "t.jsonl");
    writeFileSync(path, "一行目の日本語\n\nsecond line\n三行目（改行で終わらない）");
    assert.deepEqual([...linesFromEnd(path, 1024, 7)], ["三行目（改行で終わらない）", "second line", "一行目の日本語"]);
    // 「前の行」(9 バイト) + 改行、「読める範囲の最後」(24 バイト) + 改行。読む上限で途中が切れた行は出さない。
    writeFileSync(path, "前の行\n読める範囲の最後\n");
    assert.deepEqual([...linesFromEnd(path, 30, 4)], ["読める範囲の最後"]);
    assert.deepEqual([...linesFromEnd(path, 20, 4)], []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Stop：英語の文があるターンは止め、日本語だけなら通し、書き直しは止め続けない", () => {
  const english = [prompt("今の発言"), said("確かめます。"), called("Bash"), result(), said(EN_REPORT)];
  const stopped = onStop({ transcript_path: "記録" }, fromEnd(english));
  assert.equal(stopped?.decision, "block");
  assert.match(stopped.reason, /I've reviewed every screen/);
  assert.match(stopped.reason, /日本語で書き直して/);
  assert.equal(onStop({ transcript_path: "記録" }, fromEnd([prompt("今の発言"), said(JA_REPORT)])), null);
  assert.equal(onStop({ transcript_path: "記録", stop_hook_active: true }, fromEnd(english)), null);
  const englishThought = [prompt("今の発言"), thought("Production also checks out, so I'll write it up now."), said(JA_REPORT)];
  const thoughtStopped = onStop({ transcript_path: "記録" }, fromEnd(englishThought));
  assert.equal(thoughtStopped?.decision, "block");
  assert.match(thoughtStopped.reason, /考える過程に英語/);
  assert.match(thoughtStopped.reason, /書き直さなくてよい/);
  assert.equal(onStop({ last_assistant_message: EN_REPORT })?.decision, "block");
  assert.equal(onStop({}), null);
});

test("PreToolUse：画面に出る説明が英語なら止め、日本語なら通す", () => {
  const out = onTool({ tool_name: "Bash", tool_input: { command: "ls", description: "List the files" } });
  assert.equal(out?.hookSpecificOutput.permissionDecision, "deny");
  assert.match(out.hookSpecificOutput.permissionDecisionReason, /List the files/);
  assert.equal(onTool({ tool_name: "Bash", tool_input: { command: "ls", description: "一覧を見る" } }), null);
  assert.equal(onTool({ tool_name: "Read", tool_input: { file_path: "/a" } }), null);
  assert.equal(onTool({}), null);
});

test("圧縮のあと：日本語の決まりを差し込む", () => {
  const out = onCompact();
  assert.equal(out.hookSpecificOutput.hookEventName, "SessionStart");
  assert.match(out.hookSpecificOutput.additionalContext, /すべて日本語で書く/);
});

test("コマンドとして：止めるときだけ JSON を出し、壊れた入力では何も出さない", () => {
  const dir = mkdtempSync(join(tmpdir(), "reply-language-"));
  try {
    const path = join(dir, "t.jsonl");
    writeFileSync(path, `${[prompt("今の発言"), said(EN_REPORT)].join("\n")}\n`);
    const run = (mode, input) => execFileSync(process.execPath, [SCRIPT, mode], { input }).toString();
    assert.equal(JSON.parse(run("stop", JSON.stringify({ transcript_path: path }))).decision, "block");
    writeFileSync(path, `${[prompt("今の発言"), said(JA_REPORT)].join("\n")}\n`);
    assert.equal(run("stop", JSON.stringify({ transcript_path: path })), "");
    assert.equal(run("stop", "{ 壊れた入力"), "");
    assert.equal(run("stop", JSON.stringify({ transcript_path: join(dir, "無い.jsonl") })), "");
    assert.equal(run("unknown", "{}"), "");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
