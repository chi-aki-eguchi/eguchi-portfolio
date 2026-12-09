/**
 * FILM の動き（pages/film.tsx）。試作 scratch/opening-lab-20261207/film8.html（十五）を本番へ移したもの。
 *
 * コンタクトシートから一コマを選ぶと、それが大きな一枚になる。スマホは下にフィルムが通り、
 * 送ると上の一枚が次のコマへ溶ける。パソコンは右にシートがあり、乗せたコマが一枚に出る。
 *
 * 決まり（CLAUDE.md の FILM の項）:
 * - 勝手には開かない。開いたときはシートだけが現れて、見る人が選ぶ。
 * - 位置を動かすのはブラウザ（フィルムと写真の送りは本物のスクロール）。ここで毎コマ変えるのは濃さだけ。
 * - 例外は、シートのコマと大きな一枚をつなぐ一回の移動（見る人が選んだ・戻したときだけ）。
 * - 写真そのものには何も掛けない。地の色（白・黒）は見る人が切り替える。
 *
 * React は骨組みだけを描き、コマ・一枚・赤丸はここが直接つくる（毎コマの更新を React に通さない）。
 */
import {
  filmLargeUrl,
  filmThumbUrl,
  fittedMediumEdge,
  type FilmImageSource,
} from "../../../shared/film";
import { fittedThumbWidth, GENERATED_THUMB_WIDTH } from "../../../shared/thumb-fit";

export type FilmViewFrame = FilmImageSource & {
  id: number;
  /** 横 ÷ 縦（回したあとの向き）。 */
  aspect: number;
  /** シートの区切りの名前（作品の名前）。 */
  section: string;
  /** 読み上げ用の説明。 */
  alt: string;
  /** 添え書き（カメラなど）。無ければ空。 */
  meta: string;
};

/** 地の色の選択を、このタブのあいだ覚えておく鍵。 */
const GROUND_KEY = "film-ground";
/** 先に読み始めるコマの数。これより先は、見えるところへ来てから読む。 */
const EAGER_THUMBS = 96;
/** 読めなかった画像を、もう一度取りにいくまでの間（ms）。サーバーは一時的な失敗に「5秒おいて」と返す。 */
const RETRY_AFTER = 6000;

type Level = "t" | "s" | "m";
const LV: Record<Level, number> = { t: 0, s: 1, m: 2 };

