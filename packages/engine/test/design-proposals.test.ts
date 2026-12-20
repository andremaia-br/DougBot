import { afterEach, describe, expect, test } from "bun:test";
import { and, desc, eq, schema } from "@dougbot/db";
import {
  addReviewNote,
  adoptDesignProposal,
  createDesignReviewToolSource,
  createFileArtifact,
  createVideoReviewToolSource,
  DESIGN_MEASURE_SCRIPT,
  DESIGN_PROPOSALS_OPEN,
  decideVideoReview,
  designSource,
  discardDesignProposal,
  getVideoReview,
  listVideoReviews,
  type PageWork,
  proposalPage,
  proposeDesignEdit,
  sendDesignForReview,
  setDesignVersionArchived,
  type VideoReviewDeps,
} from "../src";
import { isAgentOnlyNotice, noticeText } from "../src/notices";
import { validateJson } from "../src/tools/json-schema";
import { type Fixture, setup } from "./fixtures";

/** An agent's proposals beside a design piece, and versions set aside (doug-0010, addendum 2026-12-20, part 2). */

let f: Fixture;
afterEach(async () => {
  await f?.close();
  f = undefined as unknown as Fixture;
});

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 7, 7, 7]);
const PAGE = `<!doctype html><html><body>
<section class="slide"><h1 data-layer="Título">Venda</h1></section>
<section class="slide"><p data-layer="Texto">Segunda</p></section></body></html>`;
const EDITED = PAGE.replace("Venda", "Promoção");

/** The server's browser, scripted: the edit takes, the check finds nothing, every slide pictured. */
function fakeBrowser() {
  const pageWork = async <T>(work: (page: PageWork) => Promise<T>) =>
    work({
      async open() {
        return true;
      },
      async eval(script) {
        if (script === DESIGN_MEASURE_SCRIPT) return null;
        if (script.includes("dd-edits-")) {
          return { html: EDITED, done: 1, missing: [], bad: [], layers: [["Título"], ["Texto"]] };
        }
        return 2;
      },
      async shot() {
        return PNG;
      },
    });
  return { measurePage: async () => null, pageWork };
}

const deps = (): VideoReviewDeps => ({
  db: f.db,
  pubsub: f.pubsub,
  artifacts: f.artifactDeps,
  engines: () => [],
  publicUrl: "https://doug.example",
  pageMeasurer: fakeBrowser(),
});

const ctx = () => ({
  orgId: f.org.id,
  agentId: f.agent.id,
  runId: crypto.randomUUID(),
  channelId: f.general.id,
  threadRootId: "",
  triggerMessageId: "",
});

const file = (name: string, bytes: Uint8Array, contentType: string) =>
  createFileArtifact(f.artifactDeps, { type: "person", userId: f.owner.id }, f.org.id, {
    title: name,
    name,
    bytes,
    contentType,
    channelId: f.general.id,
  });

async function sentPiece(withPage = true) {
  const s1 = await file("01.png", PNG, "image/png");
  const s2 = await file("02.png", PNG, "image/png");
  const page = withPage ? await file("peca.html", new TextEncoder().encode(PAGE), "text/html") : null;
  const sent = await sendDesignForReview(deps(), ctx(), {
    pages: [s1.id, s2.id],
    ...(page ? { sourceArtifactId: page.id } : {}),
    title: "Carrossel",
  });
  return sent.review;
}

const lastMessage = async () => {
  const [row] = await f.db
    .select()
    .from(schema.messages)
    .where(and(eq(schema.messages.orgId, f.org.id), eq(schema.messages.channelId, f.general.id)))
    .orderBy(desc(schema.messages.createdAt))
    .limit(1);
  return row;
};

/**
 * What the agent was told, and that it reached it as an event: a notice only it reads (`review_event`), written as the
 * agent, never a person's message with an @mention, and a run of it woken to read it.
 */
