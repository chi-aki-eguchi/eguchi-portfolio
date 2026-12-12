import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "wouter";
import { adminApi, api, jsonOrThrow } from "../lib/api";
import { assertOk as assertAdminOk } from "./admin-shared";
import { usePageTitle } from "../hooks/usePageTitle";
import { JaPhrases } from "../components/JaPhrases";
import { signalAnalyticsPageReady } from "../lib/analytics";
import { srcFor, srcSetFor } from "../../shared/image-presets";
import { orientedDimensions } from "../../shared/image-url";
import {
  chancePercent,
  COUNTRY_PLACES,
  formatYen,
  framePath,
  ONEFRAME_TITLE,
  ONEFRAME_TITLE_EN,
  placeOf,
  PREFECTURE_PLACES,
  rollCounts,
  rollPath,
  type FrameStatus,
  type OneframePhoto,
  type PublicFrame,
  type PublicRoll,
  type PublicRollFrame,
} from "../../shared/oneframe";
import "./oneframe.css";

/*
 * ひとコマ東京（2026-12-12、shared/oneframe.ts）。
 * - ラインナップ `/roll/01`：ロールの全コマ。管理画面にログインしている持ち主には、組む・公開する・
 *   出たコマに印を付ける・カードを刷る、の操作も出る。
 * - QR の先 `/f/<番号札>`：届いたプリントの1コマ。場所を選ぶとラインナップのそのコマが灯る。
 * 動きは濃淡だけ（写真は印画紙に浮かぶように濃くなる）。写真そのものには何も掛けない。
 */

type AdminFrame = PublicRollFrame & {
  serial: string;
  photoId: number;
  photoMissing: boolean;
  photoPublished: boolean;
  photoTitle: string;
  outAt: string | null;
  litAt: string | null;
};

type AdminRoll = {
  roll: { roll: string; seriesId: number; isOpen: boolean; shopUrl: string | null; price: number | null } | null;
  frames: AdminFrame[];
  series: { id: number; title: string; isPublished: boolean; count: number }[];
};

type ViewFrame = PublicRollFrame & Partial<Pick<AdminFrame, "serial" | "photoMissing" | "photoPublished">>;

/** 持ち主の書き込み。401 はログインへ、それ以外はサーバーの言葉をそのまま出す。 */
async function ownerWrite(res: Response): Promise<void> {
  if (res.status === 401) assertAdminOk(res);
  if (res.ok) return;
  const body = (await res.json().catch(() => null)) as { error?: string } | null;
  throw new Error(body?.error || `うまくいきませんでした（${res.status}）。`);
}

function useOwner(): boolean {
  const { data } = useQuery({
    queryKey: ["admin", "me"],
    queryFn: async () => {
      const res = await fetch("/api/admin/me", { credentials: "same-origin" });
      if (!res.ok) return { authenticated: false };
      return (await res.json()) as { authenticated?: boolean };
    },
    staleTime: 60_000,
  });
  return data?.authenticated === true;
}

function photoSize(photo: OneframePhoto) {
  const { width, height } = orientedDimensions(photo.width, photo.height, photo.rotationDeg);
  return width && height ? { width, height } : { width: 3, height: 2 };
}

/** 印画紙に浮かぶように現れる写真（濃さだけが変わる）。 */
function DevelopImg({
  photo,
  preset,
  sizes,
  alt,
  className,
}: {
  photo: OneframePhoto;
  preset: "grid" | "lightbox";
  sizes: string;
  alt: string;
  className?: string;
}) {
  const [up, setUp] = useState(false);
  const ref = useRef<HTMLImageElement>(null);
  useEffect(() => {
    if (ref.current?.complete && ref.current.naturalWidth > 0) setUp(true);
  }, []);
  const { width, height } = photoSize(photo);
  return (
    <img
      ref={ref}
      className={`of-dev${up ? " is-up" : ""}${className ? ` ${className}` : ""}`}
      src={srcFor(photo.url, preset === "grid" ? 400 : 1200, preset === "grid" ? 82 : 85, undefined, photo.rotationDeg)}
      srcSet={srcSetFor(photo.url, preset, undefined, photo.rotationDeg)}
      sizes={sizes}
      width={width}
      height={height}
      alt={alt}
      decoding="async"
      loading={preset === "grid" ? "lazy" : "eager"}
      onLoad={() => setUp(true)}
    />
  );
}

/** 紙の幅を決める、写真の縦横の比（伏せたコマは 3:2）。 */
function printStyle(photo: OneframePhoto | null): React.CSSProperties {
  const { width, height } = photo ? photoSize(photo) : { width: 3, height: 2 };
  return { "--a": String(width / height) } as React.CSSProperties;
}

