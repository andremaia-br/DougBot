import { afterEach, expect, test } from "bun:test";
import { setupDom } from "@dougbot/ui/testing/dom";

setupDom();

import type { ApiClient, VideoReview } from "@dougbot/client";
import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { createFakeApi, ENG_ID, ORG_ID, seedState } from "./fake-api";
import { renderApp, screen, settle } from "./render";

/*
 * An agent's proposals beside a design piece, and versions set aside (docs/adr/doug-0010-design-review.md, addendum
 * 2026-12-20, part 2).
 */

afterEach(() => {
  cleanup();
  localStorage.clear();
});

const REVIEW_ID = "11111111-2222-4333-8444-555555555555";
const P1 = "22222222-2222-4333-8444-555555555555";
const P2 = "33333333-2222-4333-8444-555555555555";
const version = (n: number, over: Partial<VideoReview["versions"][number]> = {}) => ({
  version: n,
  artifactId: `a${n}`,
  note: `nota da V${n}`,
  light: false,
  pages: [`a${n}`],
  source: true,
  editedBy: null,
  createdAt: "",
  ...over,
});
const review = (over: Partial<VideoReview> = {}): VideoReview => ({
  id: REVIEW_ID,
  medium: "design",
  title: "Post Aurora",
  client: "",
  status: "in_review",
  version: 2,
  artifactId: "a2",
  cover: "a2",
  agent: { id: "agent-1", name: "Rosa", handle: "rosa" },
  channelId: ENG_ID,
  threadId: null,
  openNotes: 0,
  updatedAt: new Date().toISOString(),
  createdAt: new Date().toISOString(),
  brief: "",
  links: [],
  versions: [version(1), version(2)],
  proposals: [],
  notes: [],
  decidedBy: null,
  decidedAt: null,
  ...over,
});

const go = async (r: VideoReview) => {
  const api = createFakeApi(seedState()) as ApiClient;
  const calls: string[] = [];
  api.videoReviews = {
    list: async () => ({ reviews: [r] }),
    get: async () => r,
    videoUrl: () => "",
    pageUrl: (_o, _r, v, n) => `/pages/${v}/${n}`,
    proposalPageUrl: (_o, _r, id, n) => `/proposals/${id}/${n}`,
    source: async () => "<html><body><section class='slide'><h1>Oi</h1></section></body></html>",
    addNote: async () => {
      throw new Error("no");
    },
    addVoiceNote: async () => {
      throw new Error("no");
    },
    deleteNote: async () => {},
    decide: async () => r,
    adoptProposal: async (_o, _r, id) => {
      calls.push(`adopt:${id}`);
      return r;
    },
    discardProposal: async (_o, _r, id) => {
      calls.push(`discard:${id}`);
      return { discarded: true };
    },
    archiveVersion: async (_o, _r, v, archived) => {
      calls.push(`archive:${v}:${archived}`);
      return { version: v, archived };
    },
  };
  await renderApp(`/org/${ORG_ID}/review/${REVIEW_ID}`, { api });
  await settle(10);
  return calls;
};

const proposal = (id: string, over: Partial<NonNullable<VideoReview["proposals"]>[number]> = {}) => ({
  id,
  baseVersion: 2,
  noteId: null,
  kind: "edits" as const,
  summary: "Título maior e em amarelo",
  pages: [`${id}-1`],
  stale: false,
  createdAt: "",
  ...over,
});

