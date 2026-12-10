import { describe, expect, test } from "bun:test";
import { resolveVolumePreview } from "./volume-preview";

describe("新しい形の下書き（?design=volume）", () => {
  test("住所で頼まれたら下書きを見始め、タブに覚えさせる", () => {
    expect(resolveVolumePreview("?design=volume", null)).toEqual({ on: true, write: "1" });
  });

  test("何も付いていなければ、覚えている間は下書きを続ける", () => {
    expect(resolveVolumePreview("", "1")).toEqual({ on: true, write: undefined });
    expect(resolveVolumePreview("?c=portrait", "1").on).toBe(true);
    expect(resolveVolumePreview("", null)).toEqual({ on: false, write: undefined });
  });

  test("ほかの値を指定したら下書きをやめる", () => {
    expect(resolveVolumePreview("?design=classic", "1")).toEqual({ on: false, write: "" });
    expect(resolveVolumePreview("?design=develop", "1")).toEqual({ on: false, write: "" });
  });
});
