#!/usr/bin/env node
/**
 * Claude Code のフック：江口さんの目に入る文が英語になっていないかを、仕組みで確かめる。
 *
 * CLAUDE.md の冒頭「江口さんの目に入る文は、すべて日本語で書く」は、Claude が読んで守る決まりなので、
 * 英語のシステムの文やスキルの本文に引っ張られると外れる。2026-12-11 に2回（/fast のあと・圧縮のあと）、
 * 2026-12-12 に3回目（圧縮の前の作業中から英語に流れ、圧縮のあとの報告が丸ごと英語）が起きた。
 * 言葉の設定（~/.claude/settings.json の language）と CLAUDE.md の決まりだけでは防げなかったので、
 * `.claude/settings.json` のフックから呼び、ハーネスの側で止める。
 *
 *   stop     Stop。この回に画面に出た文（一言・考える過程の要約・報告）を一つずつ見て、英語の文があれば止める。
 *            返答なら日本語で書き直させ、考える過程だけなら次から日本語で考えるよう伝える。
 *   tool     PreToolUse。Bash の説明・章の題・ファイルに添える説明・質問の文が英語なら、呼び出しを止める。
 *   compact  SessionStart（compact）。圧縮のあとの文脈に、日本語の決まりを差し込む。
 *
 * 英語かどうかは「英語の文にだけ出る機能語（the・and・is・I'll など）」で見る。日本語の文に混ざる
 * 用語（Chromium・build・Film など）や、コード・URL・パス・引用（>）は数えない。
 * 読めない入力・壊れた記録では何もせずに通す（止めすぎて作業が進まないほうが害が大きい）。
 * 一度止めたあとの書き直し（stop_hook_active）も通し、止め続けて抜けられなくなるのを防ぐ。
 *
 *   node scripts/ai/reply-language.mjs stop < フックの入力.json
 */