const toldAgent = async () => {
  const told = await lastMessage();
  expect(told?.authorType).toBe("agent");
  expect(told?.authorAgentId).toBe(f.agent.id);
  expect(told?.authorUserId).toBeNull();
  expect(told?.body).not.toContain(`@${f.agent.handle}`);
  const notice = (told?.meta as { notice?: { kind?: string; text?: string; refs?: Record<string, string> } })?.notice;
  expect(notice?.kind).toBe("review_event");
  expect(notice?.refs?.personId).toBe(f.owner.id);
  // People never see it; the agent reads it as an event, told to pass unless it changes what it does.
  expect(isAgentOnlyNotice(told?.meta)).toBe(true);
  const read = noticeText(told?.meta, true) ?? "";
  expect(read).toStartWith("[A person acted on a piece you sent for review");
  expect(read).toContain("otherwise pass.");
  const persons = await f.db
    .select({ id: schema.messages.id })
    .from(schema.messages)
    .where(and(eq(schema.messages.channelId, f.general.id), eq(schema.messages.authorType, "person")));
  expect(persons).toEqual([]);
  const runs = await f.db
    .select({ trigger: schema.agentRuns.triggerMessageId })
    .from(schema.agentRuns)
    .where(eq(schema.agentRuns.agentId, f.agent.id));
  expect(runs.map((r) => r.trigger)).toContain(told?.id as string);
  return { ...told, text: notice?.text ?? "" };
};

const proposeTool = async () =>
  (await createDesignReviewToolSource(deps()).tools({ ...ctx(), background: false } as never)).find(
    (t) => t.name === "propose_design_edit",
  );

