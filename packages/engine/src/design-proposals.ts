import { and, eq, inArray, isNotNull, isNull, ne, schema } from "@dougbot/db";
import { type ArtifactActor, trashRows } from "./artifacts";
import { deliverNotice, publishDelivery } from "./delivery";
import { checkDesignPage, type DesignFinding, findingLines } from "./design-check";
import { editDesign } from "./design-edit";
import { checkSlidePictures, checkSource, DESIGN_EDITS_SCHEMA, slidePicture } from "./design-reviews";
import { ConflictError, NotFoundError, ValidationError } from "./errors";
import type { DesignPreviewWidth } from "./file-reader";
import { syncTaskForReviewEvent } from "./portal-task-apply";
import { replyThreadOf } from "./runs";
import { type JsonSchema, validateJson } from "./tools/json-schema";
import type { ToolContext, ToolDefinition, ToolOutput } from "./tools/types";
import {
  cleanReviewText,
  DESIGN_PAGES,
  requireVideoReview,
  reviewPath,
  reviewSummaries,
  type VideoReviewDeps,
  type VideoReviewSummary,
} from "./video-reviews";

const { agents, designProposals, videoReviewNotes, videoReviews, videoReviewVersions, users } = schema;

/*
 * An agent's proposed change to a design piece (docs/adr/doug-0010-design-review.md, addendum 2026-12-20, part 2).
 * The owner's aim: no pile of rejected versions and no long queue. A proposal is not a version: its page and slides are
 * kept apart (`design_proposals`), tied to the piece and, when it answers one, to a note. The person sees it beside the
 * piece and adopts it (it becomes the next version, by the same insert a new version takes) or discards it (it leaves
 * every list, its files go to the Drive's trash). Only for a piece the agent built as a page: a piece of pictures alone
 * has nothing to edit by layer, and a video is never proposed this way.
 */

export const PROPOSE_DESIGN_EDIT_TOOL = "propose_design_edit";
/** Open proposals on one piece at a time: more is a queue again. */
export const DESIGN_PROPOSALS_OPEN = 5;
const SUMMARY_CHARS = 500;

type AgentCtx = Pick<ToolContext, "orgId" | "agentId" | "runId" | "channelId" | "threadRootId" | "triggerMessageId">;

export interface ProposeDesignInput {
  reviewId: string;
  /** What it changes, in a line the team reads. */
  summary: string;
  /** The note it answers. */
  noteId?: string;
  /** Edits by layer, applied on the server to the newest version's page (as `edit_design`). */
  edits?: unknown;
  /** Or a whole new page the agent drew, with its slides as pictures, in order. */
  sourceArtifactId?: string;
  pages?: string[];
}

/** The review the agent may propose on: its own design piece, in review or with changes asked, built as a page. */
async function proposable(deps: VideoReviewDeps, ctx: AgentCtx, reviewId: string) {
  const [review] = await deps.db
    .select()
    .from(videoReviews)
    .where(and(eq(videoReviews.orgId, ctx.orgId), eq(videoReviews.id, reviewId)));
  if (!review) throw new NotFoundError("No such review");
  if (review.medium !== "design") {
    throw new ValidationError("This review is a video: proposals are for design pieces", "design_proposal.not_design");
  }
  if (review.agentId !== ctx.agentId) {
    throw new ValidationError("This review is another agent's piece", "video_review.not_yours");
  }
  if (review.status !== "in_review" && review.status !== "changes") {
    throw new ValidationError(
      "This piece is no longer in review: a change now is a new piece",
      "design_proposal.closed",
    );
  }
  const [current] = await deps.db
    .select({ source: videoReviewVersions.sourceArtifactId })
    .from(videoReviewVersions)
    .where(and(eq(videoReviewVersions.reviewId, review.id), eq(videoReviewVersions.version, review.version)));
  if (!current?.source) {
    throw new ValidationError(
      "This piece is pictures only, with no page to change: send its next version with send_design_for_review",
      "design_proposal.no_page",
    );
  }
  const open = await deps.db
    .select({ id: designProposals.id })
    .from(designProposals)
    .where(and(eq(designProposals.reviewId, review.id), eq(designProposals.status, "open")));
  if (open.length >= DESIGN_PROPOSALS_OPEN) {
    throw new ValidationError(
      `This piece already has ${open.length} proposals waiting: wait for the team to adopt or discard them`,
      "design_proposal.too_many",
    );
  }
  return review;
}