function placeLabel(code: string | null, lang: "ja" | "en" = "ja"): string {
  const p = placeOf(code);
  return p ? p[lang] : "";
}

function statusWord(status: FrameStatus): string {
  return status === "home" ? "箱の中" : status === "out" ? "出た" : "灯った";
}

/** 在るときだけ題を付ける（無いときは「見つかりませんでした」の題のまま）。 */
function Title({ title }: { title: string }) {
  usePageTitle(title);
  return null;
}

/* ───────────── ラインナップ ───────────── */

function Sheet({ frames, onOpen, owner }: { frames: ViewFrame[]; onOpen: (f: ViewFrame) => void; owner: boolean }) {
  return (
    <ol className="of-sheet" aria-label="ラインナップ">
      {frames.map((f) => {
        const where = f.status === "lit" ? placeLabel(f.place) : "";
        const label =
          `Frame ${f.label}、${statusWord(f.status)}` +
          (f.secret ? "、シークレット" : "") +
          (where ? `、${where}` : "");
        return (
          <li key={f.no} className={`of-fr is-${f.status}${f.secret ? " is-secret" : ""}`}>
            <button type="button" onClick={() => onOpen(f)} aria-label={label}>
              <span className="of-fr__box">
                {f.photo ? (
                  <DevelopImg photo={f.photo} preset="grid" sizes="(max-width: 640px) 33vw, 160px" alt="" />
                ) : (
                  <span className="of-veil">secret</span>
                )}
                {where ? <span className="of-where">{where}</span> : null}
              </span>
              <span className="of-fr__lb">
                <span>{f.label}</span>
                {f.status !== "home" ? <span className="of-gone">{f.status === "lit" ? "灯った" : "出た"}</span> : null}
                {owner && f.secret ? <span className="of-gone">secret</span> : null}
                {owner && f.photoPublished ? <span className="of-warn">公開</span> : null}
              </span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}

function FrameDialog({
  frame,
  roll,
  owner,
  rollOpen,
  onClose,
}: {
  frame: ViewFrame | null;
  roll: string;
  owner: boolean;
  /** 公開中か。公開前は QR の先が持ち主にも開けない。 */
  rollOpen: boolean;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  // 背景で押し始めて背景で離したときだけ閉じる。pointerdown で閉じると、スマホではそのあとの click が
  // 下のコマに落ちて別のコマが開き、スクロールバーを掴んでも閉じてしまう（2026-12-12 の見直し）。
  const downOutside = useRef(false);
  const outside = (e: React.MouseEvent<HTMLDialogElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (frame && !d.open) d.showModal();
    if (!frame && d.open) d.close();
    setError("");
  }, [frame]);

  const write = async (body: { state?: "home" | "out"; clearPlace?: boolean }) => {
    if (!frame?.serial) return;
    setBusy(true);
    setError("");
    try {
      await ownerWrite(
        await adminApi.oneframe.frames[":serial"].$post({ param: { serial: frame.serial }, json: body }),
      );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["admin", "oneframe", roll] }),
        queryClient.invalidateQueries({ queryKey: ["oneframe"] }),
      ]);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const where = frame?.status === "lit" ? placeLabel(frame.place) : "";
  return (
    // 鍵盤では Esc と「閉じる」で閉じる。背景を押して閉じるのは指とマウスのため（ギャラリーの窓と同じ）。
    // oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions
    <dialog
      ref={ref}
      className="of-dialog"
      aria-label={frame ? `Frame ${frame.label}` : "コマ"}
      onClose={onClose}
      onPointerDown={(e) => {
        downOutside.current = e.target === e.currentTarget && outside(e);
      }}
      onClick={(e) => {
        // 紙の外（背景）を押したら閉じる。Esc でも閉じる（dialog の決まり）。
        if (downOutside.current && e.target === e.currentTarget && outside(e)) onClose();
        downOutside.current = false;
      }}
    >
      {frame ? (
        <div className="of-dialog__in">
          <button type="button" className="of-close" onClick={onClose}>
            閉じる
          </button>
          <figure className="of-print" style={printStyle(frame.photo)}>
            <div className="of-print__img">
              {frame.photo ? (
                <DevelopImg photo={frame.photo} preset="lightbox" sizes="(max-width: 640px) 90vw, 560px" alt={`Roll ${roll} Frame ${frame.label}`} />
              ) : (
                <div className="of-print__veil">
                  <span>secret</span>
                </div>
              )}
            </div>
            <figcaption>
              <span>Roll {roll} · Frame {frame.label}</span>
              <span>{statusWord(frame.status)}</span>
            </figcaption>
          </figure>
          <div className="of-dialog__text">
            {frame.status === "home" ? (
              frame.secret && !owner ? (
                <p>シークレット。中身は、出た人だけが見られます。</p>
              ) : (
                <p>このコマは、まだ箱の中にあります。</p>
              )
            ) : frame.status === "out" ? (
              <p>このコマは、もう誰かのところへ出ました。</p>
            ) : (
              <p>
                このコマは、{where}で灯っています。
                <span className="of-en">This frame lives in {placeLabel(frame.place, "en")}.</span>
              </p>
            )}
          </div>
          {owner && frame.serial ? (
            <div className="of-owner of-owner--frame">
              <p className="of-owner__note">
                番号札 <b className="of-serial">{frame.serial}</b>
                {frame.photoMissing ? "　写真が消されています。" : ""}
              </p>
              <div className="of-actions">
                {frame.status === "home" ? (
                  <button type="button" className="of-u" disabled={busy} onClick={() => void write({ state: "out" })}>
                    出た（発送した）に変える
                  </button>
                ) : (
                  <button type="button" className="of-u" disabled={busy} onClick={() => void write({ state: "home" })}>
                    箱に戻す
                  </button>
                )}
                {frame.status === "lit" ? (
                  <button type="button" className="of-u of-u--quiet" disabled={busy} onClick={() => void write({ clearPlace: true })}>
                    灯りを消す
                  </button>
                ) : null}
                {rollOpen ? (
                  <a className="of-u of-u--quiet" href={framePath(frame.serial)} target="_blank" rel="noreferrer">
                    QR の先を開く
                  </a>
                ) : (
                  <span className="of-note">QR の先は、公開すると開けます</span>
                )}
              </div>
              {error ? (
                <p className="of-error" role="alert">
                  {error}
                </p>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </dialog>
  );
}

function OwnerPanel({ roll, data, onCards }: { roll: string; data: AdminRoll; onCards: () => void }) {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  // 組んだシリーズが消されていたら、選んでいない形から始める（見えている選択と送る値をずらさない）。
  const [seriesId, setSeriesId] = useState<number | "">(() =>
    data.series.some((s) => s.id === data.roll?.seriesId) ? (data.roll?.seriesId ?? "") : "",
  );
  const [shopUrl, setShopUrl] = useState(data.roll?.shopUrl ?? "");
  const [price, setPrice] = useState(data.roll?.price ? String(data.roll.price) : "");
  const shopId = useId();
  const priceId = useId();
  const seriesSelectId = useId();
  useEffect(() => setShopUrl(data.roll?.shopUrl ?? ""), [data.roll?.shopUrl]);
  useEffect(() => setPrice(data.roll?.price ? String(data.roll.price) : ""), [data.roll?.price]);

  const run = async (label: string | ((body: unknown) => string), request: () => Promise<Response>) => {
    setBusy(true);
    setError("");
    setDone("");
    try {
      const res = await request();
      await ownerWrite(res);
      const message = typeof label === "function" ? label(await res.json().catch(() => null)) : label;
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["admin", "oneframe", roll] }),
        queryClient.invalidateQueries({ queryKey: ["oneframe"] }),
      ]);
      setDone(message);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const current = data.series.find((s) => s.id === data.roll?.seriesId);
  const anyOut = data.frames.some((f) => f.status !== "home");
  const published = data.frames.filter((f) => f.photoPublished);
  const missing = data.frames.filter((f) => f.photoMissing);
  const setup = () =>
    seriesId === ""
      ? setError("シリーズを選んでください。")
      : void run((body) => setupMessage(!!data.roll, body), () =>
          adminApi.oneframe.rolls[":roll"].setup.$post({ param: { roll }, json: { seriesId } }),
        );

  return (
    <section className="of-owner" aria-label="持ち主の操作">
      <p className="of-owner__head">持ち主だけに見えています</p>
      {data.roll ? (
        <>
          <p>
            Roll {roll}・{data.frames.length}コマ（シリーズ「{current?.title ?? "消されたシリーズ"}」の並び）。
            {data.roll.isOpen
              ? "公開中です。"
              : "まだ公開していません。公開するまで、このページはほかの人には「見つかりませんでした」と出ます。QR の先は、持ち主にも開けません。"}
          </p>
          <div className="of-actions">
            <button
              type="button"
              className="of-u"
              disabled={busy}
              onClick={() =>
                void run(data.roll?.isOpen ? "公開をやめました。" : "公開しました。", () =>
                  adminApi.oneframe.rolls[":roll"].$post({ param: { roll }, json: { isOpen: !data.roll?.isOpen } }),
                )
              }
            >
              {data.roll.isOpen ? "公開をやめる" : "公開する"}
            </button>
            <button type="button" className="of-u" onClick={onCards}>
              カードを刷る
            </button>
          </div>
          <form
            className="of-field"
            onSubmit={(e) => {
              e.preventDefault();
              void run("売り場の住所と値段を保存しました。", () =>
                adminApi.oneframe.rolls[":roll"].$post({ param: { roll }, json: { shopUrl, price } }),
              );
            }}
          >
            <label htmlFor={shopId}>
              <JaPhrases>売り場（BASE）の商品の住所。入れると「BASE で引く」が出ます。</JaPhrases>
            </label>
            <input
              id={shopId}
              type="url"
              inputMode="url"
              placeholder="https://"
              value={shopUrl}
              onChange={(e) => setShopUrl(e.target.value)}
            />
            <label htmlFor={priceId}>
              <JaPhrases>1回の値段（BASE と同じ数）。「引く」の下に出ます。</JaPhrases>
            </label>
            <div className="of-field__row">
              <span className="of-price">
                <input
                  id={priceId}
                  type="text"
                  inputMode="numeric"
                  autoComplete="off"
                  placeholder="1800"
                  value={price}
                  onChange={(e) => setPrice(e.target.value)}
                />
                円（税込・国内送料込み）
              </span>
              <button type="submit" className="of-u" disabled={busy}>
                保存
              </button>
            </div>
          </form>
          {published.length ? (
            <p className="of-error">
              {`このロールの写真のうち${published.length}枚が、サイトで公開になっています（${published.map((f) => f.label).join("・")}）。`}
              {published.some((f) => f.secret) ? "シークレットが公開だと、ほかのページで先に見えてしまいます。" : ""}
              写真の画面で非公開にしてください（ここには非公開のままで出ます）。
            </p>
          ) : null}
          {missing.length ? (
            <p className="of-error">写真が消されたコマがあります（{missing.map((f) => f.label).join("・")}）。</p>
          ) : null}
          <details className="of-redo">
            <summary>組み直す</summary>
            <p>
              <JaPhrases>
                {`シリーズの並びを変えたあとに押します。同じ写真が同じ番号のコマに残るなら、番号札もカードもそのまま使えます。番号が変わったコマは、刷ったカードの番号と合わなくなるので、番号札を新しくします。押したあとに出る番号のカードを刷ってください。${anyOut ? "もう出たコマがあるので、いまは組み直せません。" : ""}`}
              </JaPhrases>
            </p>
            <div className="of-field__row">
              <label className="of-sr" htmlFor={seriesSelectId}>
                シリーズ
              </label>
              <select
                id={seriesSelectId}
                value={seriesId}
                onChange={(e) => setSeriesId(e.target.value ? Number(e.target.value) : "")}
              >
                <option value="">シリーズを選ぶ</option>
                {data.series.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.title}（{s.count}枚）
                  </option>
                ))}
              </select>
              <button type="button" className="of-u" disabled={busy || anyOut} onClick={setup}>
                組み直す
              </button>
            </div>
          </details>
        </>
      ) : (
        <>
          <p>
            Roll {roll} はまだ組んでいません。シリーズを1本選ぶと、その並びのままコマになります（並べ替えはシリーズの画面で）。
            頭と終わりのコマがシークレットです。写真は非公開のままで大丈夫です。
          </p>
          <div className="of-field__row">
            <label className="of-sr" htmlFor={seriesSelectId}>
              シリーズ
            </label>
            <select
              id={seriesSelectId}
              value={seriesId}
              onChange={(e) => setSeriesId(e.target.value ? Number(e.target.value) : "")}
            >
              <option value="">シリーズを選ぶ</option>
              {data.series.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.title}（{s.count}枚）
                </option>
              ))}
            </select>
            <button type="button" className="of-u" disabled={busy} onClick={setup}>
              このシリーズで組む
            </button>
          </div>
        </>
      )}
      <output className="of-owner__status">{done}</output>
      {error ? (
        <p className="of-error" role="alert">
          {error}
        </p>
      ) : null}
    </section>
  );
}

/** カード（55×40mm）を A4 に並べて刷る。QR の部品は、この画面を開いたときだけ読む。 */
function Cards({ roll, frames, onClose }: { roll: string; frames: AdminFrame[]; onClose: () => void }) {
  const [codes, setCodes] = useState<Record<string, { n: number; d: string }>>({});
  const [failed, setFailed] = useState(false);
  const origin = typeof window === "undefined" ? "" : window.location.origin;
  const host = origin.replace(/^https?:\/\//, "");
  // A4 1枚に 3 × 6 = 18 枚。紙ごとに分けて組む（印刷で途中のカードが割れないように）。
  const pages = useMemo(() => {
    const out: AdminFrame[][] = [];
    for (let i = 0; i < frames.length; i += 18) out.push(frames.slice(i, i + 18));
    return out;
  }, [frames]);
  useEffect(() => {
    let live = true;
    void import("qrcode-generator").then(({ default: qrcode }) => {
      if (!live) return;
      const next: Record<string, { n: number; d: string }> = {};
      for (const f of frames) {
        const qr = qrcode(0, "M");
        qr.addData(`${origin}${framePath(f.serial)}`);
        qr.make();
        // 黒い升目を1つの path にする（SVG の文字列は差し込まない）。
        const n = qr.getModuleCount();
        let d = "";
        for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (qr.isDark(y, x)) d += `M${x} ${y}h1v1h-1z`;
        next[f.serial] = { n, d };
      }
      setCodes(next);
    }).catch(() => {
      if (live) setFailed(true);
    });
    return () => {
      live = false;
    };
  }, [frames, origin]);
  return (
    <section className="of-cards" aria-label="カード">
      <div className="of-cards__bar">
        <p>
          {frames.length}枚。A4 に 18 枚ずつ並びます。等倍（100%）で刷り、線で切ります。カードの番号札が QR の先の鍵です。
        </p>
        {failed ? (
          <p className="of-error" role="alert">
            QR を作れませんでした。ページを読み込み直してください。
          </p>
        ) : null}
        <div className="of-actions">
          <button
            type="button"
            className="of-u"
            disabled={failed || !frames.every((f) => codes[f.serial])}
            onClick={() => window.print()}
          >
            印刷する
          </button>
          <button type="button" className="of-u of-u--quiet" onClick={onClose}>
            戻る
          </button>
        </div>
      </div>
      {pages.map((page, i) => (
      <div key={i} className="of-cards__sheet">
        {page.map((f) => (
          <article key={f.serial} className="of-card">
            <div className="of-card__cap">
              <p className="of-card__name">{ONEFRAME_TITLE}</p>
              <p className="of-card__no">
                Roll {roll} · Frame {f.label}
              </p>
              <p className="of-card__one">
                このコマをお売りするのは、この一枚だけです。
                <span>The only print of this frame for sale.</span>
              </p>
              <p className="of-card__serial">{f.serial}</p>
            </div>
            <div className="of-card__qr">
              {codes[f.serial] ? (
                <svg viewBox={`0 0 ${codes[f.serial]!.n} ${codes[f.serial]!.n}`} aria-hidden="true" shapeRendering="crispEdges">
                  <path d={codes[f.serial]!.d} fill="currentColor" />
                </svg>
              ) : (
                <span className="of-card__qr-wait" />
              )}
              <p>
                届いた場所を残す
                <span>{`${host}${framePath(f.serial)}`}</span>
              </p>
            </div>
          </article>
        ))}
      </div>
      ))}
    </section>
  );
}

/** 組んだ・組み直したときの知らせ。刷り直すカードの番号を出す。 */
function setupMessage(redo: boolean, body: unknown): string {
  const b = (body ?? {}) as { frames?: number; reprint?: string[]; dropped?: number };
  const reprint = Array.isArray(b.reprint) ? b.reprint : [];
  const dropped = typeof b.dropped === "number" ? b.dropped : 0;
  const head = `${redo ? "組み直しました" : "組みました"}（${b.frames ?? 0}コマ）。`;
  if (!redo) return head;
  if (reprint.length === 0 && dropped === 0) return `${head}刷ったカードは、そのまま使えます。`;
  const parts = [head];
  if (reprint.length) parts.push(`新しく刷るカード：${reprint.join("・")}（このコマの前のカードは使えません）。`);
  if (dropped) parts.push(`外した写真のカード${dropped}枚も、使えなくなりました。`);
  return parts.join("");
}

function LoadFailed({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="of of--failed">
      <Title title={ONEFRAME_TITLE} />
      <main className="of-main of-main--failed">
        <p role="alert">
          <JaPhrases>読み込めませんでした。電波のよい所で、もう一度お試しください。</JaPhrases>
        </p>
        <button type="button" className="of-u" onClick={onRetry}>
          もう一度読む
        </button>
      </main>
      <SiteFoot />
    </div>
  );
}

function SiteFoot() {
  const { data } = useQuery({
    queryKey: ["settings"],
    queryFn: async () => jsonOrThrow(await api.settings.$get()),
  });
  return (
    <footer className="of-foot">
      <Link href="/">{data?.siteName || "Home"}</Link>
      <span>{ONEFRAME_TITLE_EN}</span>
    </footer>
  );
}

function RollView({ roll, notFound }: { roll: string; notFound: React.ReactNode }) {
  const owner = useOwner();
  const publicQ = useQuery({
    queryKey: ["oneframe", "roll", roll],
    queryFn: async (): Promise<PublicRoll | null> => {
      const res = await api.oneframe.rolls[":roll"].$get({ param: { roll } });
      if (res.status === 404) return null;
      return jsonOrThrow(res) as Promise<PublicRoll>;
    },
  });
  const adminQ = useQuery({
    queryKey: ["admin", "oneframe", roll],
    enabled: owner,
    queryFn: async (): Promise<AdminRoll> => {
      const res: Response = await adminApi.oneframe.rolls[":roll"].$get({ param: { roll } });
      assertAdminOk(res);
      return (await res.json()) as AdminRoll;
    },
  });
  const [open, setOpen] = useState<ViewFrame | null>(null);
  const [cards, setCards] = useState(false);
  // 公開中のロールだと分かってから、1回だけ数える（題を付けたあと）。
  const listed = !!publicQ.data;
  useEffect(() => {
    if (!listed) return;
    const timer = window.setTimeout(() => signalAnalyticsPageReady(rollPath(roll)), 0);
    return () => window.clearTimeout(timer);
  }, [listed, roll]);

  // 持ち主には、公開していないあいだもシークレットも見せる（管理の応答から組む）。
  const frames: ViewFrame[] = useMemo(() => {
    if (owner && adminQ.data) return adminQ.data.frames;
    return publicQ.data?.frames ?? [];
  }, [owner, adminQ.data, publicQ.data]);

  if (publicQ.isPending || (owner && adminQ.isPending)) return <div className="of of--wait" aria-busy="true" />;
  if (!publicQ.data && !(owner && adminQ.data)) {
    // 読み込みの失敗（圏外・サーバーの不具合）は「見つかりませんでした」と分ける。
    const failed = (publicQ.isError && publicQ.data === undefined) || (owner && adminQ.isError);
    if (failed)
      return (
        <LoadFailed
          onRetry={() => {
            void publicQ.refetch();
            if (owner) void adminQ.refetch();
          }}
        />
      );
    return <>{notFound}</>;
  }

  const counts = rollCounts(frames);
  const shopUrl = owner ? (adminQ.data?.roll?.shopUrl ?? null) : (publicQ.data?.shopUrl ?? null);
  const price = owner ? (adminQ.data?.roll?.price ?? null) : (publicQ.data?.price ?? null);

  if (owner && cards && adminQ.data) {
    return (
      <div className="of of--cards">
        <Cards roll={roll} frames={adminQ.data.frames} onClose={() => setCards(false)} />
      </div>
    );
  }

  return (
    <div className="of">
      <Title title={`${ONEFRAME_TITLE} Roll ${roll}`} />
      <header className="of-head">
        <Link href="/" className="of-home">
          ← {ONEFRAME_TITLE_EN}
        </Link>
      </header>
      <main className="of-main">
        {owner && adminQ.data ? <OwnerPanel roll={roll} data={adminQ.data} onCards={() => setCards(true)} /> : null}
        {frames.length ? (
          <>
            <h1 className="of-title">
              {ONEFRAME_TITLE}
              <span className="of-en">Roll {roll}</span>
            </h1>
            <p className="of-lede">
              <JaPhrases>{`フィルム1本の、${frames.length}コマ。1回引くと、どれか1コマのプリントが届きます。どのコマも、お売りするプリントは1枚だけで、出たコマはもう出ません。`}</JaPhrases>
            </p>
            <dl className="of-counts">
              <div>
                <dt>箱の中</dt>
                <dd>{counts.home}</dd>
              </div>
              <div>
                <dt>出た</dt>
                <dd>{counts.out}</dd>
              </div>
              <div className="is-lit">
                <dt>灯った</dt>
                <dd>{counts.lit}</dd>
              </div>
            </dl>
            <p className="of-odds">
              <JaPhrases>
                {counts.home > 0
                  ? `どのコマも 1/${counts.home}（${chancePercent(counts.home)}%）。シークレットは${counts.secretsHome}コマ残っています。`
                  : "すべてのコマが出ました。"}
              </JaPhrases>
            </p>
            {shopUrl && counts.home > 0 ? (
              <div className="of-buy">
                <a className="of-u of-u--big" href={shopUrl} target="_blank" rel="noopener">
                  BASE で引く
                </a>
                {/* 通信販売の広告として、値段と返品の決まりをここにも書き、くわしい表記は BASE の商品ページへ案内する
                    （BASE の商品ページの下に、特定商取引法に基づく表記へのリンクがある）。 */}
                <p className="of-buy__terms">
                  {price ? (
                    <span className="of-buy__price">
                      <JaPhrases>{`1回 ${formatYen(price)}円（税込・国内送料込み。お支払い方法によっては、手数料がかかります）。`}</JaPhrases>
                    </span>
                  ) : null}
                  <JaPhrases>引いたあとの取り消しと、ご都合による返品はできません。お届けの時期・お支払い・特定商取引法に基づく表記は、</JaPhrases>
                  <a href={shopUrl} target="_blank" rel="noopener">
                    BASE のページ
                  </a>
                  にあります。
                </p>
              </div>
            ) : null}
            <Sheet frames={frames} onOpen={setOpen} owner={owner} />
            <p className="of-legend">
              <JaPhrases>
                薄いコマは、もう出たコマ。朱の名前は、届いた人が残した場所。黒いコマはシークレット（ロールの頭と終わり）で、写真は出たあともここでは伏せたままです。
              </JaPhrases>
            </p>
            <section className="of-rules" aria-labelledby="of-rules-h">
              <h2 id="of-rules-h">決まりごと</h2>
              <ul>
                <li><JaPhrases>ハズレはありません。どのコマも同じ値段です。</JaPhrases></li>
                <li><JaPhrases>残りの数と確率は、いつもその時の数で出しています。</JaPhrases></li>
                <li><JaPhrases>シークレットは、ロールの頭と終わりの2コマ。写真は引いた人にだけお見せし、出たあともここでは伏せたままです。</JaPhrases></li>
                <li><JaPhrases>揃えた人への特典や、買い取り・換金はありません。灯る仕組みにも特典は付けません。</JaPhrases></li>
                <li><JaPhrases>プリントに添えるカードの QR から、届いた場所（都道府県か国）を残せます。任意で、名前や住所は残りません。</JaPhrases></li>
                <li><JaPhrases>合成や修整（写っているものを消す・足す）はしていません。</JaPhrases></li>
              </ul>
            </section>
          </>
        ) : null}
      </main>
      <SiteFoot />
      <FrameDialog
        frame={open}
        roll={roll}
        owner={owner}
        rollOpen={owner ? !!adminQ.data?.roll?.isOpen : true}
        onClose={() => setOpen(null)}
      />
    </div>
  );
}

/* ───────────── QR の先 ───────────── */

function PlaceForm({ serial, onLit }: { serial: string; onLit: () => void }) {
  const queryClient = useQueryClient();
  const [place, setPlace] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "error">("idle");
  const [error, setError] = useState("");
  const selectId = useId();
  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    if (!place) {
      setError("場所を選んでください。");
      setState("error");
      return;
    }
    setState("sending");
    setError("");
    let res: Response;
    try {
      // 型付きの道は本文の形を持たないので、展示のひとことと同じく fetch で送る。
      res = await fetch(`/api/oneframe/frames/${encodeURIComponent(serial)}/place`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ place, _gotcha: String(form.get("_gotcha") ?? "") }),
      });
    } catch {
      // 圏外などで届かなかった（ブラウザの英語の文は出さない）。
      setError("つながりませんでした。電波のよい所で、もう一度お願いします。");
      setState("error");
      return;
    }
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as { error?: string } | null;
      setError(body?.error || "いまは受け付けられませんでした。少しあとで、もう一度お願いします。");
      setState("error");
      // もう灯っている・まだ箱の中、のときは、今の状態を読み直して出し直す。
      if (res.status === 409) void queryClient.invalidateQueries({ queryKey: ["oneframe", "frame", serial] });
      return;
    }
    onLit();
  };
  return (
    <form className="of-reach" onSubmit={(e) => void submit(e)} noValidate>
      <label htmlFor={selectId}>このプリントがいまある場所</label>
      <select id={selectId} value={place} onChange={(e) => setPlace(e.target.value)} aria-invalid={state === "error" && !place}>
        <option value="">選ぶ</option>
        <optgroup label="日本">
          {PREFECTURE_PLACES.map((p) => (
            <option key={p.code} value={p.code}>
              {p.ja}
            </option>
          ))}
        </optgroup>
        <optgroup label="ほかの国">
          {COUNTRY_PLACES.map((p) => (
            <option key={p.code} value={p.code}>
              {p.ja}（{p.en}）
            </option>
          ))}
        </optgroup>
      </select>
      {/* 人には見えない欄。埋まっていたら機械の送信。 */}
      <input className="of-trap" type="text" name="_gotcha" tabIndex={-1} autoComplete="off" aria-hidden="true" />
      <button type="submit" className="of-u of-u--big" disabled={state === "sending"}>
        {state === "sending" ? "灯しています" : "灯す"}
        <span className="of-en">Light it</span>
      </button>
      {error ? (
        <p className="of-error" role="alert">
          {error}
        </p>
      ) : null}
    </form>
  );
}

