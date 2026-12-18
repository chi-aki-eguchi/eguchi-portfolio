import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { PageTitle } from "../components/PageTitle";
import { api, jsonOrThrow } from "../lib/api";
import { CLIENT_SITE_FALLBACKS } from "../lib/site-fallbacks";
import { usePageEntrance } from "../hooks/usePageEntrance";
import { usePageLanguage } from "../hooks/usePageLanguage";
import { InquiryCta } from "../components/InquiryCta";
import { safeHref } from "../lib/utils";
import {
  profilePhotoLayout,
  profilePhotoSizes,
  profilePhotoSrc,
  profilePhotoSrcSet,
} from "../../shared/profile-photo";
import { JaPhrases } from "../components/JaPhrases";

const CJK_TEXT = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;

// EN settings are owner-entered text. A pasted bilingual draft used to expose
// its Japanese/Traditional-Chinese paragraphs on /en/about. Keep complete
// Latin-script lines and omit untranslated lines instead of switching the page
// language mid-way through the biography.
function englishOnly(value: string | null | undefined): string {
  return (value ?? "")
    .split(/\n{2,}/)
    .map((paragraph) =>
      paragraph
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line && !CJK_TEXT.test(line))
        .join("\n"),
    )
    .filter(Boolean)
    .join("\n\n");
}

function englishInline(
  value: string | null | undefined,
  fallback: string,
): string {
  return englishOnly(value).replace(/\s*\n+\s*/g, " ").trim() || fallback;
}

const readableBodyStyle = {
  fontSize: "max(0.875rem, var(--body-size, 0.875rem))",
  lineHeight: "max(1.75, var(--body-leading, 2))",
  letterSpacing: "var(--body-tracking, 0.01em)",
} as const;