/** The agent proposes a change: made and checked like a version, kept apart from the versions. */
export async function proposeDesignEdit(
  deps: VideoReviewDeps,
  ctx: AgentCtx,
  input: ProposeDesignInput,
): Promise<{ id: string; reviewId: string; baseVersion: number; link: string; findings: DesignFinding[] }> {
  const summary = cleanReviewText(input.summary ?? "").slice(0, SUMMARY_CHARS);
  if (!summary) throw new ValidationError("Say in a line what the proposal changes", "design_proposal.no_summary");
  const byEdits = input.edits !== undefined && input.edits !== null;
  const byPage = Boolean(input.sourceArtifactId) || (input.pages?.length ?? 0) > 0;
  if (byEdits === byPage) {
    throw new ValidationError(
      "Give either `edits` (by layer) or a whole page (`page_artifact_id` with its `pages`), one of them",
      "design_proposal.bad_input",
    );
  }
  const review = await proposable(deps, ctx, input.reviewId);
  let noteId: string | null = null;
  if (input.noteId) {
    const [note] = await deps.db
      .select({ id: videoReviewNotes.id })
      .from(videoReviewNotes)
      .where(and(eq(videoReviewNotes.reviewId, review.id), eq(videoReviewNotes.id, input.noteId)));
    if (!note) throw new NotFoundError("No such note on this piece");
    noteId = note.id;
  }
  let made: { sourceArtifactId: string; pages: string[]; findings: DesignFinding[]; baseVersion: number };
  if (byEdits) {
    const edited = await editDesign(deps, ctx, {
      reviewId: review.id,
      edits: input.edits,
      name: `${(review.title || "peca").slice(0, 60)} proposta`,
    });
    made = edited;
  } else {
    const pages = [...new Set(input.pages ?? [])];
    if (!input.sourceArtifactId || pages.length === 0) {
      throw new ValidationError(
        "A whole page needs its HTML (`page_artifact_id`) and its slides as pictures (`pages`)",
        "design_proposal.bad_input",
      );
    }
    if (pages.length > DESIGN_PAGES) {
      throw new ValidationError(`At most ${DESIGN_PAGES} slides a piece`, "video_review.too_many_pages");
    }
    const actor: ArtifactActor = {
      type: "agent",
      agentId: ctx.agentId,
      channelId: ctx.channelId,
      threadId: replyThreadOf(ctx),
      runId: ctx.runId,
    };
    await checkSlidePictures(deps, actor, ctx.orgId, pages);
    const html = await checkSource(deps, actor, ctx.orgId, input.sourceArtifactId);
    const findings = (await checkDesignPage(deps.pageMeasurer, html, pages.length)) ?? [];
    if (findings.some((f) => f.level === "fix")) {
      throw new ValidationError(
        `The proposal has things to fix before the team sees it:\n${findingLines(findings)}`,
        "video_review.design_check",
      );
    }
    made = { sourceArtifactId: input.sourceArtifactId, pages, findings, baseVersion: review.version };
  }
  const [row] = await deps.db
    .insert(designProposals)
    .values({
      orgId: ctx.orgId,
      reviewId: review.id,
      noteId,
      agentId: ctx.agentId,
      baseVersion: made.baseVersion,
      kind: byEdits ? "edits" : "page",
      summary,
      edits: byEdits && Array.isArray(input.edits) ? input.edits : [],
      pages: made.pages.map((artifactId) => ({ artifactId })),
      sourceArtifactId: made.sourceArtifactId,
    })
    .returning({ id: designProposals.id });
  if (!row) throw new Error("design proposal not inserted");
  await deps.db.update(videoReviews).set({ updatedAt: new Date() }).where(eq(videoReviews.id, review.id));
  return {
    id: row.id,
    reviewId: review.id,
    baseVersion: made.baseVersion,
    link: deps.publicUrl.replace(/\/+$/, "") + reviewPath(ctx.orgId, review.id),
    findings: made.findings,
  };
}