function FrameView({ serial, notFound }: { serial: string; notFound: React.ReactNode }) {
  const queryClient = useQueryClient();
  const q = useQuery({
    queryKey: ["oneframe", "frame", serial],
    queryFn: async (): Promise<PublicFrame | null> => {
      const res = await api.oneframe.frames[":serial"].$get({ param: { serial } });
      if (res.status === 404) return null;
      if (res.status === 429) throw new Error("少し時間をおいて、もう一度お願いします。");
      return jsonOrThrow(res) as Promise<PublicFrame>;
    },
  });
  const [justLit, setJustLit] = useState(false);
  if (q.isPending) return <div className="of of--wait" aria-busy="true" />;
  // 読み込みの失敗（圏外・サーバーの不具合）は「見つかりませんでした」と分ける。カードが偽物に見えないように。
  if (q.isError && q.data === undefined) return <LoadFailed onRetry={() => void q.refetch()} />;
  const f = q.data;
  if (!f) return <>{notFound}</>;
  const where = placeLabel(f.place);
  return (
    <div className="of of--frame">
      <Title title={ONEFRAME_TITLE} />
      <header className="of-head">
        <Link href={rollPath(f.roll)} className="of-home">
          ← {ONEFRAME_TITLE} · Roll {f.roll}
        </Link>
      </header>
      <main className="of-main of-main--frame">
        <figure className="of-print of-print--page" style={printStyle(f.photo)}>
          <div className="of-print__img">
            {f.photo ? (
              <DevelopImg photo={f.photo} preset="lightbox" sizes="(max-width: 640px) 88vw, 520px" alt={`Roll ${f.roll} Frame ${f.label}`} />
            ) : (
              <div className="of-print__veil">
                <span>secret</span>
              </div>
            )}
          </div>
          <figcaption>
            <span>
              Roll {f.roll} · Frame {f.label}
            </span>
            <span>{f.secret ? "secret" : `${f.no + 1} / ${f.total}`}</span>
          </figcaption>
        </figure>
        <div className="of-frame-text">
          {f.status === "home" ? (
            <p>
              <JaPhrases>{f.secret ? "シークレット。中身は、出た人だけが見られます。" : "このコマは、まだ箱の中にあります。"}</JaPhrases>
            </p>
          ) : (
            <>
              <p className="of-one">
                <JaPhrases>このコマをお売りするのは、この一枚だけです。</JaPhrases>
                <span className="of-en">The only print of this frame for sale.</span>
              </p>
              {f.status === "lit" ? (
                <p className="of-lit" role={justLit ? "status" : undefined}>
                  {justLit ? "灯りました。" : ""}このコマは、<b>{where}</b>で灯っています。
                  <span className="of-en">This frame lives in {placeLabel(f.place, "en")}.</span>
                </p>
              ) : (
                <>
                  <p>
                    <JaPhrases>
                      届きましたか。いまこのプリントがある場所を選ぶと、ラインナップのこのコマが、その名前で灯ります。残るのは都道府県か国の名前だけで、お名前や住所は残りません。選べるのは一度だけです。
                    </JaPhrases>
                    <span className="of-en">Choose where this print lives now, and its frame lights up on the roll.</span>
                  </p>
                  <PlaceForm
                    serial={serial}
                    onLit={() => {
                      setJustLit(true);
                      void queryClient.invalidateQueries({ queryKey: ["oneframe"] });
                    }}
                  />
                </>
              )}
            </>
          )}
          <p>
            <Link href={rollPath(f.roll)} className="of-u of-u--quiet">
              ラインナップを見る
            </Link>
          </p>
        </div>
      </main>
      <SiteFoot />
    </div>
  );
}

export default function OneframePage({
  roll,
  serial,
  notFound,
}: {
  roll?: string;
  serial?: string;
  notFound: React.ReactNode;
}) {
  if (roll) return <RollView roll={roll} notFound={notFound} />;
  if (serial) return <FrameView serial={serial} notFound={notFound} />;
  return <>{notFound}</>;
}
