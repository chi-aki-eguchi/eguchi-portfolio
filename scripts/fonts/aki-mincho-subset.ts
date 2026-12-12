#!/usr/bin/env bun
/**
 * 公開サイトと「一冊の写真集」の明朝（Aki Mincho＝しっぽり明朝 Medium）を、サイトに出る字だけに減らした
 * woff2 として作り直す（2026-12-12）。
 *
 * 切り詰めた字体（public/fonts/aki/shippori-mincho-medium.woff2）に無い字があると、公開サイト
 * （develop/aki-edition.css）は全部入りの TTF（public/fonts/pdf/ShipporiMincho-Medium.ttf、8.6MB・
 * 圧縮して 4.5MB）を丸ごと読んで描き、下書き（volume/volume.css）は端末の明朝で描いていた（一つの文の
 * 中で字の形が混ざる）。2026-12-11 の実測で、本番の文に出る字のうち約60字が無く、Info を開くと TTF を
 * 読んでいた。
 *
 * 収める字（今ある字は減らさず、足すだけ）：
 * 1. 今の woff2 にある字
 * 2. 公開 API の文（設定・作品・料金・写真の題と説明）。住所（URL）は数えない。
 * 3. 画面の部品のソースに書いた文字列（TypeScript の構文木から拾う。コメントは数えない）
 * 4. --crawl のとき：公開ページを開き、Aki Mincho で描かれている字
 * 5. ひらがな・カタカナ・よく使う約物（設定の文を書き換えても、かなで字体が混ざらないように）
 *
 *   bun scripts/fonts/aki-mincho-subset.ts --crawl            # 作り直して書き出す
 *   bun scripts/fonts/aki-mincho-subset.ts --crawl --dry-run  # 数えて確かめるだけ（書き出さない）
 *   bun scripts/fonts/aki-mincho-subset.ts --ttf-range        # 全部入りの TTF の unicode-range を出すだけ
 *   SITE=https://akieguchi.com（既定）。読むのは公開の GET だけ（計測のタグは止める）。
 *
 * 道具は harfbuzzjs の hb-subset（PDF の字体の切り詰めと同じ。既に依存にある）と Bun の Brotli だけ。
 * WOFF2 は表を変形しない形（null transform）で書く。書き出す前に、Chromium と WebKit で、集めた字が
 * 全部この字体で描かれることを確かめる（足りない字があれば書き出さずに止まる）。
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import zlib from "node:zlib";
import ts from "typescript";
import { chromium, webkit, type Page } from "playwright";
import { subsetFont } from "../../packages/web/src/web/lib/portfolio-pdf/font-subset";

const ROOT = resolve(import.meta.dir, "../..");
const WEB = join(ROOT, "packages/web");
const OUT = join(WEB, "public/fonts/aki/shippori-mincho-medium.woff2");
const SOURCE_TTF = join(WEB, "public/fonts/pdf/ShipporiMincho-Medium.ttf");
const WASM = Bun.resolveSync("harfbuzzjs/dist/harfbuzz-subset.wasm", WEB);
const SITE = (process.env.SITE ?? "https://akieguchi.com").replace(/\/$/, "");
const args = new Set(process.argv.slice(2));
const DRY = args.has("--dry-run");
const CRAWL = args.has("--crawl");

/* ── WOFF2 / sfnt を読む・書く ── */
const KNOWN = ["cmap", "head", "hhea", "hmtx", "maxp", "name", "OS/2", "post", "cvt ", "fpgm", "glyf", "loca", "prep", "CFF ", "VORG", "EBDT", "EBLC", "gasp", "hdmx", "kern", "LTSH", "PCLT", "VDMX", "vhea", "vmtx", "BASE", "GDEF", "GPOS", "GSUB", "EBSC", "JSTF", "MATH", "CBDT", "CBLC", "COLR", "CPAL", "SVG ", "sbix", "acnt", "avar", "bdat", "bloc", "bsln", "cvar", "fdsc", "feat", "fmtx", "fvar", "gvar", "hsty", "just", "lcar", "mort", "morx", "opbd", "prop", "trak", "Zapf", "Silf", "Glat", "Gloc", "Feat", "Sill"];
const tagOf = (n: number) => String.fromCharCode((n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255);
const pad4 = (n: number) => (n + 3) & ~3;

/** WOFF2 の表を取り出す（変形された glyf/loca は変形したまま。cmap など変形しない表だけを読む用）。 */
export function woff2Tables(buf: Uint8Array): Map<string, Uint8Array> {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  if (dv.getUint32(0) !== 0x774f4632) throw new Error("not a WOFF2 file");
  const num = dv.getUint16(12);
  let p = 48;
  const base128 = () => {
    let v = 0;
    for (let i = 0; i < 5; i++) {
      const b = buf[p++]!;
      v = v * 128 + (b & 127);
      if (!(b & 128)) return v;
    }
    throw new Error("bad UIntBase128");
  };
  const dir: Array<{ tag: string; len: number }> = [];
  for (let i = 0; i < num; i++) {
    const flags = buf[p++]!;
    let tag = KNOWN[flags & 63]!;
    if ((flags & 63) === 63) {
      tag = tagOf(dv.getUint32(p));
      p += 4;
    }
    const version = flags >> 6;
    const orig = base128();
    const transformed = tag === "glyf" || tag === "loca" ? version !== 3 : version !== 0;
    dir.push({ tag, len: transformed ? base128() : orig });
  }
  const stream = zlib.brotliDecompressSync(buf.subarray(p, p + dv.getUint32(20)));
  const out = new Map<string, Uint8Array>();
  let off = 0;
  for (const t of dir) {
    out.set(t.tag, new Uint8Array(stream.subarray(off, off + t.len)));
    off += t.len;
  }
  return out;
}

export function sfntTables(buf: Uint8Array): Array<{ tag: string; data: Uint8Array }> {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const out: Array<{ tag: string; data: Uint8Array }> = [];
  for (let i = 0; i < dv.getUint16(4); i++) {
    const o = 12 + i * 16;
    const offset = dv.getUint32(o + 8);
    out.push({ tag: tagOf(dv.getUint32(o)), data: buf.subarray(offset, offset + dv.getUint32(o + 12)) });
  }
  return out;
}

/** cmap の形式 4・12 から、字体が持つ字（コードポイント）を数える。 */
export function cmapCodepoints(cmap: Uint8Array): Set<number> {
  const cv = new DataView(cmap.buffer, cmap.byteOffset, cmap.byteLength);
  const cps = new Set<number>();
  for (let i = 0; i < cv.getUint16(2); i++) {
    const o = cv.getUint32(8 + i * 8);
    const format = cv.getUint16(o);
    if (format === 4) {
      const segX2 = cv.getUint16(o + 6);
      const ends = o + 14;
      const starts = ends + segX2 + 2;
      const deltas = starts + segX2;
      const ranges = deltas + segX2;
      for (let s = 0; s < segX2 / 2; s++) {
        const end = cv.getUint16(ends + s * 2);
        const start = cv.getUint16(starts + s * 2);
        const delta = cv.getInt16(deltas + s * 2);
        const ro = cv.getUint16(ranges + s * 2);
        for (let c = start; c <= end && c !== 0xffff; c++) {
          let g = 0;
          if (ro === 0) g = (c + delta) & 0xffff;
          else {
            g = cv.getUint16(ranges + s * 2 + ro + (c - start) * 2);
            if (g) g = (g + delta) & 0xffff;
          }
          if (g) cps.add(c);
        }
      }
    } else if (format === 12) {
      for (let g = 0; g < cv.getUint32(o + 12); g++) {
        const start = cv.getUint32(o + 16 + g * 12);
        const end = cv.getUint32(o + 20 + g * 12);
        for (let c = start; c <= end; c++) cps.add(c);
      }
    }
  }
  return cps;
}

/** GSUB・GPOS が持つ組版の機能（縦組みの vert、詰めの vpal など）の名前。 */
export function featureTags(table: Uint8Array | undefined): Set<string> {
  const tags = new Set<string>();
  if (!table) return tags;
  const dv = new DataView(table.buffer, table.byteOffset, table.byteLength);
  const list = dv.getUint16(6);
  for (let i = 0; i < dv.getUint16(list); i++) tags.add(tagOf(dv.getUint32(list + 2 + i * 6)));
  return tags;
}

function base128(n: number): number[] {
  const out = [n & 0x7f];
  for (let v = Math.floor(n / 128); v > 0; v = Math.floor(v / 128)) out.unshift((v & 0x7f) | 0x80);
  return out;
}

/** sfnt（TrueType）を WOFF2 に詰める。表は変形しない（glyf・loca は変形の版 3＝null transform）。 */
export function encodeWoff2(sfnt: Uint8Array): Uint8Array {
  const flavor = new DataView(sfnt.buffer, sfnt.byteOffset, sfnt.byteLength).getUint32(0);
  const tables = sfntTables(sfnt)
    .filter((t) => t.tag !== "DSIG")
    .sort((a, b) => (a.tag < b.tag ? -1 : a.tag > b.tag ? 1 : 0));
  const dir: number[] = [];
  for (const t of tables) {
    const known = KNOWN.indexOf(t.tag);
    const nullGlyf = t.tag === "glyf" || t.tag === "loca" ? 0xc0 : 0;
    dir.push((known >= 0 ? known : 63) | nullGlyf);
    if (known < 0) dir.push(...[...t.tag].map((c) => c.charCodeAt(0)));
    dir.push(...base128(t.data.byteLength));
  }
  const raw = new Uint8Array(tables.reduce((n, t) => n + t.data.byteLength, 0));
  let off = 0;
  for (const t of tables) {
    raw.set(t.data, off);
    off += t.data.byteLength;
  }
  const compressed = zlib.brotliCompressSync(raw, {
    params: {
      [zlib.constants.BROTLI_PARAM_QUALITY]: 11,
      [zlib.constants.BROTLI_PARAM_LGWIN]: 24,
      [zlib.constants.BROTLI_PARAM_MODE]: zlib.constants.BROTLI_MODE_FONT,
      [zlib.constants.BROTLI_PARAM_SIZE_HINT]: raw.byteLength,
    },
  });
  const total = pad4(48 + dir.length + compressed.byteLength);
  const out = new Uint8Array(total);
  const ov = new DataView(out.buffer);
  ov.setUint32(0, 0x774f4632); // wOF2
  ov.setUint32(4, flavor);
  ov.setUint32(8, total);
  ov.setUint16(12, tables.length);
  ov.setUint32(16, 12 + 16 * tables.length + tables.reduce((n, t) => n + pad4(t.data.byteLength), 0));
  ov.setUint32(20, compressed.byteLength);
  ov.setUint16(24, 1);
  out.set(dir, 48);
  out.set(compressed, 48 + dir.length);
  return out;
}

/* ── 字を集める ── */
/** Aki Latin（unicode-range）が受け持たない字＝明朝で描く字。 */
const latinRange = (c: number) =>
  (c >= 0x20 && c <= 0x7e) || (c >= 0xa0 && c <= 0xff) || (c >= 0x2010 && c <= 0x2015) || (c >= 0x2018 && c <= 0x201d) || c === 0x2026;
const isUrl = (s: string) => /^(https?:)?\/\//.test(s) || /^\/(api|fonts|images|assets)\//.test(s) || /\.(jpe?g|png|webp|avif|tiff?)$/i.test(s);
const pick = (text: string, into: Set<number>) => {
  for (const ch of text) {
    const c = ch.codePointAt(0)!;
    if (c >= 0x100 && !latinRange(c)) into.add(c);
  }
};

async function apiText(): Promise<string[]> {
  const out: string[] = [];
  const walk = (value: unknown) => {
    if (typeof value === "string") {
      if (!isUrl(value)) out.push(value);
    } else if (Array.isArray(value)) value.forEach(walk);
    else if (value && typeof value === "object") Object.values(value).forEach(walk);
  };
  for (const path of ["/api/settings", "/api/series", "/api/series?kind=work", "/api/pricing", "/api/photos", "/api/hero-photos"]) {
    const res = await fetch(`${SITE}${path}`, { headers: { accept: "application/json" } });
    if (!res.ok) throw new Error(`${path}: ${res.status}`);
    walk(await res.json());
  }
  return out;
}

/** 画面の部品のソース（公開サイトの紙の画面と、下書きの本）。管理画面とテストは数えない。 */
const SOURCE_GLOBS = [
  "packages/web/src/web/components/volume/**/*.{ts,tsx}",
  "packages/web/src/web/components/develop/**/*.{ts,tsx}",
  "packages/web/src/web/components/photo-site/**/*.{ts,tsx}",
  "packages/web/src/web/components/Lightbox.tsx",
  "packages/web/src/web/pages/{top,gallery,profile,contact,develop-info,develop-list,exhibition-list,film,works,series,series-detail,photo-detail,tokyo,volume,oneframe}.tsx",
  "packages/web/src/shared/{volume,volume-copy,volume-path,photo-alt,photography-inquiry,exhibition,exhibitions,develop-structure,contact-defaults,contact-failover,contact-reference,contact-settings,film,photo-dates,photo-page-text,profile-photo,tokyo-shoot,site-title,public-english,oneframe}.ts",
];
function sourceText(): { text: string[]; files: number } {
  const text: string[] = [];
  const files = new Set<string>();
  for (const pattern of SOURCE_GLOBS) {
    for (const file of new Bun.Glob(pattern).scanSync({ cwd: ROOT, absolute: true })) {
      if (/\.test\.|\/test\//.test(file)) continue;
      files.add(file);
    }
  }
  for (const file of files) {
    const sf = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true, file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const visit = (node: ts.Node) => {
      if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) text.push(node.text);
      else if (ts.isJsxText(node)) text.push(node.text);
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }
  return { text, files: files.size };
}

/** 公開ページを開き、Aki Mincho で描かれている字を集める（隠れている目次なども含む）。 */
async function crawlText(): Promise<{ text: string; pages: string[] }> {
  const browser = await chromium.launch();
  const context = await browser.newContext({ serviceWorkers: "block", viewport: { width: 1280, height: 900 } });
  await context.route("**/*", (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (/google-analytics|googletagmanager|doubleclick|formspree/.test(url.hostname)) return route.abort();
    if (req.method() !== "GET" && req.method() !== "HEAD") return route.abort();
    return route.continue();
  });
  const page = await context.newPage();
  const queue = ["/", "/gallery", "/works", "/info", "/about", "/contact", "/film", "/exhibitions", "/tokyo", "/tokyo/ja"];
  const seen = new Set<string>();
  let text = "";
  while (queue.length && seen.size < 60) {
    const path = queue.shift()!;
    if (seen.has(path)) continue;
    seen.add(path);
    const res = await page.goto(`${SITE}${path}`, { waitUntil: "networkidle", timeout: 30_000 }).catch(() => null);
    if (!res || !res.ok()) continue;
    await page.waitForTimeout(600);
    const got = await page.evaluate(() => {
      let s = "";
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const el = n.parentElement;
        if (!el || /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE)$/.test(el.tagName)) continue;
        if (getComputedStyle(el).fontFamily.includes("Aki Mincho")) s += n.nodeValue ?? "";
      }
      const links = [...document.querySelectorAll<HTMLAnchorElement>("a[href^='/']")]
        .map((a) => a.getAttribute("href")!.split(/[?#]/)[0]!)
        .filter((h) => /^\/(series|work|exhibition)\/[^/]+$/.test(h));
      return { s, links };
    });
    text += got.s;
    for (const link of got.links) if (!seen.has(link)) queue.push(link);
  }
  await browser.close();
  return { text, pages: [...seen] };
}

/** かな・よく使う約物（全部入れておく）。 */
function baseline(into: Set<number>) {
  const ranges: Array<[number, number]> = [
    [0x3001, 0x3003], [0x3005, 0x3007], [0x3008, 0x3011], [0x3014, 0x301f], [0x3041, 0x3096], [0x309b, 0x309e],
    [0x30a1, 0x30fa], [0x30fb, 0x30fe], [0xff01, 0xff5e], [0x2190, 0x2193], [0x203b, 0x203b], [0x2160, 0x216b],
  ];
  for (const [a, b] of ranges) for (let c = a; c <= b; c++) into.add(c);
}

/* ── 確かめる：集めた字が全部、新しい字体で描かれるか（Chromium・WebKit） ── */
async function verify(font: Uint8Array, chars: string[]): Promise<Record<string, string[]>> {
  const result: Record<string, string[]> = {};
  for (const [name, engine] of [["chromium", chromium], ["webkit", webkit]] as const) {
    // 描き比べ（ふだんは数秒）も、WebKit では返らなくなることがある（2026-12-12、2回続けて 120 秒）。
    // 開くところから上限付きでやり直す。
    result[name] = await openWithRetry(`${name} の描き比べ`, async () => {
      const browser = await engine.launch({ timeout: 15_000 });
      try {
        const page = await withTimeout(`${name} のページを開く`, 15_000, browser.newPage());
        await page.setContent("<!doctype html><title>probe</title>", { timeout: 15_000 });
        return await drawCompare(name, page, font, chars);
      } finally {
        // WebKit は閉じるところで返らないことがある。待たずに次へ進み、最後に main の後で抜ける。
        await withTimeout(`${name} を閉じる`, 10_000, browser.close()).catch(() => {});
      }
    }, 4);
  }
  return result;
}

async function drawCompare(
  name: string,
  page: Page,
  font: Uint8Array,
  chars: string[],
): Promise<string[]> {
  return withTimeout(`${name} の描き比べ`, 60_000, page.evaluate(
      async ({ bytes, list }) => {
        const face = new FontFace("SubsetProbe", new Uint8Array(bytes).buffer);
        await face.load();
        document.fonts.add(face);
        const c = document.createElement("canvas");
        c.width = c.height = 48;
        const g = c.getContext("2d")!;
        const draw = (ch: string, fallback: string) => {
          g.clearRect(0, 0, 48, 48);
          g.font = `40px "SubsetProbe", ${fallback}`;
          g.fillText(ch, 4, 40);
          return g.getImageData(0, 0, 48, 48).data.join(",");
        };
        // 無い字は後ろの字体で描かれるので、後ろを変えると絵が変わる。
        return list.filter((ch) => draw(ch, "\"Hiragino Sans\", sans-serif") !== draw(ch, "\"Hiragino Mincho ProN\", serif"));
      },
      { bytes: [...font], list: chars },
  ));
}

/**
 * 字体を作る処理（harfbuzz の wasm）を同じプロセスで走らせたあと、Playwright の WebKit が起動直後や
 * ページを開く所でプロセスごと終わることがある（2026-12-12、Mac mini。単独なら毎回開ける）。
 * newPage には待ちの上限が無く、そのまま止まって見えたので、短い上限で開き直す。
 */
async function openWithRetry<T>(name: string, open: () => Promise<T>, tries = 6): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await open();
    } catch (error) {
      if (i >= tries) throw error;
      console.log(`${name}: うまくいかなかったのでやり直します（${i}/${tries}）：${error instanceof Error ? error.message.split("\n")[0] : error}`);
    }
  }
}