const toolText = (value: unknown) => (typeof value === "string" ? value : "");

/** `DESIGN_EDITS_SCHEMA` without its closed objects: what it lists stays for the model, an unknown key reaches `execute`. */
function opened(schema: JsonSchema): JsonSchema {
  const out: JsonSchema = {};
  for (const [key, value] of Object.entries(schema)) {
    if (key === "additionalProperties" && value === false) continue;
    if (key === "properties" && value && typeof value === "object") {
      out.properties = Object.fromEntries(
        Object.entries(value as Record<string, JsonSchema>).map(([name, sub]) => [name, opened(sub)]),
      );
    } else if (key === "items" && value && typeof value === "object" && !Array.isArray(value)) {
      out.items = opened(value as JsonSchema);
    } else out[key] = value;
  }
  return out;
}

/**
 * The edits as `propose_design_edit` offers them: the tool gateway checks types and bounds, but a key the edits don't
 * take (a `text_shadow` in `style`) passes it, so the refusal says in words what is taken (`editsRefusal`), as the
 * tool's other refusals do, instead of a bare schema line.
 */
const PROPOSAL_EDITS_SCHEMA = opened(DESIGN_EDITS_SCHEMA as JsonSchema);

const keysOf = (schema: unknown): string[] =>
  Object.keys(((schema as { properties?: Record<string, unknown> } | undefined)?.properties ?? {}) as object);
const EDIT_ITEM = (DESIGN_EDITS_SCHEMA as { items: JsonSchema }).items;
const EDIT_KEYS = keysOf(EDIT_ITEM);
const STYLE_KEYS = keysOf((EDIT_ITEM.properties as Record<string, unknown>).style);
const MOVE_KEYS = keysOf((EDIT_ITEM.properties as Record<string, unknown>).move);

/** Why the edits can't be proposed, in words the agent acts on; null when their shape is right. */
export function editsRefusal(edits: unknown): string | null {
  const problems = validateJson(DESIGN_EDITS_SCHEMA as JsonSchema, edits, "edits");
  if (problems.length === 0) return null;
  const styles = new Set<string>();
  const lines: string[] = [];
  for (const problem of problems) {
    const style = /^edits\[(\d+)\]\.style\.([^.:]+): not allowed$/.exec(problem);
    if (style) {
      styles.add(style[2] as string);
      lines.push(`edit ${Number(style[1]) + 1}: \`style\` has no \`${style[2]}\``);
      continue;
    }
    const move = /^edits\[(\d+)\]\.move\.([^.:]+): not allowed$/.exec(problem);
    if (move) {
      lines.push(`edit ${Number(move[1]) + 1}: \`move\` takes only ${MOVE_KEYS.join(" and ")}, in pixels`);
      continue;
    }
    const key = /^edits\[(\d+)\]\.([^.:]+): not allowed$/.exec(problem);
    if (key) {
      lines.push(`edit ${Number(key[1]) + 1}: an edit has no \`${key[2]}\` (it takes ${EDIT_KEYS.join(", ")})`);
      continue;
    }
    lines.push(problem.replace(/^edits\[(\d+)\]/, (_m, i: string) => `edit ${Number(i) + 1}`));
  }
  const unique = [...new Set(lines)];
  return [
    "these edits can't be applied by layer:",
    ...unique.map((line) => `- ${line}`),
    ...(styles.size > 0
      ? [
          `\`style\` takes only: ${STYLE_KEYS.join(", ")}.`,
          `For anything else (${[...styles].join(", ")}, a gradient, a filter), change the page yourself and propose it whole: \`page_artifact_id\` with its \`pages\`.`,
        ]
      : []),
  ].join("\n");
}