import { closeSync, fstatSync, openSync, readFileSync, readSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** 英語の文で多く現れ、日本語の文に混ざる用語には現れない語（小文字）。 */
const FUNCTION_WORDS = new Set(
  `a an the and or but if so as at by for from in into of to with about than then
  is are was were be been being am do does did done have has had will would can could should may might must
  i me my we us our you your they them their he him his she her it its this that these those there here
  what which who whom whose when where why how not just also only now all any some more most very
  i'm i'll i've i'd it's that's there's let's don't doesn't didn't isn't aren't wasn't can't won't
  you're we're they're you'll we'll`
    .split(/\s+/)
    .filter(Boolean),
);

/** 読み手が文として読む部分だけを残す（コード・引用・タグ・URL・パスを除く）。 */
export function visibleProse(text) {
  return String(text ?? "")
    .replace(/```[\s\S]*?(?:```|$)/g, " ")
    .replace(/~~~[\s\S]*?(?:~~~|$)/g, " ")
    .replace(/`[^`\n]*`/g, " ")
    .replace(/^[ \t]*>.*$/gm, " ")
    .replace(/<[^<>\n]+>/g, " ")
    .replace(/\]\([^)\s]*\)/g, "]")
    .replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, " ")
    .replace(/\S*[\\/]\S*/g, " ")
    .replace(/’/g, "'");
}

/** 日本語の字（かな・漢字）の数、英語の語の数、そのうち機能語の数。 */
export function measure(text) {
  const prose = visibleProse(text);
  const ja = prose.match(/[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/gu)?.length ?? 0;
  const words = prose
    .split(/[^A-Za-z0-9'-]+/)
    .filter((token) => /^[A-Za-z]+(?:'[A-Za-z]+)?$/.test(token));
  const fn = words.filter((word) => FUNCTION_WORDS.has(word.toLowerCase())).length;
  return { ja, words: words.length, fn };
}

/**
 * 返答や考える過程の一つの文が英語か。日本語の字が無くて3語以上、または機能語が日本語の字に比べて多い。
 * 「「戻る」 returned to the same spread.」のように日本語を引いた短い英語も拾い、
 * 日本語の長い報告に the や is が数個混ざる程度では止めない（2026-11〜12 の記録で、誤って止めた文は 0）。
 */
export function isEnglishProse(text) {
  const { ja, words, fn } = measure(text);
  if (ja === 0) return words >= 3;
  return fn >= 3 && fn * 4 > ja;
}

/** ツールの説明・題のような短い文が英語か。日本語の字が一つも無く、2語以上。 */
export function isEnglishLabel(text) {
  const { ja, words } = measure(text);
  return ja === 0 && words >= 2;
}

/** ツールの呼び出しのうち、江口さんの画面に出る文。 */
export function visibleToolText(toolName, input) {
  if (!input || typeof input !== "object") return [];
  let texts = [];
  if (toolName === "Bash") texts = [input.description];
  else if (toolName === "SendUserFile") texts = [input.caption];
  else if (toolName === "mcp__ccd_session__mark_chapter") texts = [input.title, input.summary];
  else if (toolName === "AskUserQuestion")
    texts = Array.isArray(input.questions) ? input.questions.map((q) => q?.question) : [];
  return texts.filter((text) => typeof text === "string" && text.trim() !== "");
}

/** 記録（JSONL）を末尾から一行ずつ返す。大きな記録でも、遡る分（maxBytes まで）しか読まない。 */
export function* linesFromEnd(path, maxBytes = 64 * 1024 * 1024, chunkBytes = 4 * 1024 * 1024) {
  const fd = openSync(path, "r");
  try {
    let pos = fstatSync(fd).size;
    const floor = Math.max(0, pos - maxBytes);
    let rest = Buffer.alloc(0);
    while (pos > floor) {
      const start = Math.max(floor, pos - chunkBytes);
      const chunk = Buffer.alloc(pos - start);
      readSync(fd, chunk, 0, chunk.length, start);
      pos = start;
      const data = Buffer.concat([chunk, rest]);
      let end = data.length;
      for (let i = data.length - 1; i >= 0; i--) {
        if (data[i] !== 0x0a) continue;
        if (end > i + 1) yield data.subarray(i + 1, end).toString("utf8");
        end = i;
      }
      rest = data.subarray(0, end);
    }
    if (pos === 0 && rest.length > 0) yield rest.toString("utf8");
  } finally {
    closeSync(fd);
  }
}

/**
 * この回の始まりになる user の行か。ツールの結果と、圧縮の要約の行は区切りにしない。要約の行は作業の途中に入り、
 * 記録の上では発言より後ろに書かれることもある（2026-12-12 の記録で確かめた）。
 */
function isPrompt(entry) {
  if (entry.type !== "user" || entry.isMeta || entry.isCompactSummary || entry.isVisibleInTranscriptOnly) return false;
  const content = entry.message?.content;
  if (typeof content === "string") return true;
  return Array.isArray(content) && content.length > 0 && !content.some((b) => b?.type === "tool_result");
}

/**
 * 末尾から読んだ行から、最後の発言（ツールの結果ではない user の行）より後の、江口さんの画面に出た文を古い順に返す。
 * 返答（text）は kind: "reply"、中身のある thinking は kind: "thought"。Claude Code はツールを呼ぶ前の一言を、
 * 考える過程の要約（thinkingDisplay: updates）として記録することがあり、それも画面に出る。2026-12-11 に英語へ
 * 流れたときは、英語の一言と英語の要約が交互に残っていた。中身の無い thinking（暗号化された考え）は見ない。
 */
export function turnTexts(lines) {
  const texts = [];
  for (const raw of lines) {
    if (!raw.includes('"type":"assistant"') && !raw.includes('"type":"user"')) continue;
    let entry;
    try {
      entry = JSON.parse(raw);
    } catch {
      continue;
    }
    if (!entry || entry.isSidechain) continue;
    const content = entry.message?.content;
    // API の誤りや使用量の上限の知らせは、Claude ではなく仕組みが書いた文なので見ない。
    if (entry.type === "assistant" && (entry.isApiErrorMessage || entry.message?.model === "<synthetic>")) continue;
    if (entry.type === "assistant" && Array.isArray(content)) {
      for (let i = content.length - 1; i >= 0; i--) {
        const block = content[i];
        const kind = block?.type === "text" ? "reply" : block?.type === "thinking" ? "thought" : null;
        const text = kind === "reply" ? block.text : kind === "thought" ? block.thinking : null;
        if (typeof text === "string" && text.trim() !== "") texts.push({ kind, text });
      }
    } else if (isPrompt(entry)) {
      break;
    }
  }
  return texts.reverse();
}

function oneLine(text, max = 60) {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max)}…` : flat;
}

