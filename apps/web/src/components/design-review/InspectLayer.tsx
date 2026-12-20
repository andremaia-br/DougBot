import { Button } from "@dougbot/ui";
import { type PointerEvent as ReactPointerEvent, useRef, useState } from "react";

export type InspectTool = "" | "loupe" | "color" | "draw";
type Stroke = [number, number][];
type Words = {
  loupeHint: string;
  pickColorHint: string;
  drawHint: string;
  drawUndo: string;
  drawClear: string;
  copyColor: string;
  colorCopied: string;
  colorFailed: string;
};

const LENS = 140;
const MAG = 3;
const INK = "#ff3b30";
let lastId = 0;
const ids = new WeakMap<Stroke, number>();
const idOf = (s: Stroke) => {
  let id = ids.get(s);
  if (id === undefined) {
    lastId += 1;
    id = lastId;
    ids.set(s, id);
  }
  return id;
};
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
 * Over a slide, the reviewer's own ways of looking closer: a magnifier, the colour of a point, and a pen to draw on it.
 * Nothing here is saved: the strokes live in the page, per slide, until it is closed.
 */
export function InspectLayer({
  tool,
  slideKey,
  w,
  board,
}: {
  tool: Exclude<InspectTool, "">;
  slideKey: string;
  w: Words;
  board: HTMLDivElement | null;
}) {
  const [lens, setLens] = useState<{ x: number; y: number } | null>(null);
  const [picked, setPicked] = useState<{ x: number; y: number; hex: string | null; copied: boolean } | null>(null);
  const [strokes, setStrokes] = useState<Record<string, Stroke[]>>({});
  const [live, setLive] = useState<Stroke | null>(null);
  const drawing = useRef<Stroke | null>(null);
  const mine = strokes[slideKey] ?? [];

  const picture = () => board?.querySelector<HTMLImageElement>("img.dr-picture") ?? null;
  const rel = (e: ReactPointerEvent<HTMLElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return {
      x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)),
      y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)),
    };
  };

  const onMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const p = rel(e);
    if (tool === "draw") {
      if (drawing.current) {
        drawing.current = [...drawing.current, [p.x, p.y]];
        setLive(drawing.current);
      }
      return;
    }
    setLens(p);
  };
  const onDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    const p = rel(e);
    if (tool === "draw") {
      e.currentTarget.setPointerCapture?.(e.pointerId);
      drawing.current = [[p.x, p.y]];
      setLive(drawing.current);
      return;
    }
    if (tool === "color") {
      const img = picture();
      setPicked({ ...p, hex: img ? colorAt(img, p.x, p.y) : null, copied: false });
    }
  };
  const onUp = () => {
    if (tool !== "draw" || !drawing.current) return;
    const done = drawing.current;
    drawing.current = null;
    if (done && done.length > 1) setStrokes((all) => ({ ...all, [slideKey]: [...(all[slideKey] ?? []), done] }));
    setLive(null);
  };

  const src = picture()?.currentSrc ?? "";
  const bw = board?.clientWidth ?? 0;
  const bh = board?.clientHeight ?? 0;
  const path = (s: Stroke) => s.map(([x, y], i) => `${i ? "L" : "M"}${x} ${y}`).join(" ");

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
      {(mine.length > 0 || live) && (
        <svg className="dr-inspect__ink" viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden="true">
          {[...mine, ...(live ? [live] : [])].map((s) => (
            <path
              key={idOf(s)}
              d={path(s)}
              fill="none"
              stroke={INK}
              strokeWidth={3}
              strokeLinecap="round"
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
          ))}
        </svg>
      )}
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
            <span>{w.drawHint}</span>
            <Button
              size="sm"
              variant="ghost"
              disabled={mine.length === 0}
              onClick={() => setStrokes((a) => ({ ...a, [slideKey]: mine.slice(0, -1) }))}
            >
              {w.drawUndo}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={mine.length === 0}
              onClick={() => setStrokes((a) => ({ ...a, [slideKey]: [] }))}
            >
              {w.drawClear}
            </Button>
          </>
        )}
      </div>
    </div>
  );
}