/** `propose_design_edit`: offered beside `send_design_for_review`, for an agent in a run. */
export function proposeDesignTool(deps: VideoReviewDeps): ToolDefinition {
  return {
    name: PROPOSE_DESIGN_EDIT_TOOL,
    description:
      'Propose a change to a design piece you sent with send_design_for_review, for the team to adopt or discard, without making a new version: they see it beside the piece (a curtain to compare) and press Adotar (it becomes the next version) or Descartar (it is gone). Use it when a note asks for something you can show ("título menor", "outra cor", "sobe a foto") or when you want to suggest an improvement; when the team already asked for changes and decided, send the next version instead. Only for pieces built as a page (with `source_artifact_id`); a piece of pictures alone and a video can\'t take proposals. Give either `edits`, by layer, applied by the server to the newest version\'s page as in edit_design (text, color, size, position, a layer swapped or adjusted; `style` takes ' +
      `${STYLE_KEYS.join(", ")} only, so a shadow, a gradient or a filter needs a whole page)` +
      ", or a whole new page: `page_artifact_id` (the HTML, everything inlined, as send_design_for_review asks) with its slides as pictures in `pages`. `summary`: one line the team reads, what changes. `note_id`: the note it answers (read_review gives each note's note_id): give it whenever the proposal answers a note, so adopting the proposal resolves that note. At most 5 proposals wait on a piece. You are told in this conversation when one is adopted or discarded.",
    scope: "",
    inputSchema: {
      type: "object",
      properties: {
        review_id: { type: "string", minLength: 36, maxLength: 36 },
        summary: { type: "string", minLength: 1, maxLength: SUMMARY_CHARS },
        note_id: { type: "string", minLength: 36, maxLength: 36 },
        edits: PROPOSAL_EDITS_SCHEMA,
        page_artifact_id: { type: "string", minLength: 36, maxLength: 36 },
        pages: {
          type: "array",
          minItems: 1,
          maxItems: DESIGN_PAGES,
          items: { type: "string", minLength: 36, maxLength: 36 },
          description: "The proposal's slides' picture files (artifact ids), in order, with page_artifact_id.",
        },
      },
      required: ["review_id", "summary"],
      additionalProperties: false,
    },
    describe: () => ({ title: "Propose a change to a piece" }),
    async execute(input, ctx): Promise<ToolOutput> {
      const refused = input.edits === undefined || input.edits === null ? null : editsRefusal(input.edits);
      if (refused) return { content: `Not proposed: ${refused}`, isError: true };
      try {
        const made = await proposeDesignEdit(deps, ctx, {
          reviewId: toolText(input.review_id),
          summary: toolText(input.summary),
          noteId: toolText(input.note_id) || undefined,
          edits: input.edits,
          sourceArtifactId: toolText(input.page_artifact_id) || undefined,
          pages: Array.isArray(input.pages) ? input.pages.filter((p): p is string => typeof p === "string") : undefined,
        });
        return {
          content:
            `Proposal made on V${made.baseVersion} (proposal_id ${made.id}): the team sees it beside the piece and adopts or discards it; you'll be told here. Link: ${made.link}` +
            (made.findings.length > 0 ? `\nWorth a look:\n${findingLines(made.findings)}` : ""),
          data: { proposalId: made.id, reviewId: made.reviewId },
        };
      } catch (error) {
        if (error instanceof ValidationError || error instanceof NotFoundError) {
          return { content: `Not proposed: ${error.message}`, isError: true };
        }
        throw error;
      }
    },
  };
}

// ---------- the person's side ----------

async function designReviewOf(deps: Pick<VideoReviewDeps, "db">, userId: string, orgId: string, reviewId: string) {
  const review = await requireVideoReview(deps.db, userId, orgId, reviewId);
  if (review.medium !== "design") throw new NotFoundError("No such design review");
  return review;
}

async function proposalOf(deps: Pick<VideoReviewDeps, "db">, reviewId: string, proposalId: string) {
  const [proposal] = await deps.db
    .select()
    .from(designProposals)
    .where(and(eq(designProposals.reviewId, reviewId), eq(designProposals.id, proposalId)));
  if (!proposal) throw new NotFoundError("No such proposal");
  return proposal;
}

async function nameOf(deps: Pick<VideoReviewDeps, "db">, userId: string) {
  const [user] = await deps.db.select({ name: users.name }).from(users).where(eq(users.id, userId));
  return user?.name || "Alguém do time";
}

const quoted = (text: string) => `"${text.replace(/\s+/g, " ").trim().slice(0, 200)}"`;

