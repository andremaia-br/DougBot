import { afterEach, describe, expect, test } from "bun:test";
import { and, desc, eq, schema } from "@dougbot/db";
import {
  addReviewNote,
  cleanMarks,
  cleanPointColor,
  createFileArtifact,
  decideVideoReview,
  getVideoReview,
  markupLines,
  markWords,
  REVIEW_MARK_POINTS,
  REVIEW_MARKS,
  sendDesignForReview,
  type VideoReviewDeps,
} from "../src";
import { type Fixture, setup } from "./fixtures";

/** A slide note's drawing and colour (docs/adr/doug-0010-design-review.md, addendum 2026-12-20). */

let f: Fixture;
afterEach(async () => {
  await f?.close();
  f = undefined as unknown as Fixture;
});

const deps = (): VideoReviewDeps => ({
  db: f.db,
  pubsub: f.pubsub,
  artifacts: f.artifactDeps,
  engines: () => [],
  publicUrl: "https://doug.example",
});
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const picture = (name: string, channelId: string | undefined) =>
  createFileArtifact(f.artifactDeps, { type: "person", userId: f.owner.id }, f.org.id, {
    title: name,
    name,
    bytes: PNG,
    contentType: "image/png",
    ...(channelId ? { channelId } : {}),
  });
const ctx = () => ({
  orgId: f.org.id,
  agentId: f.agent.id,
  runId: crypto.randomUUID(),
  channelId: f.general.id,
  threadRootId: "",
  triggerMessageId: "",
});

const ARROW: schema.ReviewMark = { shape: "arrow", color: "red", from: [0.1, 0.2], to: [0.4, 0.5] };
const RECT: schema.ReviewMark = { shape: "rect", color: "yellow", from: [0.5, 0.5], to: [0.7, 0.6] };

describe("marks", () => {
  test("only known shapes and colours, points inside the slide, within the limits", () => {
    expect(cleanMarks([ARROW, { shape: "dot", color: "blue", at: [1.4, -0.2] }])).toEqual([
      ARROW,
      { shape: "dot", color: "blue", at: [1, 0] },
    ]);
    expect(() => cleanMarks([{ ...ARROW, color: "pink" }])).toThrow("no such colour");
    expect(() => cleanMarks([{ shape: "star", color: "red", at: [0, 0] }])).toThrow("no such shape");
    expect(() => cleanMarks([{ shape: "free", color: "red", points: [[0, 0]] }])).toThrow("two points");
    expect(() =>
      cleanMarks([
        { shape: "free", color: "red", points: Array.from({ length: REVIEW_MARK_POINTS + 1 }, () => [0, 0]) },
      ]),
    ).toThrow(`at most ${REVIEW_MARK_POINTS}`);
    expect(() => cleanMarks(Array.from({ length: REVIEW_MARKS + 1 }, () => ARROW))).toThrow(`at most ${REVIEW_MARKS}`);
    expect(() => cleanMarks([{ ...ARROW, from: [Number.NaN, 0] }])).toThrow("not a number");
  });

  test("a colour is #RRGGBB, upper case; the marks read in words", () => {
    expect(cleanPointColor("#a1b2c3")).toBe("#A1B2C3");
    expect(cleanPointColor("red")).toBeNull();
    expect(cleanPointColor("#abc")).toBeNull();
    expect(markWords(ARROW)).toBe("seta vermelha de (10%, 20%) apontando para (40%, 50%)");
    expect(markWords({ shape: "ellipse", color: "green", from: [0, 0], to: [0.5, 0.5] })).toBe(
      "círculo verde de (0%, 0%) a (50%, 50%)",
    );
    expect(
      markWords({
        shape: "free",
        color: "blue",
        points: [
          [0, 0],
          [0.3, 0.3],
          [0.6, 0.1],
        ],
      }),
    ).toBe("traço livre azul de (0%, 0%) a (60%, 10%)");
    expect(markupLines(null, null)).toEqual([]);
    expect(markupLines(null, "#FFFFFF")).toEqual(["  - Cor da lâmina no ponto da nota: #FFFFFF"]);
  });
});

