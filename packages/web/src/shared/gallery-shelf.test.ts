import { expect, test } from "bun:test";
import { galleryShelfOf } from "./gallery-shelf";

const open = new Set([2, 5]);

test("どの作品にも入っていない写真は「一枚ずつ」", () => {
  expect(galleryShelfOf({}, open)).toBe("singles");
  expect(galleryShelfOf({ seriesId: null, seriesIds: [] }, open)).toBe("singles");
});

test("公開中の作品に入っている写真は「作品から」", () => {
  expect(galleryShelfOf({ seriesId: 2 }, open)).toBe("works");
  expect(galleryShelfOf({ seriesId: null, seriesIds: [5] }, open)).toBe("works");
  // 非公開の作品にも入っていても、公開中の作品に1つ入っていれば出す。
  expect(galleryShelfOf({ seriesId: 9, seriesIds: [9, 5] }, open)).toBe("works");
});

test("非公開の作品にだけ入っている写真は、どちらの棚にも出さない", () => {
  expect(galleryShelfOf({ seriesId: 9 }, open)).toBeNull();
  expect(galleryShelfOf({ seriesId: null, seriesIds: [9, 10] }, open)).toBeNull();
  expect(galleryShelfOf({ seriesId: 9, seriesIds: [9] }, new Set())).toBeNull();
});