/**
 * What a person did on a design piece that its agent must know before its next step (an adopted or discarded
 * proposal, a version set aside or restored; doug-0010, addendum 2026-12-20, parts 2 and 3): a notice only the agent
 * reads (`review_event`), never a message in the person's name. People saw it happen on the review's screen, so the
 * conversation gets no line, no @mention and no new card of the piece; the ids are in what the agent reads only. It
 * joins the agent's run working there, or starts one.
 */
export async function tellReviewAgent(
  deps: Pick<VideoReviewDeps, "db" | "pubsub">,
  userId: string,
  review: { orgId: string; id: string; agentId: string | null; channelId: string; threadId: string | null },
  text: string,
  refs: Record<string, string>,
  meta: Record<string, unknown>,
): Promise<string | null> {
  if (!review.agentId) return null;
  const [agent] = await deps.db
    .select({ archivedAt: agents.archivedAt })
    .from(agents)
    .where(and(eq(agents.orgId, review.orgId), eq(agents.id, review.agentId)));
  if (!agent || agent.archivedAt) return null;
  const delivered = await deliverNotice(deps.db, {
    orgId: review.orgId,
    agentId: review.agentId,
    channelId: review.channelId,
    threadId: review.threadId,
    hop: 0,
    stretchId: null,
    notice: { kind: "review_event", text, refs: { ...refs, reviewId: review.id, personId: userId } },
    meta,
  });
  await publishDelivery(deps.pubsub, delivered).catch(() => {});
  return delivered.message.id;
}

async function noteBody(deps: Pick<VideoReviewDeps, "db">, noteId: string | null) {
  if (!noteId) return null;
  const [note] = await deps.db
    .select({ body: videoReviewNotes.body })
    .from(videoReviewNotes)
    .where(eq(videoReviewNotes.id, noteId));
  return note?.body ?? null;
}

/** A proposal's slide, as a picture (`width`: its light preview), read by whoever sees the review. */
export async function proposalPage(
  deps: Pick<VideoReviewDeps, "db" | "artifacts" | "imagePreview">,
  userId: string,
  orgId: string,
  reviewId: string,
  proposalId: string,
  page: number,
  options: { width?: number } = {},
): Promise<{ body: Uint8Array; contentType: string; previewWidth: DesignPreviewWidth | null }> {
  const review = await designReviewOf(deps, userId, orgId, reviewId);
  const proposal = await proposalOf(deps, review.id, proposalId);
  if (proposal.status !== "open") throw new NotFoundError("No such proposal");
  const slide = (proposal.pages ?? [])[page - 1];
  if (!slide) throw new NotFoundError("No such slide");
  return slidePicture(deps, orgId, slide.artifactId, options);
}

/**
 * A person adopts a proposal: it becomes the next version of the piece (its page and slides, the agent's, with its
 * summary as what changed), the piece is in review again, and the notes not yet sent move along as when a person
 * saves an edit; the note it answered counts as answered. Only while the version it was made from is the newest.
 */
