import type { ReviewMark, ReviewMarkArea, ReviewMarkColor, ReviewMarkPoint } from "./types";

/*
 * Marking a design slide (docs/adr/doug-0010-design-review.md, addendum 2026-12-20): the shapes and colours a reviewer
 * draws with, and the geometry the page needs to draw them, to keep a stroke small and to cut the marked area out with
 * room around it. Plain functions, no DOM: the web draws through `drawMarks` on any 2D context.
 */

export const MARK_COLORS: readonly ReviewMarkColor[] = ["red", "yellow", "green", "blue"];
export const MARK_HEX: Record<ReviewMarkColor, string> = {
  red: "#FF3B30",
  yellow: "#FFCC00",
  green: "#34C759",
  blue: "#0A84FF",
};
export const MARK_SHAPES = ["dot", "free", "arrow", "rect", "ellipse"] as const;
export type MarkShape = (typeof MARK_SHAPES)[number];

/** The most marks a note keeps and points a stroke keeps (the engine's `REVIEW_MARKS`, `REVIEW_MARK_POINTS`). */
export const MARKS_MOST = 40;
export const MARK_POINTS_MOST = 400;

const clamp = (v: number) => Math.min(1, Math.max(0, v));
const round = (v: number) => Math.round(clamp(v) * 10_000) / 10_000;
const pt = ([x, y]: ReviewMarkPoint): ReviewMarkPoint => [round(x), round(y)];

/** A free stroke kept to at most `most` points, its first and last kept: every n-th point between. */
export function thinPoints(points: ReviewMarkPoint[], most = MARK_POINTS_MOST): ReviewMarkPoint[] {
  if (points.length <= most) return points.map(pt);
  const out: ReviewMarkPoint[] = [];
  const step = (points.length - 1) / (most - 1);
  for (let i = 0; i < most; i++) out.push(pt(points[Math.round(i * step)] as ReviewMarkPoint));
  return out;
}

/**
 * The mark a gesture made, from where the pointer went down to where it is: null when it is too small to mean
 * anything (a click with a shape that needs a drag). A dot needs no drag.
 */
export function markOf(shape: MarkShape, color: ReviewMarkColor, path: ReviewMarkPoint[]): ReviewMark | null {
  const first = path[0];
  const last = path.at(-1);
  if (!first || !last) return null;
  if (shape === "dot") return { shape, color, at: pt(first) };
  if (shape === "free") return path.length > 1 ? { shape, color, points: thinPoints(path) } : null;
  if (Math.hypot(last[0] - first[0], last[1] - first[1]) < 0.01) return null;
  return { shape, color, from: pt(first), to: pt(last) };
}

/** Every point a mark covers (a dot's own; a stroke's; a shape's two corners). */
function pointsOf(mark: ReviewMark): ReviewMarkPoint[] {
  if (mark.shape === "dot") return [mark.at];
  if (mark.shape === "free") return mark.points;
  return [mark.from, mark.to];
}

/** Where a note about the marks goes: the arrow's tip, a shape's middle, a stroke's end, the last dot. */
export function markAnchor(mark: ReviewMark): ReviewMarkPoint {
  if (mark.shape === "dot") return mark.at;
  if (mark.shape === "free") return mark.points.at(-1) as ReviewMarkPoint;
  if (mark.shape === "arrow") return mark.to;
  return [(mark.from[0] + mark.to[0]) / 2, (mark.from[1] + mark.to[1]) / 2];
}