function withTimeout<T>(label: string, ms: number, task: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label}が ${ms / 1000} 秒で終わりませんでした`)), ms);
  });
  return Promise.race([task, limit]).finally(() => clearTimeout(timer));
}

/**
 * 全部入りの TTF が持つ字の unicode-range（develop/aki-edition.css の TTF の面に書く）。範囲の外の字
 * （絵文字・絵文字をつなぐ U+200D・▶ など）のために、ブラウザが 8.6MB の TTF を読まないようにする。
 * 漢字の区画（拡張A・統合漢字・互換漢字・SIP）だけ一つにまとめ、ほかは持っている字そのままの範囲にする。
 */
export function ttfUnicodeRange(ttf: Uint8Array): string {
  const cps = [...cmapCodepoints(sfntTables(ttf).find((t) => t.tag === "cmap")!.data)].sort((a, b) => a - b);
  const KANJI: Array<[number, number]> = [[0x3400, 0x4dbf], [0x4e00, 0x9fff], [0xf900, 0xfaff], [0x20000, 0x2ffff]];
  const block = (cp: number) => KANJI.findIndex(([a, b]) => cp >= a && cp <= b);
  const ranges: Array<[number, number]> = [];
  for (const cp of cps) {
    const last = ranges.at(-1);
    if (last && (cp === last[1] + 1 || (block(cp) >= 0 && block(cp) === block(last[1])))) last[1] = cp;
    else ranges.push([cp, cp]);
  }
  const hex = (n: number) => n.toString(16).toUpperCase().padStart(4, "0");
  return ranges.map(([a, b]) => (a === b ? `U+${hex(a)}` : `U+${hex(a)}-${hex(b)}`)).join(", ");
}

/* ── 本体（ほかの台本から読むときは走らせない） ── */
async function main() {
  if (args.has("--ttf-range")) {
    console.log(ttfUnicodeRange(new Uint8Array(readFileSync(SOURCE_TTF))));
    return;
  }
  const oldFont = new Uint8Array(readFileSync(OUT));
  const sourceFont = new Uint8Array(readFileSync(SOURCE_TTF));
  const has = cmapCodepoints(sfntTables(sourceFont).find((t) => t.tag === "cmap")!.data);
  const kept = cmapCodepoints(woff2Tables(oldFont).get("cmap")!);

  const fromApi = new Set<number>();
  for (const s of await apiText()) pick(s, fromApi);
  const src = sourceText();
  const fromSource = new Set<number>();
  for (const s of src.text) pick(s, fromSource);
  const fromCrawl = new Set<number>();
  let pages: string[] = [];
  if (CRAWL) {
    const crawled = await crawlText();
    pick(crawled.text, fromCrawl);
    pages = crawled.pages;
  }
  const fromBase = new Set<number>();
  baseline(fromBase);

  const want = new Set<number>([...kept, ...fromApi, ...fromSource, ...fromCrawl, ...fromBase]);
  const usable = [...want].filter((c) => has.has(c)).sort((a, b) => a - b);
  const notInFont = [...want].filter((c) => !has.has(c) && c >= 0x100);
  const newOnes = usable.filter((c) => !kept.has(c));
  const live = new Set([...fromApi, ...fromCrawl]);
  const liveMissingBefore = [...live].filter((c) => has.has(c) && !kept.has(c));

  const sfnt = await subsetFont(sourceFont, [String.fromCodePoint(...usable)], new Uint8Array(readFileSync(WASM)));
  const woff2 = encodeWoff2(sfnt);
  const backTables = woff2Tables(woff2);
  const back = cmapCodepoints(backTables.get("cmap")!);
  const lost = usable.filter((c) => !back.has(c));
  // サイトの組版が使う機能（縦組みの字形 vert・vrt2、詰め palt・vpal、合字 ccmp・liga）を落とさない。
  // 前の字体にあったほかの機能（aalt・jp78・ss01 など）は、どの CSS も使っていないので持たない。
  const USED_FEATURES = ["vert", "vrt2", "palt", "vpal", "ccmp", "liga"];
  const oldTables = woff2Tables(oldFont);
  const features = (t: Map<string, Uint8Array>) => new Set([...featureTags(t.get("GSUB")), ...featureTags(t.get("GPOS"))]);
  const featuresBefore = features(oldTables);
  const featuresAfter = features(backTables);
  const featuresLost = USED_FEATURES.filter((f) => featuresBefore.has(f) && !featuresAfter.has(f));

  const report = {
    before: { bytes: oldFont.byteLength, chars: kept.size },
    after: { bytes: woff2.byteLength, chars: back.size, sfntBytes: sfnt.byteLength, tables: sfntTables(sfnt).map((t) => t.tag).join(" ") },
    added: newOnes.length,
    addedChars: String.fromCodePoint(...newOnes),
    liveTextMissingBefore: String.fromCodePoint(...liveMissingBefore),
    notInShipporiMincho: String.fromCodePoint(...notInFont),
    sources: { api: fromApi.size, sourceFiles: src.files, source: fromSource.size, crawl: fromCrawl.size, crawledPages: pages.length },
    lostInSubset: lost.length,
    features: { before: [...featuresBefore].sort().join(" "), after: [...featuresAfter].sort().join(" ") },
  };
  console.log(JSON.stringify(report, null, 2));
  if (CRAWL) console.log("pages:", pages.map((p) => relative("/", p)).join(" "));
  if (lost.length) throw new Error(`切り詰めで ${lost.length} 字が落ちました（書き出していません）`);
  if (featuresLost.length) throw new Error(`切り詰めで組版の機能が落ちました：${featuresLost.join(" ")}（書き出していません）`);

  const checks = await verify(woff2, usable.filter((c) => c > 0x20).map((c) => String.fromCodePoint(c)));
  const bad = Object.entries(checks).filter(([, missing]) => missing.length);
  for (const [engine, missing] of Object.entries(checks)) console.log(`${engine}: ${missing.length ? `描けない字 ${missing.length}：${missing.slice(0, 60).join("")}` : "全部の字をこの字体で描けた"}`);
  if (bad.length) throw new Error("新しい字体で描けない字がありました（書き出していません）");
  if (DRY) console.log("--dry-run：書き出していません");
  else {
    writeFileSync(OUT, woff2);
    console.log(`書き出しました：${relative(ROOT, OUT)}（${oldFont.byteLength} → ${woff2.byteLength} bytes）`);
  }
}

if (import.meta.main) {
  await main();
  // 閉じきれなかったブラウザが残っていても、ここで終える。
  process.exit(0);
}
