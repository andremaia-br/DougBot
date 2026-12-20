import { expect, test } from "bun:test";
import {
  arrowHead,
  cropArea,
  drawMarks,
  MARK_HEX,
  type MarkPen,
  markAnchor,
  markOf,
  marksBounds,
  thinPoints,
} from "../src/video-reviews/markup";
import type { ReviewMark, ReviewMarkPoint } from "../src/video-reviews/types";

/** Marking a design slide (docs/adr/doug-0010-design-review.md, addendum 2026-12-20). */

test("a gesture becomes the shape picked; a drag too small for a shape is no mark, a dot needs none", () => {
  expect(markOf("dot", "blue", [[0.2, 0.3]])).toEqual({ shape: "dot", color: "blue", at: [0.2, 0.3] });
  expect(markOf("arrow", "red", [[0.2, 0.3]])).toBeNull();
  expect(
    markOf("arrow", "red", [
      [0.2, 0.3],
      [0.201, 0.302],
    ]),
  ).toBeNull();
  expect(
    markOf("rect", "green", [
      [0.2, 0.3],
      [0.5, 0.6],
    ]),
  ).toEqual({ shape: "rect", color: "green", from: [0.2, 0.3], to: [0.5, 0.6] });
  expect(markOf("free", "yellow", [[0.1, 0.1]])).toBeNull();
  // Points past the slide's edge stay on it.
  expect(
    markOf("ellipse", "red", [
      [-0.5, 0.2],
      [1.3, 0.5],
    ]),
  ).toEqual({ shape: "ellipse", color: "red", from: [0, 0.2], to: [1, 0.5] });
});

test("a long stroke is thinned, keeping where it starts and ends", () => {
  const path: ReviewMarkPoint[] = Array.from({ length: 1000 }, (_, i) => [i / 999, 0.5]);
  const thin = thinPoints(path, 50);
  expect(thin.length).toBe(50);
  expect(thin[0]).toEqual([0, 0.5]);
  expect(thin.at(-1)).toEqual([1, 0.5]);
});

test("a note goes at the arrow's tip, a shape's middle, a stroke's end", () => {
  expect(markAnchor({ shape: "arrow", color: "red", from: [0, 0], to: [0.4, 0.6] })).toEqual([0.4, 0.6]);
  expect(markAnchor({ shape: "rect", color: "red", from: [0.2, 0.2], to: [0.4, 0.6] })).toEqual([
    0.30000000000000004, 0.4,
  ]);
  expect(
    markAnchor({
      shape: "free",
      color: "red",
      points: [
        [0, 0],
        [0.7, 0.1],
      ],
    }),
  ).toEqual([0.7, 0.1]);
});

test("the cut-out holds every mark and the note's point, with room, inside the slide", () => {
  const marks: ReviewMark[] = [
    { shape: "arrow", color: "red", from: [0.3, 0.3], to: [0.5, 0.4] },
    { shape: "dot", color: "blue", at: [0.45, 0.45] },
  ];
  const bounds = marksBounds(marks, [0.6, 0.5]);
  expect(bounds).toEqual({ x: 0.3, y: 0.3, w: 0.3, h: 0.2 });
  // A square slide: 8% of a side around, both ways.
  expect(cropArea(bounds as NonNullable<typeof bounds>, 1)).toEqual({ x: 0.22, y: 0.22, w: 0.46, h: 0.36 });
  // At an edge the area slides back inside rather than shrinking.
  const edge = cropArea({ x: 0.95, y: 0.9, w: 0.05, h: 0.1 }, 1);
  expect(edge.x + edge.w).toBe(1);
  expect(edge.y + edge.h).toBe(1);
  expect(edge.w).toBeGreaterThanOrEqual(0.25);
  // A tiny mark still gets a readable area, centred on it.
  expect(cropArea({ x: 0.5, y: 0.5, w: 0, h: 0 }, 1)).toEqual({ x: 0.375, y: 0.375, w: 0.25, h: 0.25 });
  // A portrait slide (4:5): the room is a share of its height, more of its width.
  const tall = cropArea({ x: 0.5, y: 0.5, w: 0, h: 0 }, 0.8, { least: 0 });
  expect(tall.w).toBeCloseTo(0.2, 4);
  expect(tall.h).toBeCloseTo(0.16, 4);
  expect(marksBounds([])).toBeNull();
});

test("an arrow's head sits at its tip, its wings behind it", () => {
  const [l, r] = arrowHead([0, 0], [100, 0], 10);
  expect(l[0]).toBeLessThan(100);
  expect(r[0]).toBeLessThan(100);
  expect(Math.sign(l[1])).toBe(-Math.sign(r[1]));
});

test("marks are painted in their colours, in pixels of the picture", () => {
  const calls: string[] = [];
  const pen: MarkPen = {
    strokeStyle: "",
    fillStyle: "",
    lineWidth: 0,
    lineCap: "butt",
    lineJoin: "miter",
    beginPath: () => calls.push("begin"),
    moveTo: (x, y) => calls.push(`move ${x},${y}`),
    lineTo: (x, y) => calls.push(`line ${x},${y}`),
    strokeRect: (x, y, w, h) => calls.push(`rect ${x},${y},${w},${h}`),
    ellipse: (x, y, rx, ry) => calls.push(`ellipse ${x},${y},${rx},${ry}`),
    arc: (x, y, r) => calls.push(`arc ${x},${y},${r}`),
    stroke: () => calls.push(`stroke ${pen.strokeStyle}`),
    fill: () => calls.push(`fill ${pen.fillStyle}`),
  };
  drawMarks(
    pen,
    [
      { shape: "rect", color: "yellow", from: [0.5, 0.5], to: [0.25, 0.25] },
      { shape: "ellipse", color: "green", from: [0, 0], to: [0.5, 1] },
      { shape: "dot", color: "blue", at: [0.1, 0.1] },
    ],
    200,
    100,
    4,
  );
  expect(calls).toContain("rect 50,25,50,25");
  expect(calls).toContain("ellipse 50,50,50,50");
  expect(calls).toContain(`stroke ${MARK_HEX.green}`);
  expect(calls).toContain(`fill ${MARK_HEX.blue}`);
  expect(pen.lineWidth).toBe(4);
});