/** The box around the marks (and the note's point, when given), as fractions; null: no marks. */
export function marksBounds(marks: ReviewMark[], also?: ReviewMarkPoint | null): ReviewMarkArea | null {
  const all = marks.flatMap(pointsOf);
  if (all.length === 0) return null;
  if (also) all.push(also);
  const xs = all.map((p) => p[0]);
  const ys = all.map((p) => p[1]);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

/**
 * The area to cut out around the marks, with room: `pad` of the slide's larger side around them on every side, never
 * smaller than `least` of it, kept inside the slide. In fractions of the slide (`aspect` = its width / height).
 */
export function cropArea(
  bounds: ReviewMarkArea,
  aspect: number,
  { pad = 0.08, least = 0.25 }: { pad?: number; least?: number } = {},
): ReviewMarkArea {
  // Room in pixels of the larger side, turned back into each side's fraction.
  const big = Math.max(aspect, 1);
  const padX = (pad * big) / aspect;
  const padY = pad * big;
  const leastX = Math.min(1, (least * big) / aspect);
  const leastY = Math.min(1, least * big);
  const side = (start: number, size: number, room: number, min: number) => {
    let a = start - room;
    let b = start + size + room;
    if (b - a < min) {
      const mid = start + size / 2;
      a = mid - min / 2;
      b = mid + min / 2;
    }
    if (a < 0) {
      b -= a;
      a = 0;
    }
    if (b > 1) {
      a -= b - 1;
      b = 1;
    }
    return [round(Math.max(0, a)), round(Math.min(1, b))] as const;
  };
  const [x0, x1] = side(bounds.x, bounds.w, padX, leastX);
  const [y0, y1] = side(bounds.y, bounds.h, padY, leastY);
  return { x: x0, y: y0, w: round(x1 - x0), h: round(y1 - y0) };
}

/** The two side strokes of an arrow's head at `to`, in pixels: `size` long, 28° off the shaft. */
export function arrowHead(
  from: [number, number],
  to: [number, number],
  size: number,
): [[number, number], [number, number]] {
  const angle = Math.atan2(to[1] - from[1], to[0] - from[0]);
  const wing = (turn: number): [number, number] => [
    to[0] - size * Math.cos(angle + turn),
    to[1] - size * Math.sin(angle + turn),
  ];
  return [wing(0.49), wing(-0.49)];
}

/** What `drawMarks` needs of a canvas's 2D context. */
export interface MarkPen {
  strokeStyle: unknown;
  fillStyle: unknown;
  lineWidth: number;
  lineCap: "butt" | "round" | "square";
  lineJoin: "bevel" | "miter" | "round";
  beginPath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  strokeRect(x: number, y: number, w: number, h: number): void;
  ellipse(x: number, y: number, rx: number, ry: number, rotation: number, start: number, end: number): void;
  arc(x: number, y: number, r: number, start: number, end: number): void;
  stroke(): void;
  fill(): void;
}

/** The marks drawn on a `w`×`h` picture, with lines `line` pixels wide. */
export function drawMarks(pen: MarkPen, marks: ReviewMark[], w: number, h: number, line: number): void {
  pen.lineWidth = line;
  pen.lineCap = "round";
  pen.lineJoin = "round";
  const px = ([x, y]: ReviewMarkPoint): [number, number] => [x * w, y * h];
  for (const mark of marks) {
    const hex = MARK_HEX[mark.color];
    pen.strokeStyle = hex;
    pen.fillStyle = hex;
    pen.beginPath();
    if (mark.shape === "dot") {
      const [x, y] = px(mark.at);
      pen.arc(x, y, line * 2.2, 0, Math.PI * 2);
      pen.fill();
      continue;
    }
    if (mark.shape === "free") {
      mark.points.forEach((p, i) => {
        const [x, y] = px(p);
        if (i === 0) pen.moveTo(x, y);
        else pen.lineTo(x, y);
      });
      pen.stroke();
      continue;
    }
    const a = px(mark.from);
    const b = px(mark.to);
    if (mark.shape === "rect") {
      pen.strokeRect(Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]));
    } else if (mark.shape === "ellipse") {
      pen.ellipse(
        (a[0] + b[0]) / 2,
        (a[1] + b[1]) / 2,
        Math.abs(b[0] - a[0]) / 2,
        Math.abs(b[1] - a[1]) / 2,
        0,
        0,
        Math.PI * 2,
      );
      pen.stroke();
    } else {
      const [l, r] = arrowHead(a, b, line * 5);
      pen.moveTo(a[0], a[1]);
      pen.lineTo(b[0], b[1]);
      pen.moveTo(l[0], l[1]);
      pen.lineTo(b[0], b[1]);
      pen.lineTo(r[0], r[1]);
      pen.stroke();
    }
  }
}
