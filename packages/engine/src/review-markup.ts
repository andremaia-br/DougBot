import { and, type Database, eq, inArray, isNull, schema } from "@dougbot/db";
import { ValidationError } from "./errors";

const { artifacts } = schema;

/*
 * What a reviewer draws on a design slide with a note (docs/adr/doug-0010-design-review.md, addendum 2026-12-20): dots,
 * free strokes, arrows, rectangles and ellipses in four colours, kept on the note with the two pictures the page made of
 * them (the whole slide with the drawing, and the marked area with room around it) and the colour where the note
 * points. The agent reads the marks in words and brings the pictures with `import_file`.
 */

export const REVIEW_MARK_COLORS = ["red", "yellow", "green", "blue"] as const;
/** The most marks one note keeps, and the most points one free stroke keeps (the page thins longer ones). */
export const REVIEW_MARKS = 40;
export const REVIEW_MARK_POINTS = 400;

const COLOR_WORDS: Record<schema.ReviewMarkColor, { m: string; f: string }> = {
  red: { m: "vermelho", f: "vermelha" },
  yellow: { m: "amarelo", f: "amarela" },
  green: { m: "verde", f: "verde" },
  blue: { m: "azul", f: "azul" },
};

const bad = (why: string) => new ValidationError(`The drawing is not valid: ${why}`, "video_review.bad_markup");

/** A fraction of the slide, kept to four places: the drawing is a hand's, not a ruler's. */
const frac = (v: unknown): number => {
  if (typeof v !== "number" || !Number.isFinite(v)) throw bad("a point is not a number");
  return Math.round(Math.min(1, Math.max(0, v)) * 10_000) / 10_000;
};
const point = (v: unknown): schema.ReviewMarkPoint => {
  if (!Array.isArray(v) || v.length !== 2) throw bad("a point is two numbers");
  return [frac(v[0]), frac(v[1])];
};
const colorOf = (v: unknown): schema.ReviewMarkColor => {
  if (typeof v !== "string" || !(REVIEW_MARK_COLORS as readonly string[]).includes(v)) throw bad("no such colour");
  return v as schema.ReviewMarkColor;
};

/** The marks as kept: known shapes and colours, points inside the slide, within the limits. */
export function cleanMarks(raw: unknown): schema.ReviewMark[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) throw bad("marks must be a list");
  if (raw.length > REVIEW_MARKS) throw bad(`at most ${REVIEW_MARKS} marks a note`);
  return raw.map((item): schema.ReviewMark => {
    if (!item || typeof item !== "object") throw bad("a mark is an object");
    const m = item as Record<string, unknown>;
    const color = colorOf(m.color);
    switch (m.shape) {
      case "dot":
        return { shape: "dot", color, at: point(m.at) };
      case "free": {
        if (!Array.isArray(m.points) || m.points.length < 2) throw bad("a stroke has two points or more");
        if (m.points.length > REVIEW_MARK_POINTS) throw bad(`at most ${REVIEW_MARK_POINTS} points a stroke`);
        return { shape: "free", color, points: m.points.map(point) };
      }
      case "arrow":
      case "rect":
      case "ellipse":
        return { shape: m.shape, color, from: point(m.from), to: point(m.to) };
      default:
        throw bad("no such shape");
    }
  });
}

/** `#1a2b3c` → `#1A2B3C`; anything else is no colour. */
export function cleanPointColor(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const hex = raw.trim();
  return /^#[0-9a-f]{6}$/i.test(hex) ? hex.toUpperCase() : null;
}

/**
 * A note's drawing as stored: the marks, and its two pictures, which must be pictures of the review's conversation
 * (the page uploads them there, as it does a note's attachments). Null: nothing drawn.
 */
