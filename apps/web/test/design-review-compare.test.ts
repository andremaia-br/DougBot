import { expect, test } from "bun:test";
import type { VideoReview } from "@dougbot/client";
import {
  CURTAIN_START,
  curtainAt,
  curtainKey,
  hasPicture,
  olderClip,
  previousVersion,
} from "../src/components/design-review/compare";
import { fitSlide } from "../src/components/design-review/VersionFrame";

type Version = VideoReview["versions"][number];
const version = (n: number, pages: string[], over: Partial<Version> = {}): Version => ({
  version: n,
  artifactId: `a${n}`,
  note: "",
  light: false,
  pages,
  source: true,
  editedBy: null,
  createdAt: "",
  ...over,
});

test("the nearest older version with a picture of the slide is the one to compare with", () => {
  const versions = [version(1, ["a", "b"]), version(2, ["c", "d"]), version(3, ["e", "f"])];
  expect(previousVersion(versions, 3, 2)?.version).toBe(2);
  expect(previousVersion(versions, 2, 1)?.version).toBe(1);
  expect(previousVersion(versions, 1, 1)).toBeNull();
});

test("a version without that slide, or whose file was removed, is skipped", () => {
  const versions = [
    version(1, ["a", "b", "c"]),
    version(2, ["d"]),
    version(3, ["e", "f", "g"], { missingPages: [3] }),
    version(4, ["h", "i", "j"]),
  ];
  expect(previousVersion(versions, 4, 3)?.version).toBe(1);
  expect(previousVersion(versions, 4, 2)?.version).toBe(3);
  // A version with neither pictures nor a page has nothing to lay over.
  expect(previousVersion([version(1, [], { source: false }), version(2, ["x"])], 2, 1)).toBeNull();
});

test("a version made by hand in the editor (its page, no pictures) is the one before the next, not skipped", () => {
  // V1 and V2 pictured, V3 saved in the editor (page only), V4 pictured again.
  const versions = [version(1, ["a"]), version(2, ["b"]), version(3, []), version(4, ["d"])];
  expect(previousVersion(versions, 4, 1)?.version).toBe(3);
  expect(hasPicture(versions[2] as Version, 1)).toBe(false);
  expect(hasPicture(versions[3] as Version, 1)).toBe(true);
  // V3 itself compares with V2; a proposal made on V3 (shown as the version after it) with V3.
  expect(previousVersion(versions, 3, 1)?.version).toBe(2);
  expect(previousVersion(versions.slice(0, 3), 4, 1)?.version).toBe(3);
});

test("the curtain follows the pointer and stays on the board", () => {
  const rect = { left: 100, width: 400 };
  expect(curtainAt(300, rect)).toBe(0.5);
  expect(curtainAt(40, rect)).toBe(0);
  expect(curtainAt(900, rect)).toBe(1);
  expect(curtainAt(300, { left: 0, width: 0 })).toBe(CURTAIN_START);
});

test("the older picture is cut at the curtain", () => {
  expect(olderClip(0.5)).toBe("inset(0 50.00% 0 0)");
  expect(olderClip(0)).toBe("inset(0 100.00% 0 0)");
  expect(olderClip(1)).toBe("inset(0 0.00% 0 0)");
  expect(olderClip(7)).toBe("inset(0 0.00% 0 0)");
});

test("arrow keys, Home and End move the curtain; other keys are left alone", () => {
  expect(curtainKey("ArrowRight", 0.5, false)).toBeCloseTo(0.6);
  expect(curtainKey("ArrowLeft", 0.5, true)).toBeCloseTo(0.49);
  expect(curtainKey("ArrowLeft", 0.02, false)).toBe(0);
  expect(curtainKey("ArrowRight", 0.98, false)).toBe(1);
  expect(curtainKey("Home", 0.5, false)).toBe(0);
  expect(curtainKey("End", 0.5, false)).toBe(1);
  expect(curtainKey("a", 0.5, false)).toBeNull();
});

test("a slide shown from its page is fitted whole into the board at its own size, at any screen size", () => {
  // A square post on a phone's board (358 px) and on a wide one: scaled whole, nothing cut, centered.
  expect(fitSlide({ w: 1080, h: 1080 }, { w: 358, h: 358 })).toEqual({ k: 358 / 1080, x: 0, y: 0 });
  const tall = fitSlide({ w: 1080, h: 1350 }, { w: 358, h: 358 });
  expect(tall.k).toBeCloseTo(358 / 1350);
  expect(1080 * tall.k + 2 * tall.x).toBeCloseTo(358);
  const wide = fitSlide({ w: 1920, h: 1080 }, { w: 900, h: 600 });
  expect(1920 * wide.k).toBeCloseTo(900);
  expect(1080 * wide.k + 2 * wide.y).toBeCloseTo(600);
  expect(fitSlide({ w: 0, h: 0 }, { w: 300, h: 300 }).k).toBe(0);
});
