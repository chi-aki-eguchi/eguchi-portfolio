/**
 * ひとコマ東京（2026-12-12、オーナー「ガチャはおもろそう」「ラインナップ（プラスもしかしたらシークレットとか？）を
 * 見せてネットでガチャさせて、実際出た写真のオリジナルプリントを郵送でお届け」）。
 *
 * フィルム1本（ロール）のコマを、1回引くと1枚だけのプリントが届く形で売る。売るのは BASE（くじ形式）で、
 * このサイトにあるのは2つのページだけ:
 * - ラインナップ `/roll/01` … ロールの全コマ。箱の中・出た・灯った が分かる。シークレットの写真は、出たあとも
 *   ここでは伏せる（中身は引いた人だけのもの。QR の先では、出たあとに見せる）。
 * - QR の先 `/f/<番号札>` … プリントに添えるカードの QR。届いた人が場所（都道府県か国）を選ぶと、
 *   ラインナップのそのコマがその名前で灯る。任意で、特典は付けない（景品表示法のカード合わせに当たらないように）。
 *
 * ロール1本 = 管理画面のシリーズ1本（並びはシリーズの画面で決める）。「組む」を押したときに、コマの番号と
 * 番号札をデータベース（oneframe_rolls・oneframe_frames）へ固める。頭と終わりのコマがシークレット。
 * 届いた人の名前・住所・連絡先・IP は持たない。
 *
 * 試しの段階なので、目次・サイトマップ・検索には出さない（ページは noindex）。ロールを「公開」するまでは、
 * どちらのページも「見つかりませんでした」（管理画面にログインしている人には、組む・公開する画面が出る）。
 * API・サーバー・画面がこの決まりを読む。
 */

export const ONEFRAME_TITLE = "ひとコマ東京";
export const ONEFRAME_TITLE_EN = "One frame, Tokyo";

/**
 * 番号札の字。読み違えやすい 0・O・1・I・L は使わない（31字）。8字で約 8,500 億通り。
 * 6字（約 8.9 億通り）では、外れを確かめ続ければ1日ほどで当たりうると見直しで分かった（2026-12-12）。
 * 番号札は灯す権利で、出たシークレットの写真を見る鍵でもあるので、当てられない長さにする。
 */
export const SERIAL_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
export const SERIAL_LENGTH = 8;
const SERIAL_RE = /^[2-9A-HJ-KMNP-Z]{8}$/;

/** 1本のロールのコマの数の範囲（頭と終わりのシークレットのほかに、少なくとも1コマ）。 */
export const ROLL_MIN_FRAMES = 3;
export const ROLL_MAX_FRAMES = 60;

const ROLL_PATH_RE = /^\/roll\/(\d{2})$/;
const FRAME_PATH_RE = /^\/f\/([A-Za-z0-9]{8})$/;

export function isRollId(value: unknown): value is string {
  return typeof value === "string" && /^\d{2}$/.test(value);
}

export function rollPath(roll: string): string {
  return `/roll/${roll}`;
}

export function framePath(serial: string): string {
  return `/f/${serial}`;
}

/** `/roll/01` → "01"。ラインナップのページでなければ null。 */
export function rollFromPath(pathname: string): string | null {
  return pathname.match(ROLL_PATH_RE)?.[1] ?? null;
}

/**
 * `/f/ABC234` → "ABC234"。QR の先でなければ null。
 * カードを見て手で打つ人のために、小文字も受ける（番号札は大文字にそろえる）。
 */
export function serialFromPath(pathname: string): string | null {
  const raw = pathname.match(FRAME_PATH_RE)?.[1];
  return raw ? normalizeSerial(raw) : null;
}

export function isOneframePath(pathname: string): boolean {
  return rollFromPath(pathname) !== null || serialFromPath(pathname) !== null;
}

export function normalizeSerial(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const s = value.trim().toUpperCase();
  return SERIAL_RE.test(s) ? s : null;
}

/** 番号札を1つ作る。randomInt(n) は 0〜n-1 の整数（サーバーでは crypto の乱数）。 */
export function makeSerial(randomInt: (n: number) => number): string {
  let s = "";
  for (let i = 0; i < SERIAL_LENGTH; i++) s += SERIAL_ALPHABET[randomInt(SERIAL_ALPHABET.length)];
  return s;
}

/** コマの番号の書き方（0 → "00"）。 */
export function frameLabel(no: number): string {
  return String(no).padStart(2, "0");
}

/** シークレットのコマか（ロールの頭と終わり）。 */
export function isSecretFrameNo(no: number, total: number): boolean {
  return total >= ROLL_MIN_FRAMES && (no === 0 || no === total - 1);
}

export type FrameState = "home" | "out";
/** 見る人に見せる状態。lit は「出た」うえで、届いた場所が残っているもの。 */
export type FrameStatus = "home" | "out" | "lit";

