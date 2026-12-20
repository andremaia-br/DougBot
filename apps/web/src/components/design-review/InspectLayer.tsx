import {
  MARK_COLORS,
  MARK_HEX,
  MARK_SHAPES,
  MARKS_MOST,
  type MarkShape,
  markAnchor,
  markOf,
  type ReviewMark,
  type ReviewMarkColor,
  type ReviewMarkPoint,
} from "@dougbot/client";
import { Button } from "@dougbot/ui";
import { type PointerEvent as ReactPointerEvent, useRef, useState } from "react";
import { MarksSvg } from "./Marks";

export type InspectTool = "" | "loupe" | "color" | "draw";
type Words = {
  loupeHint: string;
  pickColorHint: string;
  drawHint: string;
  drawUndo: string;
  drawClear: string;
  copyColor: string;
  colorCopied: string;
  colorFailed: string;
  markShape: string;
  markColor: string;
  markShapes: Record<MarkShape, string>;
  markColors: Record<ReviewMarkColor, string>;
  markComment: string;
};

const LENS = 140;
const MAG = 3;
const hex2 = (n: number) => n.toString(16).padStart(2, "0");

/** The colour of the picture at a point (0 to 1 on each side), or null when the browser will not read it. */
export function colorAt(img: HTMLImageElement, x: number, y: number): string | null {
  if (!img.naturalWidth || !img.naturalHeight) return null;
  try {
    const canvas = document.createElement("canvas");
    canvas.width = 1;
    canvas.height = 1;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;
    const sx = Math.min(img.naturalWidth - 1, Math.max(0, Math.floor(x * img.naturalWidth)));
    const sy = Math.min(img.naturalHeight - 1, Math.max(0, Math.floor(y * img.naturalHeight)));
    ctx.drawImage(img, sx, sy, 1, 1, 0, 0, 1, 1);
    const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
    if (a === 0) return null;
    return `#${hex2(r ?? 0)}${hex2(g ?? 0)}${hex2(b ?? 0)}`.toUpperCase();
  } catch {
    return null;
  }
}

/**
 * Over a slide, the reviewer's own ways of looking closer and pointing: a magnifier, the colour of a point, and the
 * marking tools (a dot, a free stroke, an arrow, a rectangle, a circle, in four colours). The marks are the page's
 * (`marks`, per slide) until a note on that slide takes them along (doug-0010, addendum 2026-12-20).
 */
