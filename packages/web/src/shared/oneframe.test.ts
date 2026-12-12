import { describe, expect, test } from "bun:test";
import {
  chancePercent,
  cleanShopUrl,
  COUNTRY_PLACES,
  frameStatus,
  isOneframePath,
  isPlace,
  isSecretFrameNo,
  makeSerial,
  normalizeSerial,
  PREFECTURE_PLACES,
  publicFrameView,
  cleanPrice,
  formatYen,
  rollCounts,
  rollFromPath,
  SERIAL_ALPHABET,
  SERIAL_LENGTH,
  serialFromPath,
} from "./oneframe";

const photo = { url: "/api/images/photos/a.jpg", width: 3000, height: 2000, rotationDeg: 0 };

describe("住所", () => {
  test("ラインナップは2桁のロール番号だけ", () => {
    expect(rollFromPath("/roll/01")).toBe("01");
    expect(rollFromPath("/roll/1")).toBeNull();
    expect(rollFromPath("/roll/01/x")).toBeNull();
  });
  test("QR の先は6字の番号札。手で打った小文字も受け、大文字にそろえる", () => {
    expect(serialFromPath("/f/ABC23456")).toBe("ABC23456");
    expect(serialFromPath("/f/abc23456")).toBe("ABC23456");
    // 読み違えやすい字（0・O・1・I・L）は番号札に無い。
    expect(serialFromPath("/f/ABC230")).toBeNull();
    expect(serialFromPath("/f/ABCO3456")).toBeNull();
    expect(serialFromPath("/f/ABC234565")).toBeNull();
    expect(isOneframePath("/f/ABC23456")).toBe(true);
    expect(isOneframePath("/film")).toBe(false);
  });
});

describe("番号札", () => {
  test("決めた字だけで8字", () => {
    let i = 0;
    const s = makeSerial((n) => (i++ * 7) % n);
    expect(s).toHaveLength(SERIAL_LENGTH);
    expect(SERIAL_LENGTH).toBe(8);
    for (const ch of s) expect(SERIAL_ALPHABET).toContain(ch);
    expect(normalizeSerial(s)).toBe(s);
  });
  test("字の一覧に紛らわしい字が無い", () => {
    for (const ch of "01OIL") expect(SERIAL_ALPHABET).not.toContain(ch);
    expect(new Set(SERIAL_ALPHABET).size).toBe(SERIAL_ALPHABET.length);
  });
});

describe("シークレット", () => {
  test("ロールの頭と終わり", () => {
    expect([0, 1, 36, 37].map((n) => isSecretFrameNo(n, 38))).toEqual([true, false, false, true]);
  });
  test("ラインナップでは、シークレットの写真を出たあとも伏せる", () => {
    for (const state of ["home", "out"]) {
      expect(publicFrameView({ frameNo: 0, secret: true, state, place: null }, photo).photo).toBeNull();
    }
    expect(publicFrameView({ frameNo: 1, secret: false, state: "home", place: null }, photo).photo).toEqual(photo);
  });
  test("QR の先（番号札を持つ人）には、出たあとだけ見せる", () => {
    const at = (state: string) => publicFrameView({ frameNo: 0, secret: true, state, place: null }, photo, { holder: true }).photo;
    expect(at("home")).toBeNull();
    expect(at("out")).toEqual(photo);
  });
});

describe("値段", () => {
  test("1回の値段は 100〜100,000 円の整数。書き方の揺れは受ける", () => {
    expect([1800, "1,800", "¥1800", "1800円", "", null].map(cleanPrice)).toEqual([1800, 1800, 1800, 1800, null, null]);
    expect([99, 100_001, 1800.5, "abc", true].map(cleanPrice)).toEqual([undefined, undefined, undefined, undefined, undefined]);
    expect(formatYen(1800)).toBe("1,800");
  });
});

describe("状態と数", () => {
  test("場所が入ると灯る。箱の中のコマの場所は出さない", () => {
    expect(frameStatus({ state: "out", place: "JP-27" })).toBe("lit");
    expect(frameStatus({ state: "out", place: null })).toBe("out");
    expect(frameStatus({ state: "home", place: "JP-27" })).toBe("home");
    expect(publicFrameView({ frameNo: 3, secret: false, state: "home", place: "JP-27" }, photo).place).toBeNull();
  });
  test("数える", () => {
    const frames = [
      { status: "home" as const, secret: true },
      { status: "home" as const, secret: false },
      { status: "out" as const, secret: false },
      { status: "lit" as const, secret: true },
    ];
    expect(rollCounts(frames)).toEqual({ home: 2, out: 2, lit: 1, secretsHome: 1 });
    expect(chancePercent(31)).toBe("3.2");
    expect(chancePercent(4)).toBe("25");
    expect(chancePercent(0)).toBe("0");
  });
});

describe("場所", () => {
  test("47都道府県と国。重なりが無い", () => {
    expect(PREFECTURE_PLACES).toHaveLength(47);
    expect(PREFECTURE_PLACES[12]).toEqual({ code: "JP-13", ja: "東京", en: "Tokyo" });
    const codes = [...PREFECTURE_PLACES, ...COUNTRY_PLACES].map((p) => p.code);
    expect(new Set(codes).size).toBe(codes.length);
    expect(isPlace("TW")).toBe(true);
    expect(isPlace("JP-48")).toBe(false);
    expect(isPlace("<b>")).toBe(false);
  });
});

test("売り場の住所は https だけ", () => {
  expect(cleanShopUrl("https://example.base.shop/items/1")).toBe("https://example.base.shop/items/1");
  expect(cleanShopUrl("")).toBeNull();
  expect(cleanShopUrl("http://example.com")).toBeUndefined();
  expect(cleanShopUrl("javascript:alert(1)")).toBeUndefined();
});