describe("design proposals", () => {
  test("a proposal by layer is kept apart: no new version, nothing in the queue, its slides served", async () => {
    f = await setup();
    const review = await sentPiece();
    const note = await addReviewNote(deps(), f.owner.id, f.org.id, review.id, {
      version: 1,
      atMs: null,
      page: 1,
      body: "título mais forte",
    });
    const tool = await proposeTool();
    const out = await tool?.execute(
      {
        review_id: review.id,
        summary: "Título: Promoção",
        note_id: note.id,
        edits: [{ layer: "Título", text: "Promoção" }],
      },
      ctx() as never,
    );
    expect(out?.isError).toBeUndefined();
    expect(out?.content).toContain("Proposal made on V1");
    const view = await getVideoReview(deps(), f.owner.id, f.org.id, review.id);
    expect(view.version).toBe(1);
    expect(view.versions).toHaveLength(1);
    expect(view.proposals).toHaveLength(1);
    expect(view.proposals[0]).toMatchObject({
      baseVersion: 1,
      noteId: note.id,
      kind: "edits",
      summary: "Título: Promoção",
      stale: false,
    });
    expect(view.proposals[0]?.pages).toHaveLength(2);
    const pic = await proposalPage(deps(), f.owner.id, f.org.id, review.id, view.proposals[0]?.id as string, 2);
    expect(pic.body).toEqual(PNG);
    // The queue lists the piece once, as its V1.
    const listed = (await listVideoReviews(deps(), f.owner.id, f.org.id)).filter((r) => r.id === review.id);
    expect(listed).toHaveLength(1);
    expect(listed[0]?.version).toBe(1);
  });

  test("adopting makes it the next version, moves the open notes, closes the one it answered, tells the agent", async () => {
    f = await setup();
    const review = await sentPiece();
    const answered = await addReviewNote(deps(), f.owner.id, f.org.id, review.id, {
      version: 1,
      atMs: null,
      page: 1,
      body: "título mais forte",
    });
    const other = await addReviewNote(deps(), f.owner.id, f.org.id, review.id, {
      version: 1,
      atMs: null,
      page: 2,
      body: "cor do fundo",
    });
    const made = await proposeDesignEdit(deps(), ctx(), {
      reviewId: review.id,
      summary: "Título: Promoção",
      noteId: answered.id,
      edits: [{ layer: "Título", text: "Promoção" }],
    });
    const adopted = await adoptDesignProposal(deps(), f.owner.id, f.org.id, review.id, made.id);
    expect(adopted).toMatchObject({ version: 2, status: "in_review" });
    expect(await designSource(deps(), f.owner.id, f.org.id, review.id, 2)).toBe(EDITED);
    const view = await getVideoReview(deps(), f.owner.id, f.org.id, review.id);
    expect(view.proposals).toEqual([]);
    expect(view.versions[1]).toMatchObject({ version: 2, note: "Título: Promoção", editedBy: null, archived: false });
    // The note it answered goes along to V2, resolved by the proposal; the other one goes along open.
    expect(view.notes.find((n) => n.id === answered.id)).toMatchObject({
      version: 2,
      sent: true,
      answeredBy: { version: 2 },
    });
    expect(view.notes.find((n) => n.id === other.id)).toMatchObject({ version: 2, sent: false, answeredBy: null });
    const told = await toldAgent();
    expect(told.text).toContain("adopted your proposal");
    expect(told.text).toContain("it is now V2");
    expect(told.text).toContain(`review_id ${review.id}`);
    expect(told.text).toContain('"título mais forte", which is resolved now');
    expect(told.meta).toMatchObject({ designProposal: { outcome: "adopted", version: 2 } });
    // The agent reads it resolved, with every note's id.
    const read = (await createVideoReviewToolSource(deps()).tools({ ...ctx(), background: false } as never)).find(
      (t) => t.name === "read_review",
    );
    const lines = (await read?.execute({ review_id: review.id }, ctx() as never))?.content ?? "";
    expect(lines).toContain(`resolved by your proposal adopted as V2: título mais forte\n  note_id ${answered.id}`);
    expect(lines).toContain(`not sent yet: cor do fundo\n  note_id ${other.id}`);
    // The decision on V2 sends the open note only.
    await decideVideoReview(deps(), f.owner.id, f.org.id, review.id, { decision: "changes" });
    const [still] = await f.db
      .select({ sentAt: schema.videoReviewNotes.sentAt })
      .from(schema.videoReviewNotes)
      .where(eq(schema.videoReviewNotes.id, other.id));
    expect(still?.sentAt).not.toBeNull();
    // Decided once.
    await expect(adoptDesignProposal(deps(), f.owner.id, f.org.id, review.id, made.id)).rejects.toThrow(
      "already decided",
    );
  });

  test("discarding removes it for good, trashes its files and tells the agent; the version stands", async () => {
    f = await setup();
    const review = await sentPiece();
    const made = await proposeDesignEdit(deps(), ctx(), {
      reviewId: review.id,
      summary: "Outra cor",
      edits: [{ layer: "Título", style: { color: "#ff0000" } }],
    });
    const [row] = await f.db.select().from(schema.designProposals).where(eq(schema.designProposals.id, made.id));
    await discardDesignProposal(deps(), f.owner.id, f.org.id, review.id, made.id);
    const view = await getVideoReview(deps(), f.owner.id, f.org.id, review.id);
    expect(view.proposals).toEqual([]);
    expect(view.versions).toHaveLength(1);
    const [page] = await f.db
      .select({ deletedAt: schema.artifacts.deletedAt })
      .from(schema.artifacts)
      .where(eq(schema.artifacts.id, row?.sourceArtifactId as string));
    expect(page?.deletedAt).not.toBeNull();
    const told = await toldAgent();
    expect(told.text).toContain("discarded your proposal");
    expect(told.text).toContain("V1 is still the current version");
    await expect(proposalPage(deps(), f.owner.id, f.org.id, review.id, made.id, 1)).rejects.toThrow();
    await expect(adoptDesignProposal(deps(), f.owner.id, f.org.id, review.id, made.id)).rejects.toThrow(
      "already decided",
    );
  });

  test("a proposal made on an older version is stale: it can't be adopted, only discarded", async () => {
    f = await setup();
    const review = await sentPiece();
    const made = await proposeDesignEdit(deps(), ctx(), {
      reviewId: review.id,
      summary: "Título",
      edits: [{ layer: "Título", text: "Promoção" }],
    });
    // A person saves an edit by hand meanwhile: V2.
    const html = await designSource(deps(), f.owner.id, f.org.id, review.id, 1);
    const { saveDesignEdit } = await import("../src");
    await saveDesignEdit(deps(), f.owner.id, f.org.id, review.id, { baseVersion: 1, html });
    const view = await getVideoReview(deps(), f.owner.id, f.org.id, review.id);
    expect(view.proposals[0]).toMatchObject({ id: made.id, stale: true });
    await expect(adoptDesignProposal(deps(), f.owner.id, f.org.id, review.id, made.id)).rejects.toThrow(
      "newer version",
    );
    await discardDesignProposal(deps(), f.owner.id, f.org.id, review.id, made.id);
  });

  test("refused: pictures-only pieces, another agent's piece, a closed piece, both or neither kind, too many", async () => {
    f = await setup();
    const picturesOnly = await sentPiece(false);
    await expect(
      proposeDesignEdit(deps(), ctx(), {
        reviewId: picturesOnly.id,
        summary: "x",
        edits: [{ layer: "Título", text: "y" }],
      }),
    ).rejects.toThrow("pictures only");
    const review = await sentPiece();
    await expect(
      proposeDesignEdit(
        deps(),
        { ...ctx(), agentId: crypto.randomUUID() },
        {
          reviewId: review.id,
          summary: "x",
          edits: [{ layer: "Título", text: "y" }],
        },
      ),
    ).rejects.toThrow("another agent's");
    await expect(proposeDesignEdit(deps(), ctx(), { reviewId: review.id, summary: "x" })).rejects.toThrow(
      "one of them",
    );
    await expect(proposeDesignEdit(deps(), ctx(), { reviewId: review.id, summary: "  ", edits: [] })).rejects.toThrow(
      "Say in a line",
    );
    for (let i = 0; i < DESIGN_PROPOSALS_OPEN; i++) {
      await proposeDesignEdit(deps(), ctx(), {
        reviewId: review.id,
        summary: `proposta ${i}`,
        edits: [{ layer: "Título", text: `t${i}` }],
      });
    }
    await expect(
      proposeDesignEdit(deps(), ctx(), {
        reviewId: review.id,
        summary: "mais",
        edits: [{ layer: "Título", text: "z" }],
      }),
    ).rejects.toThrow("proposals waiting");
    await decideVideoReview(deps(), f.owner.id, f.org.id, review.id, { decision: "approve" });
    await expect(
      proposeDesignEdit(deps(), ctx(), { reviewId: review.id, summary: "x", edits: [{ layer: "Título", text: "y" }] }),
    ).rejects.toThrow("no longer in review");
  });

  test("a style the edits don't take is refused in words that say what they take", async () => {
    f = await setup();
    const review = await sentPiece();
    const tool = await proposeTool();
    const input = {
      review_id: review.id,
      summary: "Título com sombra",
      edits: [
        { layer: "Título", style: { font_size: 96, text_shadow: "0 2px 4px #000" } },
        { layer: "Texto", glow: true, move: { x: 1, z: 2 } },
      ],
    };
    // The tool gateway lets it through to the tool (no bare schema line)…
    expect(validateJson(tool?.inputSchema ?? {}, input)).toEqual([]);
    // …which refuses it, naming what is wrong and what is taken.
    const out = await tool?.execute(input, ctx() as never);
    expect(out?.isError).toBe(true);
    const text = out?.content ?? "";
    expect(text).toStartWith("Not proposed: these edits can't be applied by layer:");
    expect(text).toContain("edit 1: `style` has no `text_shadow`");
    expect(text).toContain("edit 2: an edit has no `glow`");
    expect(text).toContain("edit 2: `move` takes only x and y");
    expect(text).toContain(
      "`style` takes only: font_size, color, background, width, height, opacity, font_weight, letter_spacing, line_height, text_align, rotate.",
    );
    expect(text).toContain("propose it whole: `page_artifact_id`");
    expect(text).not.toContain("not allowed");
    // Nothing was kept.
    expect((await getVideoReview(deps(), f.owner.id, f.org.id, review.id)).proposals).toEqual([]);
    // A value of the wrong type is still the gateway's to refuse, with the schema.
    expect(
      validateJson(tool?.inputSchema ?? {}, { ...input, edits: [{ layer: "Título", style: { font_size: "big" } }] }),
    ).toEqual(["input.edits[0].style.font_size: expected number"]);
  });

  test("a whole new page drawn by the agent is a proposal too", async () => {
    f = await setup();
    const review = await sentPiece();
    const p1 = await file("p1.png", PNG, "image/png");
    const html = await file("nova.html", new TextEncoder().encode(EDITED), "text/html");
    const made = await proposeDesignEdit(deps(), ctx(), {
      reviewId: review.id,
      summary: "Layout novo",
      sourceArtifactId: html.id,
      pages: [p1.id],
    });
    const view = await getVideoReview(deps(), f.owner.id, f.org.id, review.id);
    expect(view.proposals[0]).toMatchObject({ id: made.id, kind: "page", pages: [p1.id] });
    await adoptDesignProposal(deps(), f.owner.id, f.org.id, review.id, made.id);
    expect(await designSource(deps(), f.owner.id, f.org.id, review.id, 2)).toBe(EDITED);
  });

  test("a version is set aside and restored, never the current one, and the agent is told", async () => {
    f = await setup();
    const review = await sentPiece();
    const html = await designSource(deps(), f.owner.id, f.org.id, review.id, 1);
    const { saveDesignEdit } = await import("../src");
    await saveDesignEdit(deps(), f.owner.id, f.org.id, review.id, { baseVersion: 1, html });
    await expect(setDesignVersionArchived(deps(), f.owner.id, f.org.id, review.id, 2, true)).rejects.toThrow(
      "current version",
    );
    expect(await setDesignVersionArchived(deps(), f.owner.id, f.org.id, review.id, 1, true)).toEqual({
      version: 1,
      archived: true,
    });
    let view = await getVideoReview(deps(), f.owner.id, f.org.id, review.id);
    expect(view.versions.map((v) => [v.version, v.archived])).toEqual([
      [1, true],
      [2, false],
    ]);
    // Kept: its slides and page still read.
    expect(await designSource(deps(), f.owner.id, f.org.id, review.id, 1)).toBe(html);
    // The piece's cover never comes from a version set aside: V2, saved by hand and pictured by the server's
    // browser, gives it.
    const pagesOf = (n: number) => view.versions.find((v) => v.version === n)?.pages ?? [];
    expect(pagesOf(1)).not.toContain(view.cover);
    expect(view.cover).toBe(pagesOf(2)[0] ?? null);
    let told = await toldAgent();
    expect(told.text).toContain("set V1 of «Carrossel» aside");
    expect(told.meta).toMatchObject({ designVersion: { version: 1, archived: true } });
    // Twice is once: no second message.
    await setDesignVersionArchived(deps(), f.owner.id, f.org.id, review.id, 1, true);
    expect((await lastMessage())?.id).toBe(told?.id);
    await setDesignVersionArchived(deps(), f.owner.id, f.org.id, review.id, 1, false);
    view = await getVideoReview(deps(), f.owner.id, f.org.id, review.id);
    expect(view.versions[0]?.archived).toBe(false);
    told = await toldAgent();
    expect(told.text).toContain("brought V1 of «Carrossel» back");
    await expect(setDesignVersionArchived(deps(), f.owner.id, f.org.id, review.id, 9, true)).rejects.toThrow(
      "No such version",
    );
  });
});