export function InspectLayer({
  tool,
  w,
  board,
  marks,
  onMarks,
  onComment,
}: {
  tool: Exclude<InspectTool, "">;
  w: Words;
  board: HTMLDivElement | null;
  /** This slide's marks not yet on a note. */
  marks: ReviewMark[];
  onMarks: (next: ReviewMark[]) => void;
  /** "Comentar": a note at the last mark. */
  onComment: (at: ReviewMarkPoint) => void;
}) {
  const [lens, setLens] = useState<{ x: number; y: number } | null>(null);
  const [picked, setPicked] = useState<{ x: number; y: number; hex: string | null; copied: boolean } | null>(null);
  const [shape, setShape] = useState<MarkShape>("arrow");
  const [color, setColor] = useState<ReviewMarkColor>("red");
  const [live, setLive] = useState<ReviewMark | null>(null);
  const path = useRef<ReviewMarkPoint[] | null>(null);
  const full = marks.length >= MARKS_MOST;

  const picture = () => board?.querySelector<HTMLImageElement>("img.dr-picture") ?? null;
  const rel = (e: ReactPointerEvent<HTMLElement>): ReviewMarkPoint => {
    const r = e.currentTarget.getBoundingClientRect();
    return [
      Math.min(1, Math.max(0, (e.clientX - r.left) / (r.width || 1))),
      Math.min(1, Math.max(0, (e.clientY - r.top) / (r.height || 1))),
    ];
  };

  const onMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const p = rel(e);
    if (tool === "draw") {
      if (path.current) {
        path.current = shape === "free" ? [...path.current, p] : [path.current[0] as ReviewMarkPoint, p];
        setLive(markOf(shape, color, path.current));
      }
      return;
    }
    setLens({ x: p[0], y: p[1] });
  };
  const onDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    const p = rel(e);
    if (tool === "draw") {
      if (full) return;
      e.currentTarget.setPointerCapture?.(e.pointerId);
      path.current = [p];
      setLive(markOf(shape, color, path.current));
      return;
    }
    if (tool === "color") {
      const img = picture();
      setPicked({ x: p[0], y: p[1], hex: img ? colorAt(img, p[0], p[1]) : null, copied: false });
    }
  };
  const onUp = () => {
    if (tool !== "draw" || !path.current) return;
    const done = markOf(shape, color, path.current);
    path.current = null;
    setLive(null);
    if (done && !full) onMarks([...marks, done]);
  };

  const src = picture()?.currentSrc ?? "";
  const bw = board?.clientWidth ?? 0;
  const bh = board?.clientHeight ?? 0;
  const last = marks.at(-1);

  return (
    <div
      className="dr-inspect"
      data-tool={tool}
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={onUp}
      onPointerLeave={() => setLens(null)}
    >
      {live && <MarksSvg marks={[live]} w={bw} h={bh} className="dr-marks dr-marks--live" />}
      {tool !== "draw" && lens && src && (
        <span
          className="dr-inspect__lens"
          aria-hidden="true"
          style={{
            left: `${lens.x * 100}%`,
            top: `${lens.y * 100}%`,
            backgroundImage: `url("${src}")`,
            backgroundSize: `${bw * MAG}px ${bh * MAG}px`,
            backgroundPosition: `${LENS / 2 - lens.x * bw * MAG}px ${LENS / 2 - lens.y * bh * MAG}px`,
          }}
        />
      )}
      {picked && (
        <span
          className="dr-inspect__dot"
          style={{ left: `${picked.x * 100}%`, top: `${picked.y * 100}%`, background: picked.hex ?? "transparent" }}
        />
      )}
      <div className="dr-inspect__tip" onPointerDown={(e) => e.stopPropagation()}>
        {tool === "loupe" && <span>{w.loupeHint}</span>}
        {tool === "color" &&
          (picked ? (
            picked.hex ? (
              <>
                <span className="dr-inspect__swatch" style={{ background: picked.hex }} />
                <code>{picked.hex}</code>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    const hex = picked.hex;
                    if (hex)
                      void navigator.clipboard
                        ?.writeText(hex)
                        .then(() => setPicked((p) => (p ? { ...p, copied: true } : p)));
                  }}
                >
                  {picked.copied ? w.colorCopied : w.copyColor}
                </Button>
              </>
            ) : (
              <span role="alert">{w.colorFailed}</span>
            )
          ) : (
            <span>{w.pickColorHint}</span>
          ))}
        {tool === "draw" && (
          <>
            <span className="dr-inspect__hint">{w.drawHint}</span>
            <fieldset className="dr-mark-tools" aria-label={w.markShape}>
              {MARK_SHAPES.map((s) => (
                <Button
                  key={s}
                  size="sm"
                  variant={shape === s ? "primary" : "ghost"}
                  aria-pressed={shape === s}
                  onClick={() => setShape(s)}
                >
                  {w.markShapes[s]}
                </Button>
              ))}
            </fieldset>
            <fieldset className="dr-mark-tools" aria-label={w.markColor}>
              {MARK_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  className="dr-mark-swatch"
                  aria-label={w.markColors[c]}
                  aria-pressed={color === c}
                  title={w.markColors[c]}
                  style={{ background: MARK_HEX[c] }}
                  onClick={() => setColor(c)}
                />
              ))}
            </fieldset>
            <span className="dr-mark-tools">
              <Button
                size="sm"
                variant="ghost"
                disabled={marks.length === 0}
                onClick={() => onMarks(marks.slice(0, -1))}
              >
                {w.drawUndo}
              </Button>
              <Button size="sm" variant="ghost" disabled={marks.length === 0} onClick={() => onMarks([])}>
                {w.drawClear}
              </Button>
              <Button
                size="sm"
                variant="primary"
                disabled={!last}
                onClick={() => {
                  if (last) onComment(markAnchor(last));
                }}
              >
                {w.markComment}
              </Button>
            </span>
          </>
        )}
      </div>
    </div>
  );
}
