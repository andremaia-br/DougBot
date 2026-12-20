import { expect, test } from "bun:test";
import type { VideoReview } from "@dougbot/client";
import {
  CURTAIN_START,
  curtainAt,
  curtainKey,
  olderClip,
  previousVersion,
} from "../src/components/design-review/compare";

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
  // A version made by hand has no pictures, so there is nothing to lay over.
  expect(previousVersion([version(1, []), version(2, ["x"])], 2, 1)).toBeNull();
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