export function frameStatus(frame: { state: string; place?: string | null }): FrameStatus {
  if (frame.state !== "out") return "home";
  return frame.place && isPlace(frame.place) ? "lit" : "out";
}

export function isFrameState(value: unknown): value is FrameState {
  return value === "home" || value === "out";
}

/* ── 場所（届いた先）。都道府県は ISO 3166-2:JP、国は ISO 3166-1 の2字。 ── */

export type Place = { code: string; ja: string; en: string };

const PREFECTURES: readonly [string, string][] = [
  ["北海道", "Hokkaido"], ["青森", "Aomori"], ["岩手", "Iwate"], ["宮城", "Miyagi"], ["秋田", "Akita"],
  ["山形", "Yamagata"], ["福島", "Fukushima"], ["茨城", "Ibaraki"], ["栃木", "Tochigi"], ["群馬", "Gunma"],
  ["埼玉", "Saitama"], ["千葉", "Chiba"], ["東京", "Tokyo"], ["神奈川", "Kanagawa"], ["新潟", "Niigata"],
  ["富山", "Toyama"], ["石川", "Ishikawa"], ["福井", "Fukui"], ["山梨", "Yamanashi"], ["長野", "Nagano"],
  ["岐阜", "Gifu"], ["静岡", "Shizuoka"], ["愛知", "Aichi"], ["三重", "Mie"], ["滋賀", "Shiga"],
  ["京都", "Kyoto"], ["大阪", "Osaka"], ["兵庫", "Hyogo"], ["奈良", "Nara"], ["和歌山", "Wakayama"],
  ["鳥取", "Tottori"], ["島根", "Shimane"], ["岡山", "Okayama"], ["広島", "Hiroshima"], ["山口", "Yamaguchi"],
  ["徳島", "Tokushima"], ["香川", "Kagawa"], ["愛媛", "Ehime"], ["高知", "Kochi"], ["福岡", "Fukuoka"],
  ["佐賀", "Saga"], ["長崎", "Nagasaki"], ["熊本", "Kumamoto"], ["大分", "Oita"], ["宮崎", "Miyazaki"],
  ["鹿児島", "Kagoshima"], ["沖縄", "Okinawa"],
];

export const PREFECTURE_PLACES: readonly Place[] = PREFECTURES.map(([ja, en], i) => ({
  code: `JP-${String(i + 1).padStart(2, "0")}`,
  ja,
  en,
}));

/** 国。近い国から。ここに無い国は「ほかの国」。 */
export const COUNTRY_PLACES: readonly Place[] = [
  { code: "TW", ja: "台湾", en: "Taiwan" },
  { code: "KR", ja: "韓国", en: "Korea" },
  { code: "HK", ja: "香港", en: "Hong Kong" },
  { code: "MO", ja: "マカオ", en: "Macau" },
  { code: "CN", ja: "中国", en: "China" },
  { code: "SG", ja: "シンガポール", en: "Singapore" },
  { code: "TH", ja: "タイ", en: "Thailand" },
  { code: "VN", ja: "ベトナム", en: "Vietnam" },
  { code: "PH", ja: "フィリピン", en: "Philippines" },
  { code: "MY", ja: "マレーシア", en: "Malaysia" },
  { code: "ID", ja: "インドネシア", en: "Indonesia" },
  { code: "IN", ja: "インド", en: "India" },
  { code: "AU", ja: "オーストラリア", en: "Australia" },
  { code: "NZ", ja: "ニュージーランド", en: "New Zealand" },
  { code: "US", ja: "アメリカ", en: "United States" },
  { code: "CA", ja: "カナダ", en: "Canada" },
  { code: "MX", ja: "メキシコ", en: "Mexico" },
  { code: "BR", ja: "ブラジル", en: "Brazil" },
  { code: "GB", ja: "イギリス", en: "United Kingdom" },
  { code: "IE", ja: "アイルランド", en: "Ireland" },
  { code: "FR", ja: "フランス", en: "France" },
  { code: "DE", ja: "ドイツ", en: "Germany" },
  { code: "NL", ja: "オランダ", en: "Netherlands" },
  { code: "BE", ja: "ベルギー", en: "Belgium" },
  { code: "CH", ja: "スイス", en: "Switzerland" },
  { code: "AT", ja: "オーストリア", en: "Austria" },
  { code: "IT", ja: "イタリア", en: "Italy" },
  { code: "ES", ja: "スペイン", en: "Spain" },
  { code: "PT", ja: "ポルトガル", en: "Portugal" },
  { code: "SE", ja: "スウェーデン", en: "Sweden" },
  { code: "NO", ja: "ノルウェー", en: "Norway" },
  { code: "DK", ja: "デンマーク", en: "Denmark" },
  { code: "FI", ja: "フィンランド", en: "Finland" },
  { code: "PL", ja: "ポーランド", en: "Poland" },
  { code: "CZ", ja: "チェコ", en: "Czechia" },
  { code: "GR", ja: "ギリシャ", en: "Greece" },
  { code: "TR", ja: "トルコ", en: "Türkiye" },
  { code: "AE", ja: "アラブ首長国連邦", en: "United Arab Emirates" },
  { code: "ZA", ja: "南アフリカ", en: "South Africa" },
  { code: "XX", ja: "ほかの国", en: "Elsewhere" },
];