export async function adoptDesignProposal(
  deps: Pick<VideoReviewDeps, "db" | "pubsub">,
  userId: string,
  orgId: string,
  reviewId: string,
  proposalId: string,
): Promise<VideoReviewSummary> {
  const review = await designReviewOf(deps, userId, orgId, reviewId);
  const proposal = await proposalOf(deps, review.id, proposalId);
  if (proposal.status !== "open")
    throw new ConflictError("This proposal was already decided", "design_proposal.decided");
  const next = await deps.db.transaction(async (tx) => {
    const [locked] = await tx
      .select({ version: videoReviews.version, status: videoReviews.status })
      .from(videoReviews)
      .where(eq(videoReviews.id, review.id))
      .for("update");
    if (!locked || (locked.status !== "in_review" && locked.status !== "changes")) {
      throw new ConflictError("This piece is not in review now", "video_review.not_open");
    }
    if (locked.version !== proposal.baseVersion) {
      throw new ConflictError(
        "A newer version arrived after this proposal was made: discard it",
        "design_proposal.stale",
      );
    }
    const [taken] = await tx
      .update(designProposals)
      .set({ status: "adopted", adoptedVersion: locked.version + 1, decidedBy: userId, decidedAt: new Date() })
      .where(and(eq(designProposals.id, proposal.id), eq(designProposals.status, "open")))
      .returning({ id: designProposals.id });
    if (!taken) throw new ConflictError("This proposal was already decided", "design_proposal.decided");
    const version = locked.version + 1;
    const now = new Date();
    await tx.insert(videoReviewVersions).values({
      orgId,
      reviewId: review.id,
      version,
      artifactId: proposal.pages[0]?.artifactId ?? proposal.sourceArtifactId,
      note: proposal.summary,
      pages: proposal.pages,
      sourceArtifactId: proposal.sourceArtifactId,
    });
    await tx
      .update(videoReviews)
      .set({ version, status: "in_review", archivedReason: null, decidedBy: null, decidedAt: null, updatedAt: now })
      .where(eq(videoReviews.id, review.id));
    // The note the proposal answered goes to the new version resolved (sent, never again to the agent); the proposal,
    // adopted with its `note_id`, is the record of what resolved it (`answeredBy` on reading the review). The rest
    // still waits for the decision, on the new version.
    if (proposal.noteId) {
      await tx
        .update(videoReviewNotes)
        .set({ sentAt: now, version })
        .where(
          and(
            eq(videoReviewNotes.reviewId, review.id),
            eq(videoReviewNotes.id, proposal.noteId),
            isNull(videoReviewNotes.sentAt),
          ),
        );
    }
    await tx
      .update(videoReviewNotes)
      .set({ version })
      .where(
        and(
          eq(videoReviewNotes.reviewId, review.id),
          eq(videoReviewNotes.version, locked.version),
          isNull(videoReviewNotes.sentAt),
        ),
      );
    return version;
  });
  const [after] = await deps.db.select().from(videoReviews).where(eq(videoReviews.id, review.id));
  if (after) {
    await syncTaskForReviewEvent(
      { db: deps.db, pubsub: deps.pubsub },
      orgId,
      after,
      { kind: "team_review", reviewStatus: "in_review" },
      {
        actor: { type: "person", userId },
        auditActor: { type: "person", id: userId },
        details: { version: next, medium: "design", proposal: proposal.id },
      },
    ).catch(() => {});
  }
  const who = await nameOf(deps, userId);
  const answered = await noteBody(deps, proposal.noteId);
  await tellReviewAgent(
    deps,
    userId,
    review,
    [
      `${who} adopted your proposal ${quoted(proposal.summary)} on «${review.title}» (review_id ${review.id}, proposal_id ${proposal.id}): it is now V${next}, in review.`,
      `V${next} is the base from here on: its HTML is artifact_id ${proposal.sourceArtifactId}.`,
      ...(answered ? [`It answered the note ${quoted(answered)}, which is resolved now.`] : []),
    ].join("\n"),
    { proposalId: proposal.id, outcome: "adopted", version: String(next) },
    { designProposal: { reviewId: review.id, proposalId: proposal.id, outcome: "adopted", version: next } },
  ).catch(() => null);
  const [summary] = await reviewSummaries(deps.db, orgId, [review.id]);
  if (!summary) throw new NotFoundError("No such review");
  return summary;
}

/**
 * A person discards a proposal: it leaves the piece for good (no version, nothing in the queue), its files go to the
 * Drive's trash (30 days to restore there), and the agent is told the version it was made from still stands.
 */