test("a proposal shows beside the piece under the curtain, and is adopted or discarded", async () => {
  const calls = await go(
    review({
      proposals: [
        proposal(P1, { noteId: "n1" }),
        proposal(P2, { baseVersion: 1, stale: true, summary: "Fundo escuro" }),
      ],
    }),
  );
  const main = screen().getByRole("main");
  const list = within(main).getByRole("region", { name: "Propostas do agente" });
  expect(within(list).getByText("Título maior e em amarelo")).toBeTruthy();
  expect(within(list).getByText("Feita sobre a V2 · Responde a uma nota")).toBeTruthy();
  expect(within(list).getByText("Feita sobre a V1, e a peça mudou depois. Só dá para descartar.")).toBeTruthy();
  // The stale one can only be discarded: one Adotar, one "Ver", two Descartar.
  expect(within(list).getAllByRole("button", { name: "Adotar" })).toHaveLength(1);
  expect(within(list).getAllByRole("button", { name: "Descartar" })).toHaveLength(2);

  await act(async () => fireEvent.click(within(list).getByRole("button", { name: "Ver ao lado da peça" })));
  await settle(3);
  expect((within(main).getByRole("img", { name: "Proposta, lâmina 1" }) as HTMLImageElement).getAttribute("src")).toBe(
    `/proposals/${P1}/1`,
  );
  const curtain = within(main).getByRole("slider", { name: /proposta/ });
  expect(curtain.getAttribute("aria-valuetext")).toBe("À esquerda a V2, à direita a proposta");
  expect((within(curtain).getByRole("img") as HTMLImageElement).getAttribute("src")).toBe("/pages/2/1");
  // No pins over a proposal.
  expect(main.querySelector(".dr-hit")).toBeNull();
  await act(async () => fireEvent.click(within(list).getByRole("button", { name: "Voltar à peça" })));
  await settle(2);
  expect(within(main).getByRole("img", { name: "Lâmina 1" })).toBeTruthy();

  await act(async () => fireEvent.click(within(list).getByRole("button", { name: "Adotar" })));
  await settle(3);
  // Said in a line of the panel, beside the versions, not in a toast over them.
  expect(within(main).getByText("Adotada: virou a nova versão.").closest(".dr-said")?.getAttribute("role")).toBe(
    "status",
  );
  expect(document.querySelector(".ac-toasts")?.textContent ?? "").not.toContain("Adotada");
  await act(async () => fireEvent.click(within(list).getAllByRole("button", { name: "Descartar" })[1] as HTMLElement));
  await settle(3);
  expect(within(main).getByText("Proposta descartada.").closest(".dr-said")).toBeTruthy();
  expect(calls).toEqual([`adopt:${P1}`, `discard:${P2}`]);
});

test("seeing a proposal brings the comparison into view, gently unless motion is reduced, and focuses it", async () => {
  const scrolled: ScrollIntoViewOptions[] = [];
  const original = Element.prototype.scrollIntoView;
  Element.prototype.scrollIntoView = function (this: Element, arg?: boolean | ScrollIntoViewOptions) {
    if (this.classList.contains("dr-stage")) scrolled.push(typeof arg === "object" ? arg : {});
  };
  const media = window.matchMedia;
  let reduced = false;
  window.matchMedia = ((query: string) => ({
    matches: query.includes("reduced-motion") ? reduced : false,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  })) as typeof window.matchMedia;
  try {
    await go(review({ proposals: [proposal(P1)] }));
    const main = screen().getByRole("main");
    const list = within(main).getByRole("region", { name: "Propostas do agente" });
    await act(async () => fireEvent.click(within(list).getByRole("button", { name: "Ver ao lado da peça" })));
    await settle(4);
    expect(scrolled).toEqual([{ behavior: "smooth", block: "nearest" }]);
    expect(document.activeElement).toBe(within(main).getByRole("slider", { name: /proposta/ }));
    // Back to the piece: nothing to bring into view.
    await act(async () => fireEvent.click(within(list).getByRole("button", { name: "Voltar à peça" })));
    await settle(3);
    expect(scrolled).toHaveLength(1);
    reduced = true;
    await act(async () => fireEvent.click(within(list).getByRole("button", { name: "Ver ao lado da peça" })));
    await settle(4);
    expect(scrolled[1]).toEqual({ behavior: "auto", block: "nearest" });
  } finally {
    Element.prototype.scrollIntoView = original;
    window.matchMedia = media;
  }
});

