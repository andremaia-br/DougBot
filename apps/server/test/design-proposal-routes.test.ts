import { afterEach, expect, test } from "bun:test";
import { createFileArtifact, proposeDesignEdit, saveDesignEdit, sendDesignForReview } from "@dougbot/engine";
import { browser, createTestServer, seedOrg, signUp, type TestServer } from "./harness";

/**
 * An agent's proposals beside a design piece and versions set aside, over HTTP (docs/adr/doug-0010-design-review.md,
 * addendum 2026-12-20, part 2).
 */

let t: TestServer;
afterEach(async () => {
  await t?.close();
});

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 5, 5]);
const PAGE =
  '<!doctype html><html><body><section class="slide"><h1 data-layer="Título">Oi</h1></section></body></html>';

async function piece() {
  const b = browser(t);
  await signUp(b, "ana@example.com");
  const { orgId, channelId, agentId } = await seedOrg(b);
  const deps = t.engine.videoReviews;
  const actor = { type: "agent" as const, agentId, channelId, runId: null };
  const file = (name: string, bytes: Uint8Array, contentType: string) =>
    createFileArtifact(deps.artifacts, actor, orgId, { title: name, name, bytes, contentType, channelId });
  const run = { orgId, agentId, runId: crypto.randomUUID(), channelId, threadRootId: "", triggerMessageId: "" };
  const { review } = await sendDesignForReview(deps, run, {
    pages: [(await file("01.png", PNG, "image/png")).id],
    sourceArtifactId: (await file("peca.html", new TextEncoder().encode(PAGE), "text/html")).id,
    title: "Post",
  });
  const propose = async (summary: string) =>
    proposeDesignEdit(deps, run, {
      reviewId: review.id,
      summary,
      sourceArtifactId: (await file("p.html", new TextEncoder().encode(PAGE.replace("Oi", summary)), "text/html")).id,
      pages: [(await file("p1.png", PNG, "image/png")).id],
    });
  return { b, orgId, deps, review, propose, base: `/api/app/organizations/${orgId}/video-reviews/${review.id}` };
}

test("a proposal shows beside the piece, its slide is served, and adopting it makes the next version", async () => {
  t = await createTestServer();
  const { b, base, propose } = await piece();
  const made = await propose("Olá");
  const view = (await (await b(base)).json()) as {
    version: number;
    versions: { version: number; archived: boolean }[];
    proposals: { id: string; stale: boolean; summary: string; pages: string[] }[];
  };
  expect(view.version).toBe(1);
  expect(view.versions).toEqual([expect.objectContaining({ version: 1, archived: false })]);
  expect(view.proposals).toEqual([expect.objectContaining({ id: made.id, stale: false, summary: "Olá" })]);

  const pic = await b(`${base}/design-proposals/${made.id}/pages/1`);
  expect(pic.status).toBe(200);
  expect(pic.headers.get("content-security-policy")).toBe("sandbox");
  expect(new Uint8Array(await pic.arrayBuffer())).toEqual(PNG);
  expect((await b(`${base}/design-proposals/${made.id}/pages/2`)).status).toBe(404);

  const adopted = await b(`${base}/design-proposals/${made.id}/adopt`, { json: {} });
  expect(adopted.status).toBe(200);
  expect(await adopted.json()).toMatchObject({ version: 2, status: "in_review" });
  expect(await (await b(`${base}/versions/2/source`)).text()).toContain("Olá");
  const again = await b(`${base}/design-proposals/${made.id}/adopt`, { json: {} });
  expect(again.status).toBe(409);
  expect(((await again.json()) as { error: { code: string } }).error.code).toBe("design_proposal.decided");

  // Without a session nothing of it leaves.
  const stranger = browser(t);
  expect((await stranger(`${base}/design-proposals/${made.id}/pages/1`)).status).toBe(401);
});

test("discarding a proposal leaves no version; a stale one is refused; a version is set aside and restored", async () => {
  t = await createTestServer();
  const { b, base, propose, deps, orgId, review } = await piece();
  const first = await propose("Um");
  const discarded = await b(`${base}/design-proposals/${first.id}/discard`, { json: {} });
  expect(discarded.status).toBe(200);
  let view = (await (await b(base)).json()) as {
    versions: { version: number; archived: boolean }[];
    proposals: { id: string; stale: boolean }[];
    userId?: string;
  };
  expect(view.proposals).toEqual([]);
  expect(view.versions).toHaveLength(1);

  const second = await propose("Dois");
  const me = (await (await b("/api/app/me")).json()) as { user: { id: string } };
  await saveDesignEdit(deps, me.user.id, orgId, review.id, { baseVersion: 1, html: PAGE });
  view = (await (await b(base)).json()) as typeof view;
  expect(view.proposals).toEqual([expect.objectContaining({ id: second.id, stale: true })]);
  const stale = await b(`${base}/design-proposals/${second.id}/adopt`, { json: {} });
  expect(stale.status).toBe(409);
  expect(((await stale.json()) as { error: { code: string } }).error.code).toBe("design_proposal.stale");

  const current = await b(`${base}/versions/2/archived`, { method: "PUT", json: { archived: true } });
  expect(current.status).toBe(409);
  expect(((await current.json()) as { error: { code: string } }).error.code).toBe("video_review.current_version");
  const set = await b(`${base}/versions/1/archived`, { method: "PUT", json: { archived: true } });
  expect(await set.json()).toEqual({ version: 1, archived: true });
  view = (await (await b(base)).json()) as typeof view;
  expect(view.versions.map((v) => v.archived)).toEqual([true, false]);
  const back = await b(`${base}/versions/1/archived`, { method: "PUT", json: { archived: false } });
  expect(await back.json()).toEqual({ version: 1, archived: false });
  expect((await b(`${base}/versions/1/archived`, { method: "PUT", json: {} })).status).toBe(400);
});