export async function discardDesignProposal(
  deps: Pick<VideoReviewDeps, "db" | "pubsub" | "artifacts">,
  userId: string,
  orgId: string,
  reviewId: string,
  proposalId: string,
): Promise<{ discarded: true }> {
  const review = await designReviewOf(deps, userId, orgId, reviewId);
  const proposal = await proposalOf(deps, review.id, proposalId);
  const [taken] = await deps.db
    .update(designProposals)
    .set({ status: "discarded", decidedBy: userId, decidedAt: new Date() })
    .where(and(eq(designProposals.id, proposal.id), eq(designProposals.status, "open")))
    .returning({ id: designProposals.id });
  if (!taken) throw new ConflictError("This proposal was already decided", "design_proposal.decided");
  // Its files, unless a version uses them (a whole page the agent also sent as a version).
  const ids = [...new Set([proposal.sourceArtifactId, ...(proposal.pages ?? []).map((p) => p.artifactId)])];
  const inUse = await deps.db
    .select({ source: videoReviewVersions.sourceArtifactId, pages: videoReviewVersions.pages })
    .from(videoReviewVersions)
    .where(eq(videoReviewVersions.reviewId, review.id));
  const used = new Set(inUse.flatMap((v) => [v.source, ...(v.pages ?? []).map((p) => p.artifactId)]));
  const loose = ids.filter((id) => !used.has(id));
  if (loose.length > 0) {
    const rows = await deps.db
      .select({ id: schema.artifacts.id, title: schema.artifacts.title, channelId: schema.artifacts.channelId })
      .from(schema.artifacts)
      .where(
        and(eq(schema.artifacts.orgId, orgId), inArray(schema.artifacts.id, loose), isNull(schema.artifacts.deletedAt)),
      );
    await trashRows(
      deps.artifacts,
      orgId,
      { type: "person", id: userId },
      rows,
      "Proposta descartada no Revisor",
    ).catch(() => []);
  }
  await deps.db.update(videoReviews).set({ updatedAt: new Date() }).where(eq(videoReviews.id, review.id));
  const who = await nameOf(deps, userId);
  const answered = await noteBody(deps, proposal.noteId);
  await tellReviewAgent(
    deps,
    userId,
    review,
    [
      `${who} discarded your proposal ${quoted(proposal.summary)} on «${review.title}» (review_id ${review.id}, proposal_id ${proposal.id}). Don't use it: V${review.version} is still the current version.`,
      ...(answered
        ? [`The note ${quoted(answered)} is still open: wait for the review's decision, or propose another way.`]
        : []),
    ].join("\n"),
    { proposalId: proposal.id, outcome: "discarded" },
    { designProposal: { reviewId: review.id, proposalId: proposal.id, outcome: "discarded" } },
  ).catch(() => null);
  return { discarded: true };
}

/**
 * A person sets a version aside, or brings it back (docs/adr/doug-0010-design-review.md, addendum 2026-12-20, part 2):
 * never deleted, only hidden from the list of versions and the comparison. The newest version (the one in review, or
 * the approved one) is never set aside.
 */
export async function setDesignVersionArchived(
  deps: Pick<VideoReviewDeps, "db" | "pubsub">,
  userId: string,
  orgId: string,
  reviewId: string,
  version: number,
  archived: boolean,
): Promise<{ version: number; archived: boolean }> {
  const review = await designReviewOf(deps, userId, orgId, reviewId);
  if (version === review.version) {
    throw new ConflictError(
      "The current version can't be discarded: it is the one in review or approved",
      "video_review.current_version",
    );
  }
  const [changed] = await deps.db
    .update(videoReviewVersions)
    .set(archived ? { archivedAt: new Date(), archivedBy: userId } : { archivedAt: null, archivedBy: null })
    .where(
      and(
        eq(videoReviewVersions.reviewId, review.id),
        eq(videoReviewVersions.version, version),
        ne(videoReviewVersions.version, review.version),
        archived ? isNull(videoReviewVersions.archivedAt) : isNotNull(videoReviewVersions.archivedAt),
      ),
    )
    .returning({ version: videoReviewVersions.version, archivedAt: videoReviewVersions.archivedAt });
  if (!changed) {
    const [exists] = await deps.db
      .select({ archivedAt: videoReviewVersions.archivedAt })
      .from(videoReviewVersions)
      .where(and(eq(videoReviewVersions.reviewId, review.id), eq(videoReviewVersions.version, version)));
    if (!exists) throw new NotFoundError("No such version");
    // Already as asked: nothing to say.
    return { version, archived: exists.archivedAt !== null };
  }
  const who = await nameOf(deps, userId);
  await tellReviewAgent(
    deps,
    userId,
    review,
    archived
      ? `${who} set V${version} of «${review.title}» aside (review_id ${review.id}): it left the list of versions. Don't use V${version} as a base or a reference; the current one is V${review.version}.`
      : `${who} brought V${version} of «${review.title}» back (review_id ${review.id}): it is in the list of versions again. The current one is still V${review.version}.`,
    { version: String(version), outcome: archived ? "archived" : "restored" },
    { designVersion: { reviewId: review.id, version, archived } },
  ).catch(() => null);
  return { version, archived };
}