export async function cleanMarkup(
  db: Database,
  orgId: string,
  channelId: string,
  raw: unknown,
): Promise<schema.ReviewMarkup | null> {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "object" || Array.isArray(raw)) throw bad("it must be an object");
  const m = raw as Record<string, unknown>;
  const marks = cleanMarks(m.marks);
  if (marks.length === 0) return null;
  const ids = [m.full, m.crop].filter((id): id is string => typeof id === "string" && id !== "");
  for (const id of [m.full, m.crop]) {
    if (id !== undefined && id !== null && typeof id !== "string") throw bad("a picture is a file id");
  }
  const found = ids.length
    ? await db
        .select({ id: artifacts.id, channelId: artifacts.channelId, kind: artifacts.kind, title: artifacts.title })
        .from(artifacts)
        .where(and(eq(artifacts.orgId, orgId), inArray(artifacts.id, ids), isNull(artifacts.deletedAt)))
    : [];
  const picture = (id: unknown): string | null => {
    if (typeof id !== "string" || id === "") return null;
    const file = found.find((f) => f.id === id);
    if (!file || file.channelId !== channelId || file.kind !== "file") {
      throw new ValidationError("That picture is not in this review's conversation", "video_review.bad_markup");
    }
    return file.id;
  };
  let area: schema.ReviewMarkup["area"] = null;
  if (m.area !== undefined && m.area !== null) {
    if (typeof m.area !== "object") throw bad("the area is an object");
    const a = m.area as Record<string, unknown>;
    const x = frac(a.x);
    const y = frac(a.y);
    const w = Math.min(1 - x, frac(a.w));
    const h = Math.min(1 - y, frac(a.h));
    if (w <= 0 || h <= 0) throw bad("the area is empty");
    area = { x, y, w, h };
  }
  const crop = picture(m.crop);
  return { marks, full: picture(m.full), crop, area: crop ? area : null };
}

const pct = (v: number) => `${Math.round(v * 100)}%`;
const at = ([x, y]: schema.ReviewMarkPoint) => `(${pct(x)}, ${pct(y)})`;

/** One mark in words: `seta vermelha de (20%, 30%) a (45%, 50%)`; points as % of the slide's width and height. */
export function markWords(mark: schema.ReviewMark): string {
  const c = COLOR_WORDS[mark.color];
  switch (mark.shape) {
    case "dot":
      return `ponto ${c.m} em ${at(mark.at)}`;
    case "free": {
      const first = mark.points[0] as schema.ReviewMarkPoint;
      const last = mark.points.at(-1) as schema.ReviewMarkPoint;
      return `traço livre ${c.m} de ${at(first)} a ${at(last)}`;
    }
    case "arrow":
      return `seta ${c.f} de ${at(mark.from)} apontando para ${at(mark.to)}`;
    case "rect":
      return `retângulo ${c.m} de ${at(mark.from)} a ${at(mark.to)}`;
    case "ellipse":
      return `círculo ${c.m} de ${at(mark.from)} a ${at(mark.to)}`;
  }
}

/**
 * What the agent reads under a note about its drawing and colour: indented lines, empty when there is neither. The
 * points are % of the slide's width and height, as the note's own spot.
 */
export function markupLines(
  markup: schema.ReviewMarkup | null | undefined,
  color: string | null | undefined,
): string[] {
  const lines: string[] = [];
  if (color) lines.push(`  - Cor da lâmina no ponto da nota: ${color}`);
  if (!markup || markup.marks.length === 0) return lines;
  lines.push(
    `  - Desenho do revisor (posições em % da largura e da altura): ${markup.marks.map(markWords).join("; ")}`,
  );
  if (markup.full) {
    lines.push(
      `  - Lâmina inteira com o desenho: traga com import_file artifact_id ${markup.full} e veja o que foi marcado`,
    );
  }
  if (markup.crop) {
    const a = markup.area;
    const where = a
      ? ` (de ${pct(a.x)} a ${pct(a.x + a.w)} da largura e de ${pct(a.y)} a ${pct(a.y + a.h)} da altura)`
      : "";
    lines.push(
      `  - Recorte da área marcada, com folga${where}: traga com import_file artifact_id ${markup.crop}; o desenho está por cima, não é parte da peça`,
    );
  }
  return lines;
}

/** What people read of it in a decision: the colour and how many marks, no ids. */
export function markupShown(
  markup: schema.ReviewMarkup | null | undefined,
  color: string | null | undefined,
): string[] {
  const lines: string[] = [];
  if (color) lines.push(`  - Cor no ponto: ${color}`);
  const n = markup?.marks.length ?? 0;
  if (n > 0) lines.push(`  - Desenho: ${n === 1 ? "1 marcação" : `${n} marcações`}`);
  return lines;
}