test("a proposal is compared with the version it was made from, drawn from its page when it has no picture", async () => {
  // V3 was saved by hand in the editor: a page, no pictures. The proposal made on V3 is compared with V3, not V2.
  await go(
    review({
      version: 3,
      versions: [version(1), version(2), version(3, { pages: [], editedBy: { id: "u1", name: "Ana" } })],
      proposals: [proposal(P1, { baseVersion: 3 })],
    }),
  );
  const main = screen().getByRole("main");
  const list = within(main).getByRole("region", { name: "Propostas do agente" });
  expect(within(list).getByText("Feita sobre a V3")).toBeTruthy();
  await act(async () => fireEvent.click(within(list).getByRole("button", { name: "Ver ao lado da peça" })));
  await settle(4);
  const curtain = within(main).getByRole("slider", { name: /proposta/ });
  expect(curtain.getAttribute("aria-valuetext")).toBe("À esquerda a V3, à direita a proposta");
  expect(within(curtain).queryByRole("img")).toBeNull();
  const page = curtain.querySelector("iframe.dr-compare__frame") as HTMLIFrameElement | null;
  expect(page).toBeTruthy();
  expect(page?.getAttribute("title")).toBe("V3, lâmina 1");
  // It takes no pointer: the curtain does.
  expect(page?.getAttribute("tabindex")).toBe("-1");
  expect(within(curtain).getByText("V3")).toBeTruthy();
});

test("a note a proposal answered reads as resolved by it on the new version", async () => {
  await go(
    review({
      notes: [
        {
          id: "n1",
          version: 2,
          atMs: null,
          endMs: null,
          page: 1,
          kind: null,
          x: 0.5,
          y: 0.5,
          body: "Deixe o título maior",
          attachments: [],
          voice: false,
          author: { id: "u1", name: "Ana" },
          sent: true,
          answeredBy: { version: 2 },
          createdAt: "",
        },
      ],
    }),
  );
  const main = screen().getByRole("main");
  const notes = within(main).getByRole("region", { name: "Notas" });
  expect(within(notes).getByText("Deixe o título maior")).toBeTruthy();
  expect(within(notes).getByText("Ana · Resolvida pela proposta adotada como V2")).toBeTruthy();
});

test("an older version is discarded after a confirmation; the newest can't be", async () => {
  const calls = await go(review());
  const main = screen().getByRole("main");
  expect(within(main).queryByRole("button", { name: "Descartar esta versão" })).toBeNull();
  await act(async () => fireEvent.click(within(main).getByRole("radio", { name: "V1" })));
  await settle(3);
  await act(async () => fireEvent.click(within(main).getByRole("button", { name: "Descartar esta versão" })));
  await settle(3);
  const dialog = screen().getByRole("dialog", { name: "Descartar a V1?" });
  expect(within(dialog).getByText(/Nada é apagado/)).toBeTruthy();
  await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "Descartar esta versão" })));
  await settle(3);
  expect(calls).toEqual(["archive:1:true"]);
});

test("versions set aside leave the list and the comparison, and come back with Restaurar", async () => {
  const calls = await go(review({ version: 3, versions: [version(1), version(2, { archived: true }), version(3)] }));
  const main = screen().getByRole("main");
  expect(within(main).queryByRole("radio", { name: "V2" })).toBeNull();
  expect(within(main).getByRole("radio", { name: "V1" })).toBeTruthy();
  // The comparison skips V2: it compares with V1.
  expect(within(main).getByRole("button", { name: "Comparar com a V1" })).toBeTruthy();
  const toggle = within(main).getByRole("button", { name: "1 versão descartada" });
  await act(async () => fireEvent.click(toggle));
  await settle(2);
  expect(within(main).getByText("nota da V2", { exact: false })).toBeTruthy();
  await act(async () => fireEvent.click(within(main).getByRole("button", { name: "Restaurar" })));
  await settle(3);
  expect(calls).toEqual(["archive:2:false"]);
});