describe("a note with a drawing", () => {
  test("is kept with its pictures and colour, and the decision hands the agent both pictures, the marks and the colour", async () => {
    f = await setup();
    const slide = await picture("01.png", f.general.id);
    const sent = await sendDesignForReview(deps(), ctx(), { pages: [slide.id], title: "Post Aurora" });
    const full = await picture("desenho.png", f.general.id);
    const crop = await picture("recorte.png", f.general.id);

    const note = await addReviewNote(deps(), f.owner.id, f.org.id, sent.review.id, {
      version: 1,
      atMs: null,
      page: 1,
      x: 0.4,
      y: 0.5,
      body: "logo maior aqui",
      color: "#1a2b3c",
      markup: {
        marks: [ARROW, RECT],
        full: full.id,
        crop: crop.id,
        area: { x: 0.02, y: 0.12, w: 0.76, h: 0.56 },
      },
    });
    expect(note.color).toBe("#1A2B3C");
    expect(note.markup).toEqual({
      marks: [ARROW, RECT],
      full: full.id,
      crop: crop.id,
      area: { x: 0.02, y: 0.12, w: 0.76, h: 0.56 },
    });
    const view = await getVideoReview(deps(), f.owner.id, f.org.id, sent.review.id);
    expect(view.notes[0]).toMatchObject({ color: "#1A2B3C", markup: { full: full.id, crop: crop.id } });

    await decideVideoReview(deps(), f.owner.id, f.org.id, sent.review.id, { decision: "changes" });
    const [message] = await f.db
      .select()
      .from(schema.messages)
      .where(and(eq(schema.messages.orgId, f.org.id), eq(schema.messages.channelId, f.general.id)))
      .orderBy(desc(schema.messages.createdAt))
      .limit(1);
    const body = message?.body ?? "";
    expect(body).toContain("[lâmina 1] logo maior aqui [na lâmina: 40% da largura, 50% da altura]");
    expect(body).toContain("  - Cor da lâmina no ponto da nota: #1A2B3C");
    expect(body).toContain(
      "  - Desenho do revisor (posições em % da largura e da altura): seta vermelha de (10%, 20%) apontando para (40%, 50%); retângulo amarelo de (50%, 50%) a (70%, 60%)",
    );
    expect(body).toContain(`  - Lâmina inteira com o desenho: traga com import_file artifact_id ${full.id}`);
    expect(body).toContain(
      `  - Recorte da área marcada, com folga (de 2% a 78% da largura e de 12% a 68% da altura): traga com import_file artifact_id ${crop.id}`,
    );
    // People read the colour and how much was drawn, never the ids.
    const said = (message?.meta as { videoReview?: { said?: string } } | null)?.videoReview?.said ?? "";
    expect(said).toContain("  - Cor no ponto: #1A2B3C");
    expect(said).toContain("  - Desenho: 2 marcações");
    expect(said).not.toContain(full.id);
  });

  test("marks alone when no pictures came; pictures from outside the conversation are refused; a whole-piece note keeps neither", async () => {
    f = await setup();
    const slide = await picture("01.png", f.general.id);
    const sent = await sendDesignForReview(deps(), ctx(), { pages: [slide.id] });
    const base = { version: 1, atMs: null, page: 1, x: 0.5, y: 0.5, body: "isso" };

    const bare = await addReviewNote(deps(), f.owner.id, f.org.id, sent.review.id, {
      ...base,
      markup: { marks: [ARROW] },
      color: "not a colour",
    });
    expect(bare.markup).toEqual({ marks: [ARROW], full: null, crop: null, area: null });
    expect(bare.color).toBeNull();

    const elsewhere = await picture("solto.png", undefined);
    await expect(
      addReviewNote(deps(), f.owner.id, f.org.id, sent.review.id, {
        ...base,
        markup: { marks: [ARROW], full: elsewhere.id },
      }),
    ).rejects.toThrow("not in this review's conversation");
    await expect(
      addReviewNote(deps(), f.owner.id, f.org.id, sent.review.id, {
        ...base,
        markup: { marks: [{ shape: "x", color: "red" }] },
      }),
    ).rejects.toThrow("no such shape");

    const whole = await addReviewNote(deps(), f.owner.id, f.org.id, sent.review.id, {
      version: 1,
      atMs: null,
      page: null,
      body: "geral",
      markup: { marks: [ARROW] },
      color: "#FFFFFF",
    });
    expect(whole).toMatchObject({ markup: null, color: null });
  });
});