type Item = {
  i: number;
  f: FilmViewFrame;
  a: number;
  /** コマの枠の中で、写真が占める幅（％）。 */
  pw: string;
  lv: number;
  best: string;
  /** 大きい画像を、どの長辺で取ったか（Infinity：作り置きのまま。0：まだ取っていない）。 */
  edge: number;
  rq: Partial<Record<Level, Promise<void> | null>>;
  keep: Partial<Record<Level, HTMLImageElement>>;
  /** 読めなかった時刻（performance.now()）。少し置いてから、もう一度だけ取りにいけるように。 */
  fail: Partial<Record<Level, number>>;
  tile: HTMLButtonElement;
  cell: HTMLElement;
  timg: HTMLImageElement;
  /** 下のフィルムの一コマ（ボタン）と、その画像。 */
  fbtn: HTMLButtonElement;
  fimg: HTMLImageElement;
};
type Slide = {
  key: number | string;
  o: Item;
  el: HTMLElement;
  ph: HTMLElement;
  cap: HTMLElement;
  op: number;
  src: string;
  hidden: boolean;
};
type Section = { name: string; items: Item[]; h: HTMLElement };
type Rect = { x: number; y: number; w: number; h: number };

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  return e;
};
const store = {
  get(key: string): string | null {
    try {
      return window.sessionStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set(key: string, value: string) {
    try {
      window.sessionStorage.setItem(key, value);
    } catch {
      /* 覚えられなくても、切り替えそのものは動く */
    }
  },
};

/** 始める。返り値は片づけ（ページを離れるときに呼ぶ）。 */
export function startFilm(root: HTMLElement, frames: readonly FilmViewFrame[]): () => void {
  const ac = new AbortController();
  const { signal } = ac;
  let dead = false;
  const later = (fn: () => void, ms: number) => window.setTimeout(() => !dead && fn(), ms);
  const part = <T extends HTMLElement = HTMLElement>(name: string) =>
    root.querySelector(`[data-fm="${name}"]`) as T;
  const stage = part("stage");
  const pager = part("pager");
  const film = part("film");
  const strip = part("strip");
  const track = part("track");
  const sheet = part("sheet");
  const sheetIn = part("sheetIn");
  const body = part("sheetBody");
  const flyEl = part<HTMLImageElement>("fly");
  const closeBtn = part<HTMLButtonElement>("closeSheet");
  const sayEl = part("say");
  const leadSub = part("leadSub");
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const dpr = () => window.devicePixelRatio || 1;

  // 赤丸：いま見ているコマの印
  const SVG = "http://www.w3.org/2000/svg";
  const mk = document.createElementNS(SVG, "svg");
  const mkPath = document.createElementNS(SVG, "path");
  mk.setAttribute("class", "fm-mk");
  mk.setAttribute("aria-hidden", "true");
  mkPath.setAttribute("pathLength", "1");
  mk.appendChild(mkPath);

  let items: Item[] = [];
  let N = 0;
  let CA = 1.5;
  let secs: Section[] = [];
  let mode: "desk" | "strip" = "strip";
  let W = 0;
  let H = 0;
  let fp = 72;
  let fw = 66;
  /** 画面の左右の余白（px）。 */
  let inset = 20;
  let SR: DOMRect = stage.getBoundingClientRect();
  /** コマ用の画像の幅の段（undefined：まだ決めていない、null：作り置きのまま）。 */
  let tinyStep: number | null | undefined;
  // 画面の大きさが変わる途中は、スクロールの位置が勝手にずれる。そのあいだの位置は聞かない
  let resizing = false;
  // cur：いま見ているコマ。−1 は、まだ何も選んでいない（開いたばかり）
  let cur = -1;
  let pos = 0;
  let shown = -1;
  let driver: "s" | "p" = "s";
  let pk = -1;
  let sheetOpen = false;
  let busy = false;
  let introOn = false;
  let marked: Item | null = null;
  let flying: Item | null = null;
  let zc = 1;
  let late = false;

  /* ---------- 画像の住所 ---------- */
  /** 大きい画像に要る長辺の段（null：作り置きのまま）。一枚の置き場所と画面の細かさから決まる。 */
  function largeEdge(o: Item): number | null {
    const R = photoRect(o);
    return fittedMediumEdge(Math.max(R.w, R.h), dpr());
  }
  function urlOf(o: Item, lv: Level): string {
    if (lv === "t") return filmThumbUrl(o.f, tinyStep ?? null);
    if (lv === "s") return filmThumbUrl(o.f, null);
    return filmLargeUrl(o.f, largeEdge(o), o.a >= 1);
  }

  /* ---------- 中身 ---------- */
  function build() {
    items = frames.map((f, i) => ({
      i,
      f,
      a: f.aspect > 0 ? f.aspect : 1.5,
      pw: "100",
      lv: 0,
      best: "",
      edge: 0,
      rq: {},
      keep: {},
      fail: {},
      tile: null as unknown as HTMLButtonElement,
      cell: null as unknown as HTMLElement,
      timg: null as unknown as HTMLImageElement,
      fbtn: null as unknown as HTMLButtonElement,
      fimg: null as unknown as HTMLImageElement,
    }));
    N = items.length;
    const wide = items.map((o) => Math.max(o.a, 1 / o.a)).sort((a, b) => a - b);
    // コマの形は、いちばん多い形（35mm なら 3:2、6×7 なら 5:4）
    CA = clamp(wide[wide.length >> 1] || 1.5, 1.2, 1.5);
    root.style.setProperty("--ca", CA.toFixed(4));
    secs = [];
    track.textContent = "";
    pager.textContent = "";
    body.textContent = "";
    leadSub.textContent = `${N}コマ`;
    const thumb = (i: number) => {
      const im = new Image();
      im.alt = "";
      im.decoding = "async";
      im.draggable = false;
      if (i >= EAGER_THUMBS) im.loading = "lazy";
      im.addEventListener("load", () => im.classList.add("is-ld"), { once: true });
      // 一時的に読めなかったコマは、少し置いて取り直す（2回まで。空いた枠のまま残さない）
      let tries = 0;
      im.addEventListener("error", () => {
        if (tries >= 2) return;
        tries++;
        later(() => {
          const url = im.getAttribute("src");
          if (!url || !im.isConnected) return;
          im.removeAttribute("src");
          im.src = url;
        }, RETRY_AFTER * tries);
      });
      return im;
    };
    items.forEach((o, i) => {
      let s = secs[secs.length - 1];
      if (!s || s.name !== o.f.section) {
        s = { name: o.f.section, items: [], h: null as unknown as HTMLElement };
        secs.push(s);
      }
      s.items.push(o);
      o.pw = (o.a >= CA ? 100 : (o.a / CA) * 100).toFixed(3);
      // 下のフィルムの一コマ
      const b = el("button", "fm-fr");
      const fi = el("span", "fm-fi");
      b.type = "button";
      b.tabIndex = -1;
      b.setAttribute("aria-label", `${o.f.alt}（${i + 1} / ${N}）`);
      if (i === 0 || items[i - 1].f.section !== o.f.section) b.dataset.tick = o.f.section;
      fi.style.setProperty("--a", o.a.toFixed(4));
      fi.style.setProperty("--pw", o.pw);
      o.fimg = thumb(i);
      fi.appendChild(o.fimg);
      b.appendChild(fi);
      b.addEventListener("click", () => go(i, true), { signal });
      o.fbtn = b;
      track.appendChild(b);
      pager.appendChild(el("div", "fm-pg"));
    });
    secs.forEach((s) => {
      const sec = el("section", "fm-sec");
      const h = el("h2");
      const grid = el("div", "fm-grid");
      const name = el("span");
      const count = el("small");
      name.textContent = s.name;
      count.textContent = String(s.items.length);
      h.append(name, count);
      s.h = h;
      sec.append(h, grid);
      s.items.forEach((o) => {
        const c = el("div", "fm-c");
        const b = el("button", "fm-f");
        b.type = "button";
        b.setAttribute("aria-label", `${o.f.alt}（${o.i + 1} / ${N}）を見る`);
        b.style.setProperty("--a", o.a.toFixed(4));
        b.style.setProperty("--pw", o.pw);
        o.timg = thumb(o.i);
        b.appendChild(o.timg);
        c.appendChild(b);
        grid.appendChild(c);
        o.tile = b;
        o.cell = c;
        b.addEventListener("click", () => choose(o.i), { signal });
        b.addEventListener("pointerdown", () => void request(o, "s"), { signal });
        b.addEventListener(
          "pointerenter",
          (e) => {
            if (mode === "desk" && e.pointerType === "mouse") peek(o.i);
          },
          { signal },
        );
        b.addEventListener(
          "focus",
          () => {
            if (mode === "desk" && b.matches(":focus-visible")) peek(o.i);
          },
          { signal },
        );
      });
      body.appendChild(sec);
    });
    body.appendChild(mk);
  }

  /* ---------- 寸法 ---------- */
  function measure() {
    W = window.innerWidth;
    H = window.innerHeight;
    mode =
      window.matchMedia("(hover: hover) and (pointer: fine)").matches && W >= 900 && H >= 520
        ? "desk"
        : "strip";
    // 横にしたスマホ：下のボタンの段をやめて、写真に高さを回す
    const short = mode === "strip" && H < 520;
    root.classList.toggle("fm--desk", mode === "desk");
    root.classList.toggle("fm--strip", mode === "strip");
    root.classList.toggle("fm--short", short);
    fw = Math.round(clamp(W * 0.17, 56, short ? 60 : 88));
    const fh = Math.round(fw / CA);
    fp = fw + 6;
    root.style.setProperty("--fw", `${fw}px`);
    root.style.setProperty("--fh", `${fh}px`);
    root.style.setProperty("--fp", `${fp}px`);
    root.style.setProperty("--colw", `${Math.round(clamp(W * 0.28, 300, 560))}px`);
    root.style.setProperty(
      "--pad",
      `${Math.max(0, ((strip.clientWidth || W) - fp) / 2).toFixed(2)}px`,
    );
    SR = stage.getBoundingClientRect();
    inset = parseFloat(getComputedStyle(film).paddingLeft) || 20;
  }
  // 一枚の置き場所（画面の座標）。写真は切らずに、空いているところへいちばん大きく
  function photoRect(o: Item): Rect {
    const desk = mode === "desk";
    const short = !desk && H < 520;
    const ins = desk ? clamp(W * 0.045, 24, 72) : clamp(W * 0.052, 16, 44);
    const top = desk ? 12 : short ? 2 : 6;
    const aw = SR.width - 2 * ins;
    const ah = SR.height - top - (desk ? 78 : short ? 38 : 50);
    const w = Math.max(1, Math.min(aw, ah * o.a, desk ? 1056 : 1400));
    const h = w / o.a;
    return {
      x: SR.left + ins + (aw - w) / 2,
      y: SR.top + top + (ah - h) * (desk ? 0.46 : 0.4),
      w,
      h,
    };
  }

  /* ---------- 一枚（重ねて、濃淡で入れ替える） ---------- */
  const slides = new Map<number | string, Slide>();
  function slide(i: number, key: number | string = i): Slide | null {
    const had = slides.get(key);
    if (had) return had;
    const o = items[i];
    if (!o) return null;
    const e = el("div", "fm-slide");
    const ph = el("div", "fm-ph");
    const cap = el("p", "fm-cap");
    cap.setAttribute("aria-hidden", "true");
    (
      [
        ["", o.f.section],
        ["fm-mute", o.f.meta],
        ["fm-mute", `${i + 1} / ${N}`],
      ] as const
    ).forEach(([cls, text]) => {
      if (!text) return;
      const sp = el("span", cls);
      sp.textContent = text;
      cap.appendChild(sp);
    });
    e.append(ph, cap);
    e.setAttribute("aria-hidden", "true");
    if (key === i) e.style.zIndex = String(i + 1);
    const sl: Slide = { key, o, el: e, ph, cap, op: 0, src: "", hidden: true };
    slides.set(key, sl);
    place(sl);
    paint(sl, true);
    stage.appendChild(e);
    return sl;
  }
  function place(sl: Slide) {
    const R = photoRect(sl.o);
    Object.assign(sl.ph.style, {
      left: `${R.x - SR.left}px`,
      top: `${R.y - SR.top}px`,
      width: `${R.w}px`,
      height: `${R.h}px`,
    });
    // 添え書きは、写真の左下。横にしたスマホでは写真の下に置くと右のボタンに重なるので、
    // ボタンと同じ段の左端に置く（左に添え書き、右にボタンの一行になる）
    const short = mode === "strip" && H < 520;
    const left = short ? inset : R.x - SR.left;
    sl.cap.style.left = `${left}px`;
    sl.cap.style.top = `${short ? SR.height - 26 : R.y - SR.top + R.h + 12}px`;
    sl.cap.style.maxWidth = `${Math.max(96, SR.width - left - (short ? 262 : 16))}px`;
  }
  // 読み上げには、いま見えている一枚だけを渡す
  function expose(sl: Slide, visible: boolean) {
    if (sl.hidden === !visible) return;
    sl.hidden = !visible;
    sl.el.setAttribute("aria-hidden", visible ? "false" : "true");
  }
  // いま持っているいちばん細かい画像を置く。あとから細かいのが届いたら、上に重ねてそっと替える
  function paint(sl: Slide, first = false) {
    if (sl.src === sl.o.best) return;
    sl.src = sl.o.best;
    const im = new Image();
    const old = Array.from(sl.ph.children);
    im.alt = sl.o.f.alt;
    im.draggable = false;
    im.src = sl.o.best;
    sl.ph.appendChild(im);
    const on = () => {
      if (!im.isConnected) return;
      void getComputedStyle(im).opacity;
      im.classList.add("is-ld");
      if (old.length) later(() => old.forEach((x) => x.remove()), 400);
    };
    if (first && im.complete && im.naturalWidth) {
      im.classList.add("is-now", "is-ld");
      return;
    }
    const wait = () => {
      if (im.complete && im.naturalWidth) on();
      else im.addEventListener("load", on, { once: true });
    };
    if (im.decode) im.decode().then(on, wait);
    else wait();
  }
  const drop = (key: number | string) => {
    const sl = slides.get(key);
    if (sl) {
      sl.el.remove();
      slides.delete(key);
    }
  };
  // 細かい画像を取りにいく（t：コマ用の小さいもの → s → m）。開いて、すぐ描ける状態にしてから差し替える
  function request(o: Item | undefined, lv: Level): Promise<void> {
    if (!o || o.lv >= LV[lv]) return Promise.resolve();
    const failed = o.fail[lv];
    if (failed !== undefined && performance.now() - failed < RETRY_AFTER) return Promise.resolve();
    const going = o.rq[lv];
    if (going) return going;
    const url = urlOf(o, lv);
    const edge = lv === "m" ? (largeEdge(o) ?? Infinity) : 0;
    const im = new Image();
    im.decoding = "async";
    im.src = url;
    const p = new Promise<void>((res) => {
      const fin = () => {
        o.rq[lv] = null;
        if (dead) return res();
        if (!im.naturalWidth) o.fail[lv] = performance.now();
        else {
          // 持っておく（捨てると、次に置くときにもう一度読むことがある）
          o.keep[lv] = im;
          if (LV[lv] > o.lv) {
            o.lv = LV[lv];
            o.best = url;
            if (lv === "m") o.edge = edge;
            slides.forEach((sl) => {
              if (sl.o === o) paint(sl);
            });
            if (flying === o) flyEl.src = o.best;
          }
        }
        res();
      };
      const wait = () => {
        if (im.complete) fin();
        else {
          im.onload = fin;
          im.onerror = fin;
        }
      };
      if (im.decode) im.decode().then(fin, wait);
      else wait();
    });
    o.rq[lv] = p;
    return p;
  }

  // フィルムのコマのうち、キーボードで止まるのは「いま見ているコマ」だけ。送ると、止まる場所も一緒に移る
  let roved = -1;
  function rove(i: number) {
    if (i === roved) return;
    const was = items[roved]?.fbtn;
    const now = items[i]?.fbtn;
    const held = !!was && document.activeElement === was;
    if (was) was.tabIndex = -1;
    if (now) {
      now.tabIndex = 0;
      if (held) now.focus({ preventScroll: true });
    }
    roved = i;
  }

  /* ---------- スマホ：フィルムの位置（何コマ目と何コマ目のあいだか）から、一枚の重なりを決める ---------- */
  let lastT = 0;
  let lastP = 0;
  let tSettle = 0;
  let sayT = 0;
  function setPos(p: number) {
    p = clamp(p, 0, N - 1);
    const now = performance.now();
    const speed = (Math.abs(p - lastP) / Math.max(1, now - lastT)) * 1000; // コマ／秒
    lastT = now;
    lastP = p;
    pos = p;
    const k = Math.floor(p + 1e-4);
    const f = clamp(p - k, 0, 1);
    const lo = Math.max(0, k - 1);
    const hi = Math.min(N - 1, k + 2);
    for (let i = lo; i <= hi; i++) slide(i);
    const near = Math.round(p);
    slides.forEach((sl, key) => {
      if (typeof key !== "number" || key < lo || key > hi) return drop(key);
      // k の上に k+1 が、指の位置のぶんだけ重なる
      const op = key === k ? 1 : key === k + 1 ? +f.toFixed(3) : 0;
      if (sl.op !== op) {
        sl.op = op;
        sl.el.style.opacity = String(op);
      }
      expose(sl, key === near);
    });
    cur = near;
    rove(near);
    closeBtn.hidden = false;
    if (speed < 6) {
      void request(items[k], "s");
      void request(items[k + 1], "s");
    }
    window.clearTimeout(tSettle);
    tSettle = later(settle, 190);
  }
  // 止まったら、いまの一枚を細かくして、となりも用意する
  function settle() {
    const o = items[cur];
    if (!o) return;
    void request(o, "s");
    void request(o, "m").then(() => {
      if (items[cur] === o && mode === "strip") {
        void request(items[cur + 1], "m");
        void request(items[cur - 1], "m");
      }
    });
    for (let d = 1; d <= 12; d++) {
      void request(items[cur + d], "s");
      void request(items[cur - d], "s");
    }
    if (mode === "strip" && driver === "s") {
      const x = cur * pager.clientWidth;
      if (Math.abs(pager.scrollLeft - x) > 1) pager.scrollLeft = x;
    }
    announce();
  }
  const announce = () => {
    window.clearTimeout(sayT);
    sayT = later(() => {
      const o = items[cur];
      if (o) sayEl.textContent = [o.f.section, o.f.meta, `${o.i + 1} / ${N}`].filter(Boolean).join("、");
    }, 500);
  };
  // 慣性で動いているスクロールを止める
  const halt = (e: HTMLElement) => {
    e.style.overflowX = "hidden";
    void e.offsetWidth;
    e.style.overflowX = "";
  };
  // フィルムを送っているのか（s）、写真を払っているのか（p）。動かしているほうだけを聞く
  function setDriver(d: "s" | "p") {
    if (driver === d) return;
    driver = d;
    if (d === "p") {
      halt(strip);
      pk = Math.round(pos);
      strip.scrollLeft = pk * fp;
      pager.scrollLeft = pk * pager.clientWidth;
      setPos(pk);
    } else halt(pager);
  }
  strip.addEventListener(
    "scroll",
    () => {
      if (mode === "strip" && driver === "s" && !resizing && !introOn) setPos(strip.scrollLeft / fp);
    },
    { passive: true, signal },
  );
  pager.addEventListener(
    "scroll",
    () => {
      if (mode !== "strip" || driver !== "p" || resizing || introOn) return;
      const p = pager.scrollLeft / Math.max(1, pager.clientWidth);
      const k = Math.round(p);
      setPos(p);
      // 半分を越えたら、下のフィルムが一コマ送られる（ブラウザのスクロールに任せる）
      if (k !== pk) {
        pk = k;
        strip.scrollTo({ left: k * fp, behavior: reduce ? "auto" : "smooth" });
      }
    },
    { passive: true, signal },
  );
  strip.addEventListener("touchstart", () => setDriver("s"), { passive: true, signal });
  strip.addEventListener("pointerdown", () => setDriver("s"), { passive: true, signal });
  strip.addEventListener(
    "wheel",
    (e) => {
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) setDriver("s");
    },
    { passive: true, signal },
  );
  pager.addEventListener(
    "wheel",
    (e) => {
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) setDriver("p");
    },
    { passive: true, signal },
  );

  function go(i: number, smooth: boolean) {
    i = clamp(i, 0, N - 1);
    if (mode === "desk") return commit(i);
    setDriver("s");
    if (smooth && !reduce) strip.scrollTo({ left: i * fp, behavior: "smooth" });
    else {
      strip.scrollLeft = i * fp;
      setPos(i);
    }
  }

  /* ---------- 地の色（白・黒）。写真の上：上へ払う・つまむと、コンタクトシート ---------- */
  const themeMeta = document.querySelector('meta[name="theme-color"]');
  const themeWas = themeMeta?.getAttribute("content") ?? null;
  const grounds = Array.from(root.querySelectorAll<HTMLButtonElement>("[data-ground]"));
  function lights(on: boolean, remember = true) {
    root.classList.toggle("fm--dark", on);
    grounds.forEach((b) => b.setAttribute("aria-pressed", String((b.dataset.ground === "black") === on)));
    if (themeMeta) {
      if (on) themeMeta.setAttribute("content", "#0b0b0a");
      else if (themeWas === null) themeMeta.removeAttribute("content");
      else themeMeta.setAttribute("content", themeWas);
    }
    if (remember) store.set(GROUND_KEY, on ? "black" : "paper");
  }
  root.querySelectorAll<HTMLElement>(".fm-ground").forEach((g) =>
    g.addEventListener(
      "click",
      (e) => {
        const b = (e.target as HTMLElement).closest<HTMLElement>("[data-ground]");
        if (b) lights(b.dataset.ground === "black");
      },
      { signal },
    ),
  );
  type Gesture = { d?: number; x?: number; y?: number };
  let tg: Gesture | null = null;
  let sg: Required<Gesture> | null = null;
  const dist = (t: TouchList) =>
    Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY) || 1;
  pager.addEventListener(
    "touchstart",
    (e) => {
      setDriver("p");
      tg =
        e.touches.length === 2
          ? { d: dist(e.touches) }
          : { x: e.touches[0].clientX, y: e.touches[0].clientY };
    },
    { passive: true, signal },
  );
  pager.addEventListener(
    "touchmove",
    (e) => {
      if (tg && tg.d && e.touches.length === 2 && dist(e.touches) < tg.d * 0.74) {
        tg = null;
        void openSheet();
      }
    },
    { passive: true, signal },
  );
  pager.addEventListener(
    "touchend",
    (e) => {
      if (tg && tg.x != null && tg.y != null) {
        const t = e.changedTouches[0];
        const dx = t.clientX - tg.x;
        const dy = t.clientY - tg.y;
        if (dy < -64 && Math.abs(dy) > Math.abs(dx) * 1.4) void openSheet();
      }
      tg = null;
    },
    { passive: true, signal },
  );

  /* ---------- コンタクトシート ---------- */
  function layoutSheet() {
    const st = mode === "strip";
    const cs = getComputedStyle(body);
    const w = body.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    const h = sheetIn.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
    const hh = st ? 24 : 30;
    const sg2 = st ? 8 : 14;
    const least = st ? 40 : 34; // 押せる大きさを守る
    const gap = (c: number) => clamp((w / c) * 0.085, 2, 8);
    let L: { c: number; g: number; cw: number } | null = null;
    // 全部が入る中で、コマがいちばん大きくなる列の数
    for (let c = 2; c <= 30 && !L; c++) {
      const g = gap(c);
      const cw = (w - (c - 1) * g) / c;
      const ch = cw / CA;
      const tot =
        secs.reduce((t, s) => t + hh + Math.ceil(s.items.length / c) * (ch + g) - g, 0) +
        (secs.length - 1) * sg2;
      if (tot <= h) L = { c, g, cw };
    }
    // 入りきらないときは、押せる大きさにして縦に送る
    if (!L || L.cw < least) {
      const c = Math.max(2, Math.floor((w + 4) / ((st ? 52 : 46) + 4)));
      const g = gap(c);
      L = { c, g, cw: (w - (c - 1) * g) / c };
    }
    body.style.setProperty("--n", String(L.c));
    body.style.setProperty("--g", `${L.g.toFixed(1)}px`);
    body.style.setProperty("--hh", `${hh}px`);
    body.style.setProperty("--sg", `${sg2}px`);
    if (marked) markAt(marked, false);
    thumbs(L.cw);
  }
  // コマ用の画像。最初に、描く大きさに足りる段を一つ決めて、フィルムとシートで同じ住所を使う（一回の通信で両方に出る）。
  // あとで枠が大きくなったら（画面を広げたなど）、シートのコマだけ作り置きの大きさへ替える
  function thumbs(cellWidth: number) {
    const need = fittedThumbWidth(Math.max(cellWidth, fw), dpr());
    if (tinyStep === undefined) {
      tinyStep = need;
      items.forEach((o) => {
        o.best = urlOf(o, "t");
        o.timg.src = o.best;
        o.fimg.src = o.best;
      });
      return;
    }
    if ((need ?? GENERATED_THUMB_WIDTH) <= (tinyStep ?? GENERATED_THUMB_WIDTH)) return;
    tinyStep = null;
    items.forEach((o) => {
      o.timg.src = urlOf(o, "t");
    });
  }
  // 縦に送るシートのとき、そのコマが見えるところへ
  const center = (o: Item) => {
    sheetIn.scrollTop =
      sheetIn.scrollHeight > sheetIn.clientHeight + 2
        ? clamp(o.cell.offsetTop - (sheetIn.clientHeight - o.cell.offsetHeight) / 2, 0, sheetIn.scrollHeight)
        : 0;
  };
  const reveal = (o: Item) => {
    const t = o.cell.offsetTop;
    const b = t + o.cell.offsetHeight;
    const v = sheetIn.scrollTop;
    const h = sheetIn.clientHeight;
    if (t < v + 8) sheetIn.scrollTop = Math.max(0, t - 40);
    else if (b > v + h - 8) sheetIn.scrollTop = b - h + 40;
  };
  // 見えているところの上から下へ、順に現れる
  function wave() {
    const v = sheetIn.getBoundingClientRect();
    const list: Array<[HTMLElement, number]> = [];
    const add = (e: HTMLElement, base: number) => {
      const r = e.getBoundingClientRect();
      list.push([
        e,
        Math.round(
          base +
            clamp((r.top - v.top) / Math.max(1, v.height), 0, 1) * 600 +
            clamp((r.left - v.left) / Math.max(1, v.width), 0, 1) * 170,
        ),
      ]);
    };
    secs.forEach((s) => {
      add(s.h, 0);
      s.items.forEach((o) => add(o.cell, 70));
    });
    list.forEach(([e, ms]) => e.style.setProperty("--d", String(ms)));
    body.classList.remove("is-wave");
    void body.offsetWidth;
    body.classList.add("is-wave");
  }
  // 赤丸。draw なら、その場で描く。線の太さを保つため、コマの大きさに合わせて形を作り直す
  const MK = [
    [9, 44],
    [5, 15, 36, 2, 61, 4],
    [88, 6, 98, 25, 95, 44],
    [92, 66, 63, 78, 37, 76],
    [14, 74, 4, 59, 8, 39],
    [10, 28, 17, 19, 25, 15],
  ];
  function markAt(o: Item, draw: boolean) {
    marked = o;
    const r = o.tile.getBoundingClientRect();
    const b = body.getBoundingClientRect();
    const px = Math.max(3.5, r.width * 0.1);
    const py = Math.max(3.5, r.height * 0.12);
    const w = r.width + 2 * px;
    const h = r.height + 2 * py;
    Object.assign(mk.style, {
      left: `${r.left - b.left - px}px`,
      top: `${r.top - b.top - py}px`,
      width: `${w}px`,
      height: `${h}px`,
    });
    mkPath.setAttribute(
      "d",
      MK.map(
        (c, n) =>
          (n ? "C" : "M") + c.map((v, j) => (v * (j % 2 ? h / 80 : w / 100)).toFixed(1)).join(","),
      ).join(" "),
    );
    mk.classList.remove("is-on", "is-still", "is-quick");
    if (draw && !reduce) {
      void mk.getBoundingClientRect();
      mk.classList.add("is-on");
    } else mk.classList.add("is-on", "is-still");
  }
  const unmark = () => {
    marked = null;
    mk.classList.remove("is-on", "is-still", "is-quick");
  };
  const settled = (e: HTMLElement, ms: number) =>
    new Promise<void>((res) => {
      let done = false;
      const f = () => {
        if (done) return;
        done = true;
        e.removeEventListener("transitionend", f);
        res();
      };
      e.addEventListener("transitionend", f);
      window.setTimeout(f, ms + 140);
    });
  // シートの一コマと、大きな一枚のあいだを、切れ目なくつなぐ（in：一枚→コマ、out：コマ→一枚）
  async function fly(o: Item, dir: "in" | "out", ms = 640) {
    const sl = slide(o.i);
    if (!sl) return;
    place(sl);
    if (reduce) return;
    const R = photoRect(o);
    const r = o.tile.getBoundingClientRect();
    const T = `translate(${r.left + r.width / 2 - (R.x + R.w / 2)}px, ${r.top + r.height / 2 - (R.y + R.h / 2)}px) scale(${r.width / R.w})`;
    flying = o;
    flyEl.src = o.best;
    try {
      await flyEl.decode();
    } catch {
      /* 読めなくても、そのまま進める */
    }
    if (dead) return;
    flyEl.style.cssText = `display:block;left:${R.x}px;top:${R.y}px;width:${R.w}px;height:${R.h}px;transition:none;transform:${dir === "in" ? "none" : T}`;
    sl.ph.style.visibility = "hidden";
    o.tile.style.visibility = "hidden";
    flyEl.getBoundingClientRect();
    flyEl.style.transition = `transform ${ms}ms cubic-bezier(.32,.06,.14,1)`;
    flyEl.style.transform = dir === "in" ? T : "none";
    await settled(flyEl, ms);
    o.tile.style.visibility = "";
    sl.ph.style.visibility = "";
    flyEl.style.display = "none";
    flying = null;
  }
  // スマホ：シートが出ているあいだは下のフィルムと写真にさわれないように、閉じているあいだはシートにさわれないように
  function setSheet(open: boolean) {
    sheetOpen = open;
    const st = mode === "strip";
    sheet.inert = st && !open;
    film.inert = st && open;
    pager.inert = st && open;
  }
  async function openSheet() {
    if (mode !== "strip" || sheetOpen || busy || introOn) return;
    const o = items[cur];
    if (!o) return;
    busy = true;
    // キーボードで来ている人は、シートの同じコマへ連れていく（下のフィルムは、さわれなくなる）
    const held = film.contains(document.activeElement);
    halt(strip);
    halt(pager);
    go(cur, false);
    layoutSheet();
    body.classList.remove("is-wave");
    center(o);
    unmark();
    setSheet(true);
    sheet.classList.add("is-on");
    await fly(o, "in");
    if (dead) return;
    markAt(o, true);
    // 移動のあいだ、コマは隠してある。現れてから止まる場所を渡す
    if (held) o.tile.focus({ preventScroll: true });
    busy = false;
  }
  async function pick(i: number) {
    const o = items[i];
    if (busy || !sheetOpen || !o) return;
    busy = true;
    const held = sheet.contains(document.activeElement);
    // 選んだコマに赤丸をつけてから、一枚にする
    if (marked !== o && !reduce) {
      markAt(o, true);
      mk.classList.add("is-quick");
      await new Promise((r) => window.setTimeout(r, 210));
      if (dead) return;
    }
    go(i, false);
    sheet.classList.remove("is-on");
    await fly(o, "out");
    if (dead) return;
    setSheet(false);
    // シートはさわれなくなる。キーボードで選んだ人は、下のフィルムの同じコマへ連れていく
    if (held) o.fbtn.focus({ preventScroll: true });
    busy = false;
  }
  const choose = (i: number) => {
    if (introOn) return;
    if (mode === "desk") commit(i);
    else void pick(i);
  };
  part("openSheet").addEventListener("click", () => void openSheet(), { signal });
  closeBtn.addEventListener("click", () => void pick(cur), { signal });
  // シートの上でひろげる（つまむの逆）と、指のあいだのコマが一枚になる
  sheetIn.addEventListener(
    "touchstart",
    (e) => {
      sg =
        e.touches.length === 2
          ? {
              d: dist(e.touches),
              x: (e.touches[0].clientX + e.touches[1].clientX) / 2,
              y: (e.touches[0].clientY + e.touches[1].clientY) / 2,
            }
          : null;
    },
    { passive: true, signal },
  );
  sheetIn.addEventListener(
    "touchmove",
    (e) => {
      const g = sg;
      if (!g || e.touches.length !== 2 || dist(e.touches) < g.d * 1.3) return;
      let best = -1;
      let bd = 1e9;
      items.forEach((o) => {
        const r = o.tile.getBoundingClientRect();
        const d = Math.hypot(r.left + r.width / 2 - g.x, r.top + r.height / 2 - g.y);
        if (d < bd) {
          bd = d;
          best = o.i;
        }
      });
      sg = null;
      if (best >= 0) {
        void request(items[best], "s");
        void pick(best);
      }
    },
    { passive: true, signal },
  );

  /* ---------- パソコン：シートの上でマウスを動かすと、そのコマが一枚に出る。押すと決まる（赤丸が移る） ---------- */
  let peekT = 0;
  let hiT = 0;
  function show(i: number, ms = 240, around = false) {
    if (shown === i) return;
    shown = i;
    const z = ++zc;
    const sweep = () =>
      later(() => {
        slides.forEach((s, key) => {
          if (+s.el.style.zIndex < z) drop(key);
        });
      }, ms + 80);
    window.clearTimeout(hiT);
    slides.forEach((s) => expose(s, false));
    // まだ何も選んでいないときは、題の面に戻る（上の写真が薄れる）
    if (i < 0) {
      slides.forEach((s) => {
        s.el.style.transition = `opacity ${ms}ms linear`;
        s.el.style.opacity = "0";
      });
      sweep();
      return;
    }
    // 毎回あたらしい面を上に重ねる（行って戻っても、途中の濃さから続く）
    const sl = slide(i, `d${z}`);
    if (!sl) return;
    sl.el.style.zIndex = String(z);
    if (ms > 0) {
      void getComputedStyle(sl.el).opacity;
      sl.el.style.transition = `opacity ${ms}ms linear`;
    }
    sl.el.style.opacity = "1";
    expose(sl, true);
    sweep();
    void request(sl.o, "s");
    // 乗せて止まったコマだけ、大きい画像を取りにいく。決めたコマは、となりも用意する
    hiT = later(() => {
      void request(sl.o, "m").then(() => {
        if (!around) return;
        void request(items[i + 1], "m");
        void request(items[i - 1], "m");
      });
    }, 150);
  }
  const peek = (i: number) => {
    if (introOn) return;
    window.clearTimeout(peekT);
    show(i, 130);
  };
  sheet.addEventListener(
    "pointerleave",
    () => {
      if (mode !== "desk" || introOn) return;
      window.clearTimeout(peekT);
      peekT = later(() => show(cur, cur < 0 ? 420 : 240, true), 150);
    },
    { signal },
  );
  sheet.addEventListener(
    "focusout",
    (e) => {
      if (mode === "desk" && !introOn && !sheet.contains(e.relatedTarget as Node | null)) show(cur, 240, true);
    },
    { signal },
  );
  function commit(i: number) {
    i = clamp(i, 0, N - 1);
    const o = items[i];
    if (!o) return;
    const moved = i !== cur;
    cur = i;
    closeBtn.hidden = false;
    window.clearTimeout(peekT);
    if (shown === i) {
      // もう出ている（乗せていた）コマを決めたとき：となりの用意だけ足す
      void request(o, "m").then(() => {
        void request(items[i + 1], "m");
        void request(items[i - 1], "m");
      });
    } else show(i, 250, true);
    if (moved || marked !== o) {
      reveal(o);
      markAt(o, true);
      announce();
    }
    // キーボードでコマに止まっている人は、矢印キーで送ったとき、止まる場所も決めたコマへ移す
    const at = document.activeElement;
    if (at instanceof HTMLElement && at !== o.tile && at.classList.contains("fm-f")) o.tile.focus({ preventScroll: true });
  }
  // パソコン：シートで見えているコマの、中くらいの画像を先に読んでおく（乗せたときに、すぐ出せるように）
  let io: IntersectionObserver | null = null;
  const queue: Item[] = [];
  let pumping = false;
  const pump = () => {
    if (dead || mode !== "desk") {
      queue.length = 0;
      pumping = false;
      return;
    }
    const o = queue.shift();
    if (!o) {
      pumping = false;
      return;
    }
    void request(o, "s");
    later(pump, 40);
  };
  function preloadVisible() {
    io?.disconnect();
    io = null;
    queue.length = 0;
    const saving = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData;
    if (mode !== "desk" || saving || typeof IntersectionObserver !== "function") return;
    const byTile = new Map<Element, Item>(items.map((o) => [o.tile, o]));
    io = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          const o = byTile.get(entry.target);
          if (!entry.isIntersecting || !o) return;
          io?.unobserve(entry.target);
          queue.push(o);
        });
        if (!pumping && queue.length) {
          pumping = true;
          pump();
        }
      },
      { root: sheetIn, rootMargin: "120px 0px" },
    );
    items.forEach((o) => io?.observe(o.tile));
  }
  // ホイール：一段で一コマ。トラックパッドは、指の動きの量で送る
  const menuOpen = () => !!document.querySelector("dialog[open]");
  let wAcc = 0;
  let wT = 0;
  window.addEventListener(
    "wheel",
    (e) => {
      if (introOn || e.ctrlKey || e.metaKey || sheetOpen || menuOpen() || !N) return;
      const target = e.target as Node | null;
      if (mode === "desk" && target && sheetIn.contains(target) && sheetIn.scrollHeight > sheetIn.clientHeight + 2)
        return;
      // 横の送りは、本物のスクロールに任せる
      if (mode === "strip" && Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      e.preventDefault();
      const now = performance.now();
      const fresh = now - wT > 150;
      const d = (Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX) * (e.deltaMode === 1 ? 40 : 1);
      wT = now;
      if (!d) return;
      if (fresh) {
        wAcc = 0;
        go(cur + Math.sign(d), true);
        return;
      }
      wAcc += d;
      if (Math.abs(wAcc) >= 70) {
        go(cur + Math.sign(wAcc), true);
        wAcc = 0;
      }
    },
    { passive: false, signal },
  );
  window.addEventListener(
    "keydown",
    (e) => {
      if (introOn || e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented || menuOpen() || !N) return;
      if (e.key === "Escape") {
        if (sheetOpen && cur >= 0) void pick(cur);
      } else if (sheetOpen) return;
      else if (e.key === "ArrowRight") {
        e.preventDefault();
        go(cur + 1, true);
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        go(cur - 1, true);
      }
    },
    { signal },
  );

  /* ---------- 開く：コンタクトシートが現れる。そこから先は、見る人が選ぶ（勝手に一枚を開かない） ---------- */
  const thumbsReady = () =>
    new Promise<void>((res) => {
      const t0 = performance.now();
      const first = items.slice(0, EAGER_THUMBS);
      const f = () => {
        if (dead) return res();
        const n = first.reduce((t, o) => t + (o.timg.complete && o.timg.naturalWidth ? 1 : 0), 0);
        if (n >= first.length * 0.85 || performance.now() - t0 > 1200) res();
        else window.setTimeout(f, 40);
      };
      f();
    });
  let readyT = 0;
  async function intro() {
    introOn = true;
    window.clearTimeout(readyT);
    root.classList.remove("fm--ready");
    const st = mode === "strip";
    body.classList.remove("is-wave");
    body.style.visibility = "hidden";
    if (st) sheet.classList.add("is-on", "is-still");
    else sheet.classList.remove("is-on");
    setSheet(st);
    layoutSheet(); // 列の数を決めて、コマ用の画像を読み始める
    await thumbsReady();
    if (dead) return;
    layoutSheet();
    sheetIn.scrollTop = 0;
    body.style.visibility = "";
    wave();
    if (st) {
      void sheet.offsetWidth;
      sheet.classList.remove("is-still");
    }
    introOn = false; // 現れている途中でも、もう選べる
    preloadVisible();
    readyT = later(() => root.classList.add("fm--ready"), reduce ? 0 : 560);
    if (late) {
      late = false;
      resized();
    }
  }

  function resized() {
    if (introOn) {
      late = true;
      return;
    }
    measure();
    slides.forEach((_, key) => drop(key));
    shown = -1;
    // 画面が大きくなって、持っている大きい画像では足りなくなったコマは、次に見るときに取り直す
    // （それまでは、持っているものを出しておく）
    items.forEach((it) => {
      if (it.lv === LV.m && (largeEdge(it) ?? Infinity) > it.edge) it.lv = LV.s;
    });
    const o = items[cur];
    if (mode === "strip") {
      if (!o) sheetOpen = true; // まだ選んでいないときは、シートが入口
      sheet.classList.toggle("is-on", sheetOpen);
      setSheet(sheetOpen);
      layoutSheet();
      driver = "s";
      if (o) {
        strip.scrollLeft = cur * fp;
        pager.scrollLeft = cur * pager.clientWidth;
        setPos(cur);
      }
      if (sheetOpen && o) {
        center(o);
        markAt(o, false);
      }
    } else {
      sheet.classList.remove("is-on");
      setSheet(false);
      layoutSheet();
      if (o) {
        center(o);
        show(cur, 0, true);
        markAt(o, false);
      }
    }
    preloadVisible();
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        resizing = false;
      }),
    );
  }
  let rt = 0;
  window.addEventListener(
    "resize",
    () => {
      if (window.innerWidth === W && window.innerHeight === H) return;
      resizing = true;
      window.clearTimeout(rt);
      rt = later(resized, 140);
    },
    { signal },
  );

  lights(store.get(GROUND_KEY) === "black", false);
  closeBtn.hidden = true;
  build();
  measure();
  void intro();

  return () => {
    dead = true;
    ac.abort();
    io?.disconnect();
    [tSettle, sayT, peekT, hiT, readyT, rt].forEach((t) => window.clearTimeout(t));
    if (themeMeta) {
      if (themeWas === null) themeMeta.removeAttribute("content");
      else themeMeta.setAttribute("content", themeWas);
    }
    slides.forEach((_, key) => drop(key));
    track.textContent = "";
    pager.textContent = "";
    body.textContent = "";
    body.style.visibility = "";
    sayEl.textContent = "";
    flyEl.removeAttribute("style");
    flyEl.removeAttribute("src");
    sheet.classList.remove("is-on", "is-still");
    sheet.inert = false;
    film.inert = false;
    pager.inert = false;
    root.classList.remove("fm--desk", "fm--strip", "fm--short", "fm--ready", "fm--dark");
  };
}
