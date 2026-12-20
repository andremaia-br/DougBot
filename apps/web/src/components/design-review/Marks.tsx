import {
  arrowHead,
  cropArea,
  drawMarks,
  MARK_HEX,
  marksBounds,
  type ReviewMark,
  type ReviewMarkArea,
  type ReviewMarkPoint,
} from "@dougbot/client";

/*
 * What a reviewer drew on a slide (docs/adr/doug-0010-design-review.md, addendum 2026-12-20): drawn over the slide on
 * the page, and painted into two pictures for whoever made the piece, the whole slide and the marked area with room.
 */

const LINE = 3;
let lastId = 0;
const ids = new WeakMap<ReviewMark, number>();
/** A mark's key on screen: the object itself, which stays the same while it is drawn. */
const idOf = (mark: ReviewMark) => {
  let id = ids.get(mark);
  if (id === undefined) {
    lastId += 1;
    id = lastId;
    ids.set(mark, id);
  }
  return id;
};

/** The marks over a slide `w`×`h` pixels on screen; `faded` for a saved note's, under the one being made. */
export function MarksSvg({
  marks,
  w,
  h,
  faded,
  className = "dr-marks",
}: {
  marks: ReviewMark[];
  w: number;
  h: number;
  faded?: boolean;
  className?: string;
}) {
  if (marks.length === 0 || w <= 0 || h <= 0) return null;
  const px = ([x, y]: ReviewMarkPoint): [number, number] => [x * w, y * h];
  return (
    <svg
      className={className}
      data-faded={faded || undefined}
      viewBox={`0 0 ${w} ${h}`}
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      {marks.map((mark) => {
        const hex = MARK_HEX[mark.color];
        const common = {
          fill: "none",
          stroke: hex,
          strokeWidth: LINE,
          strokeLinecap: "round" as const,
          strokeLinejoin: "round" as const,
        };
        const key = idOf(mark);
        if (mark.shape === "dot") {
          const [x, y] = px(mark.at);
          return (
            <circle key={key} data-shape="dot" cx={x} cy={y} r={LINE * 2.2} fill={hex} stroke="#fff" strokeWidth={1} />
          );
        }
        if (mark.shape === "free") {
          return (
            <polyline
              key={key}
              data-shape="free"
              points={mark.points.map((p) => px(p).join(",")).join(" ")}
              {...common}
            />
          );
        }
        const a = px(mark.from);
        const b = px(mark.to);
        if (mark.shape === "rect") {
          return (
            <rect
              key={key}
              data-shape="rect"
              x={Math.min(a[0], b[0])}
              y={Math.min(a[1], b[1])}
              width={Math.abs(b[0] - a[0])}
              height={Math.abs(b[1] - a[1])}
              {...common}
            />
          );
        }
        if (mark.shape === "ellipse") {
          return (
            <ellipse
              key={key}
              data-shape="ellipse"
              cx={(a[0] + b[0]) / 2}
              cy={(a[1] + b[1]) / 2}
              rx={Math.abs(b[0] - a[0]) / 2}
              ry={Math.abs(b[1] - a[1]) / 2}
              {...common}
            />
          );
        }
        const [l, r] = arrowHead(a, b, LINE * 5);
        return (
          <path
            key={key}
            data-shape="arrow"
            d={`M${a[0]} ${a[1]} L${b[0]} ${b[1]} M${l[0]} ${l[1]} L${b[0]} ${b[1]} L${r[0]} ${r[1]}`}
            {...common}
          />
        );
      })}
    </svg>
  );
}

/** The largest side of the pictures made of a drawing: enough to read a slide's type, light enough to upload. */
const MOST = 2400;

const pngOf = (canvas: HTMLCanvasElement) =>
  new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("no picture"))), "image/png"),
  );

/**
 * The two pictures of a drawing: the slide at `src` with the marks painted on it, and the area around the marks (and
 * the note's point) with room, cut from it. Throws when the slide can't be loaded or read (another origin).
 */
export async function paintMarkup(
  src: string,
  marks: ReviewMark[],
  point: ReviewMarkPoint | null,
): Promise<{ full: Blob; crop: Blob; area: ReviewMarkArea }> {
  const img = new Image();
  img.decoding = "async";
  img.src = src;
  await img.decode();
  const nw = img.naturalWidth;
  const nh = img.naturalHeight;
  if (!nw || !nh) throw new Error("empty slide");
  const k = Math.min(1, MOST / Math.max(nw, nh));
  const w = Math.round(nw * k);
  const h = Math.round(nh * k);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no canvas");
  ctx.drawImage(img, 0, 0, w, h);
  drawMarks(ctx, marks, w, h, Math.max(LINE, Math.round(Math.max(w, h) / 270)));
  const bounds = marksBounds(marks, point);
  if (!bounds) throw new Error("no marks");
  const area = cropArea(bounds, w / h);
  const cut = document.createElement("canvas");
  cut.width = Math.max(1, Math.round(area.w * w));
  cut.height = Math.max(1, Math.round(area.h * h));
  const cutCtx = cut.getContext("2d");
  if (!cutCtx) throw new Error("no canvas");
  cutCtx.drawImage(canvas, area.x * w, area.y * h, cut.width, cut.height, 0, 0, cut.width, cut.height);
  return { full: await pngOf(canvas), crop: await pngOf(cut), area };
}