const PLACE_BY_CODE = new Map<string, Place>(
  [...PREFECTURE_PLACES, ...COUNTRY_PLACES].map((p) => [p.code, p]),
);

export function isPlace(value: unknown): value is string {
  return typeof value === "string" && PLACE_BY_CODE.has(value);
}

export function placeOf(code: string | null | undefined): Place | null {
  return code ? (PLACE_BY_CODE.get(code) ?? null) : null;
}

/* ── 見る人に出す形 ── */

/** ラインナップ・QR の先に出す写真。公開の写真の一覧と同じく、管理専用の列は出さない。 */
export type OneframePhoto = {
  url: string;
  width: number | null;
  height: number | null;
  rotationDeg: number;
};

export type PublicRollFrame = {
  no: number;
  label: string;
  secret: boolean;
  status: FrameStatus;
  /** 灯った場所（lit のときだけ）。 */
  place: string | null;
  /** シークレットが箱の中にあるあいだは null（中身を伏せる）。 */
  photo: OneframePhoto | null;
};

export type PublicRoll = {
  roll: string;
  total: number;
  /** 売り場（BASE）の住所。まだ無ければ null。 */
  shopUrl: string | null;
  /** 1回の値段（円・税込・国内送料込み）。まだ無ければ null。 */
  price: number | null;
  frames: PublicRollFrame[];
};

export type PublicFrame = {
  roll: string;
  no: number;
  label: string;
  total: number;
  secret: boolean;
  status: FrameStatus;
  place: string | null;
  photo: OneframePhoto | null;
};

/** 箱の中の数・出た数・灯った数・箱の中のシークレットの数。 */
export function rollCounts(frames: readonly { status: FrameStatus; secret: boolean }[]) {
  let home = 0;
  let out = 0;
  let lit = 0;
  let secretsHome = 0;
  for (const f of frames) {
    if (f.status === "home") {
      home++;
      if (f.secret) secretsHome++;
    } else {
      out++;
      if (f.status === "lit") lit++;
    }
  }
  return { home, out, lit, secretsHome };
}

/** 「どのコマも 1/n（x%）」の x。小数1桁。 */
export function chancePercent(left: number): string {
  if (left <= 0) return "0";
  const pct = 100 / left;
  return pct >= 10 ? pct.toFixed(0) : pct.toFixed(1);
}

/**
 * 見る人に出すコマの形。シークレットは、箱の中にあるあいだ写真を伏せる。
 * 灯った場所は lit のときだけ出す。
 */
/**
 * 公開してよい形。シークレットの写真は、ラインナップでは出たあとも伏せる（中身は引いた人だけのもの）。
 * QR の先（holder＝番号札を持つ人）では、箱から出たあとだけ見せる。
 */
export function publicFrameView(
  frame: { frameNo: number; secret: boolean; state: string; place: string | null },
  photo: OneframePhoto | null,
  { holder = false }: { holder?: boolean } = {},
): PublicRollFrame {
  const status = frameStatus(frame);
  const hidden = frame.secret && (!holder || status === "home");
  return {
    no: frame.frameNo,
    label: frameLabel(frame.frameNo),
    secret: frame.secret,
    status,
    place: status === "lit" ? frame.place : null,
    photo: hidden ? null : photo,
  };
}

/** 1回の値段（円・税込）。100〜100,000 の整数。空は null（消す）。正しくなければ undefined。 */
export function cleanPrice(value: unknown): number | null | undefined {
  if (value === null || value === "") return null;
  const n = typeof value === "string" ? Number(value.replace(/[,，円¥\s]/g, "")) : value;
  if (typeof n !== "number" || !Number.isInteger(n) || n < 100 || n > 100_000) return undefined;
  return n;
}

/** 1,800 のように、桁区切りを付ける。 */
export function formatYen(n: number): string {
  return n.toLocaleString("ja-JP");
}


/** 売り場の住所。https だけ、300字まで。空は null（消す）。正しくなければ undefined。 */
export function cleanShopUrl(value: unknown): string | null | undefined {
  if (value === null || value === "") return null;
  if (typeof value !== "string") return undefined;
  const s = value.trim();
  if (!s) return null;
  if (s.length > 300) return undefined;
  try {
    const u = new URL(s);
    return u.protocol === "https:" ? u.toString() : undefined;
  } catch {
    return undefined;
  }
}