export default function ProfilePage({
  language = "ja",
  embedded = false,
  part = "all",
  onIntroReady,
}: {
  /**
   * 新しい構成の Info で、料金と依頼を間に挟むために2つに分けて出す（2026-10-13）。
   * intro＝写真・名前・自己紹介・SNS、more＝note の記事とプリント。all（既定）は今までどおり全部。
   * 以前は自己紹介 → note の記事 → 料金 → 依頼の順で、扉に「料金と依頼」と書いてあるのに、
   * 料金まで スマホで3画面ぶん送る必要があった。
   */
  part?: "all" | "intro" | "more";
  language?: "ja" | "en";
  /** 依頼のページを続けて出すとき（新しい構成の Info）。すぐ下にフォームがあるので「お問い合わせ」への案内は出さない。 */
  embedded?: boolean;
  /** Info は自己紹介の高さが決まってから依頼の位置へ移動する。 */
  onIntroReady?: (ready: boolean) => void;
}) {
  usePageLanguage(language);
  const english = language === "en";
  const [brokenPhotoUrl, setBrokenPhotoUrl] = useState<string | null>(null);
  // 写真が文の上にあるとき、写真が届いた URL と、待つのをやめた URL。
  const [loadedPhotoUrl, setLoadedPhotoUrl] = useState<string | null>(null);
  const [gaveUpPhotoUrl, setGaveUpPhotoUrl] = useState<string | null>(null);
  const [wide, setWide] = useState(
    () => typeof window.matchMedia === "function" && window.matchMedia("(min-width: 768px)").matches,
  );
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia("(min-width: 768px)");
    const on = () => setWide(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  const { data: settings, isLoading: settingsLoading } = useQuery({
    queryKey: ["settings"],
    queryFn: async () => jsonOrThrow(await api.settings.$get()),
  });
  const data = settings;

  // J1: latest note posts (server-fetched + cached). Empty on failure/disabled.
  // note.com entries currently have no translated feed. Showing their Japanese
  // titles and excerpts on the English profile recreates the same language leak
  // even when the biography itself is translated.
  const noteOn = !english && data?.noteEnabled === "on";
  const { data: noteData } = useQuery({
    queryKey: ["note-posts"],
    queryFn: async () => jsonOrThrow(await api["note-posts"].$get()),
    enabled: noteOn,
    staleTime: 10 * 60_000,
  });
  const notePosts = noteData?.posts ?? [];

  // K1: print store link (external). Shown only when enabled + URL present.
  const printOn = data?.printEnabled === "on" && !!data?.printStoreUrl;

  const bio = english
    ? englishOnly(data?.profileBioEn)
    : (data?.profileBio ?? "");
  const statement = english
    ? englishOnly(data?.profileStatementEn)
    : (data?.profileStatement ?? "");
  const gear = (data?.profileGear ?? "")
    .split("\n")
    .map((l) => l.trim())
    .filter((line) => line && (!english || !CJK_TEXT.test(line)));
  const nameJa = data?.profileName ?? CLIENT_SITE_FALLBACKS.profileName;
  const nameEn = data?.profileNameEn ?? CLIENT_SITE_FALLBACKS.profileNameEn;
  const displayName = english
    ? englishInline(nameEn, CLIENT_SITE_FALLBACKS.profileNameEn)
    : nameJa;
  const pageLabel = english
    ? englishInline(data?.profileLabel, "About")
    : data?.profileLabel ?? "Profile";
  const printDescription = english
    ? englishOnly(data?.printDescription)
    : data?.printDescription ?? "";
  const printLabel = english
    ? englishInline(data?.printStoreLabel, "View prints")
    : data?.printStoreLabel || "プリントを購入する";

  const hasSns =
    data?.profileInstagram || data?.profileTwitter || data?.profileNote;

  // About の構成。買った人のサイトが全部同じ形にならないよう、写真と文章の
  // 関係そのものを選べるようにする（色や大きさだけでは骨格が変わらない）。
  //   side  — 写真左・本文右（既定。従来どおり）
  //   stack — 写真を本文幅いっぱいに置き、その下に名前と文章
  //   quiet — 写真を出さず、名前と文章だけ
  // 写真が無い（未設定・読み込み失敗）ときは、どれを選んでいても quiet で描く。
  // 従来は空の灰色の四角を場所取りしていたが、それは「作りかけに見える」
  // （admin-renewal-goal 到達点(6)）だけで、誰の役にも立っていなかった。
  const hasPhoto = !!data?.profilePhotoUrl && data.profilePhotoUrl !== brokenPhotoUrl;
  const requestedLayout = profilePhotoLayout(data?.profileLayout);
  const layout = hasPhoto ? requestedLayout : "quiet";

  // **写真が文の上にあるときは、写真が届くまで文を見せない**（2026-10-02）。写真の
  // 縦横の比は設定に無いので、届くまで写真の高さは 0。先に出た文が、届いた瞬間に
  // 写真の高さぶん押し下げられていた（本番のスマホ・4G 相当で y=101→387、ずれ 0.268）。
  // 写真と文をいっしょに出す。届かないときも 2.5 秒で文を出し、そのときは写真に仮の
  // 枠を取る（遅い回線で文を待たせすぎず、届いたときのずれも小さく）。
  // PC の「写真左・文右」では写真が文を押さないので待たない。
  const photoAbove = hasPhoto && (layout === "stack" || (layout === "side" && !wide));
  const photoUrl = data?.profilePhotoUrl ?? "";
  const waiting = photoAbove && loadedPhotoUrl !== photoUrl;
  const holdBio = waiting && gaveUpPhotoUrl !== photoUrl;
  const provisionalPhoto = waiting && gaveUpPhotoUrl === photoUrl;
  useEffect(() => {
    onIntroReady?.(!settingsLoading && !holdBio);
  }, [settingsLoading, holdBio, onIntroReady]);
  useEffect(() => {
    if (!holdBio) return;
    const timer = window.setTimeout(() => setGaveUpPhotoUrl(photoUrl), 2500);
    return () => window.clearTimeout(timer);
  }, [holdBio, photoUrl]);

  const photoImg = data?.profilePhotoUrl ? (
    <img
      // 幅の候補と sizes は HTML の先頭の先読み（api/ogp.ts）と同じ物を使う。
      src={profilePhotoSrc(data.profilePhotoUrl)}
      srcSet={profilePhotoSrcSet(data.profilePhotoUrl)}
      sizes={profilePhotoSizes(layout === "stack" ? "stack" : "side")}
      alt={displayName}
      decoding="async"
      fetchPriority="high"
      // 先に読み込み済み（2度目の表示）でも取りこぼさないよう、付いた時点でも確かめる。
      ref={(img) => {
        if (img?.complete && img.naturalWidth > 0) setLoadedPhotoUrl(data.profilePhotoUrl);
      }}
      onLoad={() => setLoadedPhotoUrl(data.profilePhotoUrl)}
      onError={() => setBrokenPhotoUrl(data.profilePhotoUrl)}
      // 待つのをやめたあと届くまでは、仮の枠で場所を取る（届いたら写真の比へ）。
      style={
        provisionalPhoto
          ? { aspectRatio: layout === "stack" ? "3 / 2" : "4 / 5", background: "var(--photo-placeholder)" }
          : undefined
      }
      className={
        layout === "stack"
          ? "block w-full h-auto max-w-full"
          : // 写真は角を丸めない（トークンの「the frame principle」）。ここだけ
            // rounded-lg が付いていて、同じ画面の JOURNAL のサムネイルや
            // ギャラリーの写真と角の形が違っていた。影も写真用の共通トークンへ。
            "block w-full h-auto max-w-full shadow-[var(--shadow-photo)]"
      }
    />
  ) : null;
  // Re-run entrance observer when settings OR note data arrive so all
  // conditionally-rendered sections (Statement, Equipment, Journal) fade in
  // instead of staying invisible. noteData is fetched after settings, so
  // without it the Journal section mounts after the observer last ran and
  // stays at opacity:0.
  // 写真を待つあいだ出さなかった中身も、出たときにふわっと入るよう数え直す。
  const entranceRef = usePageEntrance([data, noteData, holdBio]);


  // **設定が届くまで本文を描かない。**このページの中身（写真・文・見出しの
  // 大きさ・余白）は、全部その設定から来る。先に描くと、届いた瞬間に版面を
  // 組み直すことになる。実測（2026-08-30）では二段組が y=231→137 へ 94px
  // 跳ね、締めの帯ごと下へ流れていた（CLS 0.116）。
  // 1画面ぶん場所だけ取って待つ（`.site-page-hold`）。フックはすべてこの上に
  // あるので、ここで返しても呼び出し順は変わらない。
  if (settingsLoading) {
    // 続きの部分（more）は、場所を取って待たない（上に依頼のフォームがあり、押し下げる物が無い）。
    if (part === "more") return null;
    return (
      <section
        className="profile-page max-w-3xl mx-auto site-page site-page-top site-page-hold"
        aria-hidden="true"
      />
    );
  }
  const showJournal = (part === "more" || !holdBio) && noteOn && notePosts.length > 0;
  const showPrint = (part === "more" || !holdBio) && printOn;
  // 続きの部分に出す物が無ければ、何も置かない（空の箱が余白になる）。
  if (part === "more" && !showJournal && !showPrint) return null;

  return (
    <section
      lang={language}
      /* note の記事一覧は設定より後に届く。届いた瞬間に JOURNAL の段が生まれ、
         **その時点で画面に出ている締めの帯を押しのける**（実測 2026-08-31:
         帯が y=537 から画面外へ飛び、ズレ 0.063）。基準内ではあるが、読んで
         いる最中に動くことに変わりはない。届くまで1画面ぶん場所を取り、
         帯を最初から画面の外に置く（`.site-page-hold`）。 */
      className={
        part === "more"
          ? "profile-page max-w-3xl mx-auto site-page pb-12 md:pb-20"
          : `profile-page max-w-3xl mx-auto site-page site-page-top pb-12 md:pb-20 min-h-[60vh] ${
              (part === "all" && noteOn && noteData === undefined) || holdBio ? "site-page-hold" : ""
            }`
      }
      data-profile-part={part === "all" ? undefined : part}
      ref={entranceRef}
    >
      {part !== "more" && <PageTitle className="mb-8">{pageLabel}</PageTitle>}

      {part !== "more" && (
      <div
        className={
          layout === "side"
            ? "grid md:grid-cols-[300px_1fr] gap-8 md:gap-10 items-start"
            : "block"
        }
        data-profile-layout={layout}
      >
        {/* Photo — quiet では出さない */}
        {layout !== "quiet" && (
          <div className={layout === "stack" ? "page-entrance mb-10" : "page-entrance"}>
            {photoImg}
          </div>
        )}

        {/* Bio */}
        {/* min-w-0: grid の子は既定で min-width:auto なので、中身が折り返せない
            とき列そのものが広がる。下の break-words と両方要る。 */}
        {!holdBio && (
          <div className="profile-bio pt-1 flex flex-col min-w-0">
            <h2
              /* break-words が無いと、折り返せない長い名前（URL を貼った等）で
                 About が横に伸びる。実測 320px の画面で 1650px まで広がっていた。
                 TOP の作家名には元から付いている。 */
              className="font-bold tracking-[0.03em] text-[var(--foreground)] break-words page-entrance page-entrance-delay-1"
              style={{
                // quiet は写真が無いぶん、名前を大きくして紙面の芯にする。
                // 同じ大きさのままだと「写真が抜け落ちた side」に見える。
                fontSize:
                  layout === "quiet"
                    ? "calc(var(--heading-size, 1.25rem) * 1.6)"
                    : "var(--heading-size, 1.25rem)",
              }}
            >
              {displayName}
            </h2>
            {!english && (
              <p className="font-en text-sm tracking-[0.04em] text-[color:var(--text-quiet)] mt-1 break-words page-entrance page-entrance-delay-1">
                {nameEn}
              </p>
            )}

            {bio ? (
              <div className="mt-8 space-y-3 page-entrance page-entrance-delay-2">
                {bio
                  .split("\n")
                  .filter(Boolean)
                  .map((line, i) => (
                    <p
                      key={i}
                      className={`profile-bio__text text-[color:var(--text-quiet)] break-words ${english ? "font-en" : "ja-prose"}`}
                      style={readableBodyStyle}
                    >
                      <JaPhrases>{line}</JaPhrases>
                    </p>
                  ))}
              </div>
            ) : (
              <div className="mt-8 page-entrance page-entrance-delay-2">
                <p
                  className="profile-bio__text text-[color:var(--text-quiet)] italic break-words"
                  style={readableBodyStyle}
                >
                  {english
                    ? englishInline(settings?.heroSubtitle, "Photographer")
                    : settings?.heroSubtitle || "Photographer"}
                </p>
              </div>
            )}

            {/* E5: Statement (作家ステートメント) — 空欄なら非表示 */}
            {statement && (
              <div className="mt-10 page-entrance page-entrance-delay-2">
                <h3 className="profile-label font-en uppercase text-[length:var(--text-note)] tracking-[0.14em] text-[color:var(--text-quiet)] mb-3">
                  Statement
                </h3>
                <div className="space-y-3">
                  {statement
                    .split(/\n{2,}/)
                    .filter(Boolean)
                    .map((para, i) => (
                      <p
                        key={i}
                        className={`profile-bio__text text-[color:var(--text-quiet)] text-pretty break-words ${english ? "font-en" : "ja-prose"}`}
                        style={readableBodyStyle}
                      >
                        <JaPhrases>{para.replace(/\n/g, " ")}</JaPhrases>
                      </p>
                    ))}
                </div>
              </div>
            )}

            {/* E5: Equipment (使用機材) — 空欄なら非表示 */}
            {gear.length > 0 && (
              <div className="mt-10 page-entrance page-entrance-delay-2">
                <h3 className="profile-label font-en uppercase text-[length:var(--text-note)] tracking-[0.14em] text-[color:var(--text-quiet)] mb-3">
                  Equipment
                </h3>
                <ul className="space-y-1.5">
                  {gear.map((item, i) => (
                    <li
                      key={i}
                      className="font-en text-[color:var(--text-quiet)] break-words"
                      style={{
                        fontSize: "var(--body-size, 0.8125rem)",
                        letterSpacing: "0.02em",
                      }}
                    >
                      {item}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div className="flex-1" />

            {hasSns && (
              <div className="flex gap-5 mt-10 pt-6 border-t border-[rgba(var(--foreground-rgb),0.06)] page-entrance page-entrance-delay-2">
                {data?.profileInstagram && (
                  <a
                    href={safeHref(data.profileInstagram)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="profile-sns tap-target font-en text-xs tracking-[0.04em] text-[color:var(--text-quiet)] hover:text-[rgba(var(--foreground-rgb),0.60)] nav-link-luxury transition-colors duration-300 py-1.5"
                  >
                    {english ? "Instagram" : data?.snsLabelInstagram ?? "Instagram"}
                  </a>
                )}
                {data?.profileTwitter && (
                  <a
                    href={safeHref(data.profileTwitter)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="profile-sns tap-target font-en text-xs tracking-[0.04em] text-[color:var(--text-quiet)] hover:text-[rgba(var(--foreground-rgb),0.60)] nav-link-luxury transition-colors duration-300 py-1.5"
                  >
                    {english ? "X" : data?.snsLabelTwitter ?? "X"}
                  </a>
                )}
                {data?.profileNote && (
                  <a
                    href={safeHref(data.profileNote)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="profile-sns tap-target font-en text-xs tracking-[0.04em] text-[color:var(--text-quiet)] hover:text-[rgba(var(--foreground-rgb),0.60)] nav-link-luxury transition-colors duration-300 py-1.5"
                  >
                    {english ? "note" : data?.snsLabelNote ?? "note"}
                  </a>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      )}

      {/* J1: Journal — latest note posts as cards (thumbnail + date + title + excerpt).
          Hidden if disabled or fetch returned nothing. */}
      {part !== "intro" && showJournal && (
        <div className="profile-journal mt-12 md:mt-16 pt-8 border-t border-[rgba(var(--foreground-rgb),0.06)] page-entrance">
          <h3 className="profile-label font-en uppercase text-[length:var(--text-note)] tracking-[0.14em] text-[color:var(--text-quiet)] mb-8">
            Journal
          </h3>
          <div className="profile-journal__list grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-8 gap-y-10">
            {notePosts.map((post) => (
              <a
                key={post.link}
                href={safeHref(post.link)}
                target="_blank"
                rel="noopener noreferrer"
                className="profile-journal__entry group block"
              >
                <JournalThumb src={post.thumbnail} alt={post.title || ""} />
                {/* Date */}
                {post.date && (
                  <p className="profile-journal__date font-en text-[length:var(--text-note)] tracking-[0.10em] text-[color:var(--text-quiet)] mb-2">
                    {formatNoteDate(post.date)}
                  </p>
                )}
                {/* Title — 2行ぶんの高さを確保する。題名が1行の札と2行の札が
                    混ざると、その下の抜粋の開始位置が札ごとに上下してしまい、
                    横に並べたときに揃って見えない（実測で19pxずれていた）。 */}
                <p
                  className="profile-journal__title line-clamp-2 text-[rgba(var(--foreground-rgb),0.68)] group-hover:text-[rgba(var(--foreground-rgb),0.88)] transition-colors duration-300 mb-2"
                  style={{
                    fontSize: "var(--body-size, 0.875rem)",
                    lineHeight: "1.6",
                    letterSpacing: "0.01em",
                    minHeight: "3.2em",
                  }}
                >
                  <JaPhrases>{post.title}</JaPhrases>
                </p>
                {/* Excerpt — first ~120 chars, 2-line clamp */}
                {post.excerpt && (
                  <p
                    className="profile-journal__excerpt line-clamp-2 text-[color:var(--text-quiet)]"
                    style={{
                      fontSize: "0.78rem",
                      lineHeight: "1.75",
                      letterSpacing: "0.01em",
                    }}
                  >
                    <JaPhrases>{post.excerpt}</JaPhrases>
                  </p>
                )}
              </a>
            ))}
          </div>
          {data?.profileNote && (
            <a
              href={safeHref(data.profileNote)}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-block mt-8 font-en text-xs tracking-[0.06em] text-[color:var(--text-quiet)] hover:text-[rgba(var(--foreground-rgb),0.60)] nav-link-luxury transition-colors duration-300 py-1.5"
            >
              {data?.snsLabelNote ?? "note"} →
            </a>
          )}
        </div>
      )}

      {/* K1: Prints — quiet external store link. Hidden unless enabled + URL set. */}
      {part !== "intro" && showPrint && (
        <div data-about-print className="mt-16 md:mt-20 pt-12 border-t border-[rgba(var(--foreground-rgb),0.06)] page-entrance">
          <h3 className="profile-label font-en uppercase text-[length:var(--text-note)] tracking-[0.14em] text-[color:var(--text-quiet)] mb-4">
            Prints
          </h3>
          {printDescription && (
            <p
              className={`text-[color:var(--text-quiet)] mb-5 whitespace-pre-line break-words ${english ? "font-en" : "ja-prose"}`}
              style={readableBodyStyle}
            >
              <JaPhrases>{printDescription}</JaPhrases>
            </p>
          )}
          <a
            href={safeHref(data?.printStoreUrl ?? "")}
            target="_blank"
            rel="noopener noreferrer"
            data-analytics-event="print_store_click"
            className="works-cta font-en"
          >
            {printLabel}
          </a>
        </div>
      )}

      {/* **締めの帯は、上の中身が出そろってから出す。**
          この帯はこの節の中にあるので、節に高さを持たせても押し下がらない
          （`min-height` は中の要素を動かさない。2026-08-31 にそこで一度
          外した）。note の記事が後から届くと JOURNAL の段が生まれ、**画面に
          出ている帯を押しのける**（実測: 帯が y=537 から画面外へ）。
          出そろってから出せば、動くものが無い。 */}
      {!embedded && !holdBio && (!noteOn || noteData !== undefined) && <InquiryCta language={language} />}
    </section>
  );
}

// note's pubDate is RFC-822; show a short ja-style date, falling back to raw text.
/**
 * note の記事の絵（3:2）。絵が無い記事と、絵を読めなかった記事では中身を空にする。
 * 空の箱は styles.css の `.profile-journal__image:empty` で消す —— 灰色の箱だけが
 * 残ると、読み込みに失敗したように見える（2026-12-19、本番の About で 239px の空箱）。
 */
function JournalThumb({ src, alt }: { src?: string | null; alt: string }) {
  const [failed, setFailed] = useState(false);
  return (
    <div className="profile-journal__image aspect-[3/2] overflow-hidden bg-[rgba(var(--foreground-rgb),0.04)] mb-4">
      {src && !failed ? (
        <img
          src={src}
          alt={alt}
          loading="lazy"
          decoding="async"
          onError={() => setFailed(true)}
          className="w-full h-full object-cover transition-transform duration-700 ease-out group-hover:scale-[1.04]"
        />
      ) : null}
    </div>
  );
}

function formatNoteDate(raw: string): string {
  const d = new Date(raw);
  if (isNaN(d.getTime())) return raw;
  return `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, "0")}.${String(d.getDate()).padStart(2, "0")}`;
}