/**
 * Stop：この回に画面に出た文に英語があれば止める。返答が英語なら日本語で書き直させ、考える過程だけが英語なら、
 * 書き直しは求めずに次から日本語で考えるよう伝える（過ぎた考える過程は書き直せない）。
 * 最後の返答は、入力の last_assistant_message（全文）でも見る。Claude Code 2.1.341 では、Stop の時点で記録にも
 * 入っていたが、記録の書き込みを待たずに判定できる（2026-12-12 に確かめた）。
 */
export function onStop(input, readLines = linesFromEnd) {
  if (!input || input.stop_hook_active) return null;
  const shown = typeof input.transcript_path === "string" ? turnTexts(readLines(input.transcript_path)) : [];
  if (typeof input.last_assistant_message === "string") shown.push({ kind: "reply", text: input.last_assistant_message });
  const reply = shown.find((s) => s.kind === "reply" && isEnglishProse(s.text));
  if (reply)
    return {
      decision: "block",
      reason:
        `この回の返答に英語の文がありました（「${oneLine(reply.text)}」）。` +
        "江口さんの目に入る文はすべて日本語で書く決まりです（CLAUDE.md の冒頭）。" +
        "伝えたい中身を日本語で書き直して送ってください。英語の文そのものを見せたいときは、コードの枠か引用（>）に入れてください。",
    };
  const thought = shown.find((s) => s.kind === "thought" && isEnglishProse(s.text));
  if (thought)
    return {
      decision: "block",
      reason:
        `この回の考える過程に英語の文がありました（「${oneLine(thought.text)}」）。` +
        "考える過程も江口さんの画面に出るので、日本語で書く決まりです（CLAUDE.md の冒頭）。" +
        "報告が日本語なら書き直さなくてよいので、考える過程が英語になっていたことを一言添えて終え、次からは日本語で考えてください。",
    };
  return null;
}

/**
 * PreToolUse：画面に出る説明・題・質問が英語なら、呼び出しを止める。
 * 呼ぶ直前の一言は見ない。PreToolUse の時点では、その一言がまだ記録に書かれていない（2026-12-12 に確かめた）。
 */
export function onTool(input) {
  const label = visibleToolText(input?.tool_name, input?.tool_input).find(isEnglishLabel);
  if (!label) return null;
  return {
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: "deny",
      permissionDecisionReason:
        `「${oneLine(label)}」が英語です。江口さんの画面に出る説明・題・質問は日本語で書く決まりです（CLAUDE.md の冒頭）。` +
        "日本語に直して、同じ呼び出しをやり直してください。",
    },
  };
}

/** SessionStart（compact）：圧縮のあとの文脈に、日本語の決まりを差し込む。 */
export function onCompact() {
  return {
    hookSpecificOutput: {
      hookEventName: "SessionStart",
      additionalContext:
        "（会話を圧縮したあとの続き）江口さんの目に入る文は、すべて日本語で書く。返答・質問・ツールの説明（Bash の description など）・章の題・考える過程も同じで、コード・コマンド・ファイル名・技術用語だけはそのままでよい。" +
        "圧縮のあとは、英語のシステムの文やスキルの本文に引っ張られて英語に戻りやすい（2026-12-11 に2回、2026-12-12 に3回目）。最初の一文を書く前に、日本語で書いているかを確かめる。" +
        "英語の文はフック（scripts/ai/reply-language.mjs）が止めるが、止まる前に一度は画面に出てしまう。",
    },
  };
}

function readInput() {
  try {
    const raw = readFileSync(0, "utf8");
    return raw.trim() ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function main() {
  const mode = process.argv[2];
  let out = null;
  try {
    if (mode === "stop") out = onStop(readInput());
    else if (mode === "tool") out = onTool(readInput());
    else if (mode === "compact") out = onCompact();
  } catch {
    out = null;
  }
  if (out) process.stdout.write(`${JSON.stringify(out)}\n`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
