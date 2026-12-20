import { afterEach, expect, test } from "bun:test";
import { setupDom } from "@dougbot/ui/testing/dom";

setupDom();

import type { ApiClient, VideoReview } from "@dougbot/client";
import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { createFakeApi, ENG_ID, ORG_ID, seedState } from "./fake-api";
import { renderApp, screen, settle } from "./render";

/* Design review (docs/adr/doug-0010-design-review.md): the slides, numbered pins and notes by slide, the editor's lock. */

afterEach(() => {
  cleanup();
  localStorage.clear();
});

const REVIEW_ID = "11111111-2222-4333-8444-555555555555";
const note = (n: Partial<VideoReview["notes"][number]>): VideoReview["notes"][number] => ({
  id: crypto.randomUUID(),
  version: 1,
  atMs: null,
  endMs: null,
  page: null,
  kind: null,
  x: null,
  y: null,
  body: "",
  attachments: [],
  voice: false,
  author: { id: "u1", name: "Ana" },
  sent: false,
  createdAt: new Date().toISOString(),
  ...n,
});
const review = (over: Partial<VideoReview> = {}): VideoReview => ({
  id: REVIEW_ID,
  medium: "design",
  title: "Carrossel Aurora",
  client: "Café Aurora",
  status: "in_review",
  version: 1,
  artifactId: "a1",
  cover: "a1",
  agent: { id: "agent-1", name: "Rosa", handle: "rosa" },
  channelId: ENG_ID,
  threadId: null,
  openNotes: 2,
  updatedAt: new Date().toISOString(),
  createdAt: new Date().toISOString(),
  brief: "Carrossel de venda, 3 lâminas.",
  links: [],
  versions: [
    {
      version: 1,
      artifactId: "a1",
      note: "",
      light: false,
      pages: ["a1", "a2", "a3"],
      source: true,
      editedBy: null,
      createdAt: "",
    },
  ],
  notes: [
    note({ page: 2, x: 0.8, y: 0.2, kind: "layout", body: "foto em tela cheia" }),
    note({ page: 1, x: 0.5, y: 0.5, body: "logo no fundo" }),
    note({ page: null, body: "tom mais quente" }),
  ],
  decidedBy: null,
  decidedAt: null,
  ...over,
});

const go = async (r: VideoReview, pageUrl?: (v: number, n: number, w?: number) => string) => {
  const api = createFakeApi(seedState()) as ApiClient;
  const calls: string[] = [];
  api.videoReviews = {
    list: async () => ({ reviews: [r] }),
    get: async () => r,
    videoUrl: () => "",
    pageUrl: (_o, _r, v, n, opts) => pageUrl?.(v, n, opts?.w) ?? `/pages/${v}/${n}`,
    pagesZipUrl: (_o, _r, v, opts) => `/pages/${v}/pages.zip?name=${encodeURIComponent(opts?.name ?? "")}`,
    source: async () => "<html><body><section class='slide'><h1>Oi</h1></section></body></html>",
    saveDesign: async () => r,
    addNote: async (_o, _r, input) => {
      calls.push(`note:${input.page}:${input.body}`);
      if (input.markup) calls.push(`markup:${JSON.stringify(input.markup)}`);
      return note({
        body: input.body,
        page: input.page ?? null,
        x: input.x ?? null,
        y: input.y ?? null,
        kind: input.kind ?? null,
      });
    },
    addVoiceNote: async () => note({}),
    deleteNote: async () => {},
    decide: async (_o, _r, input) => {
      calls.push(`decide:${input.decision}`);
      return r;
    },
  };
  await renderApp(`/org/${ORG_ID}/review/${REVIEW_ID}`, { api });
  await settle(10);
  return calls;
};

test("a piece shows its slides, the pins of the slide in view and its notes numbered in slide order", async () => {
  await go(review());
  const main = screen().getByRole("main");
  expect(main.querySelector(".vr-keys")?.textContent).toContain("E edita");
  expect(within(main).getByText("Lâmina 1 de 3")).toBeTruthy();
  expect((within(main).getByRole("img", { name: "Lâmina 1" }) as HTMLImageElement).getAttribute("src")).toBe(
    "/pages/1/1",
  );
  // Pins are numbered as the list is, slide by slide: the slide-1 note is 1 even though it was written second.
  const pins = [...main.querySelectorAll(".dr-hit .dr-pin")].map((p) => p.textContent);
  expect(pins).toEqual(["1"]);
  expect(main.querySelectorAll(".dr-strip .dr-thumb").length).toBe(3);
  await act(async () => fireEvent.click(within(main).getByRole("button", { name: "Próxima lâmina" })));
  await settle(3);
  expect([...main.querySelectorAll(".dr-hit .dr-pin")].map((p) => p.textContent)).toEqual(["2"]);
  expect(within(main).getByText("Peça toda")).toBeTruthy();
});

test("a tap on the slide opens a note there; saving sends its slide", async () => {
  const calls = await go(review({ notes: [] }));
  const main = screen().getByRole("main");
  const hit = main.querySelector(".dr-hit") as HTMLElement;
  await act(async () => {
    fireEvent.pointerDown(hit, { clientX: 10, clientY: 10 });
    fireEvent.pointerUp(hit, { clientX: 10, clientY: 10 });
  });
  await settle(3);
  fireEvent.change(within(main).getByPlaceholderText("O que muda aqui?"), { target: { value: "título maior" } });
  await act(async () => fireEvent.click(within(main).getByRole("button", { name: "Salvar" })));
  await settle(4);
  expect(calls).toContain("note:1:título maior");
});

test("Editar shows only for a version with a page to edit, and stays locked once decided", async () => {
  await go(
    review({
      versions: [
        {
          version: 1,
          artifactId: "a1",
          note: "",
          light: false,
          pages: ["a1"],
          source: false,
          editedBy: null,
          createdAt: "",
        },
      ],
    }),
  );
  // Only pictures (a PDF turned into slides, say): no Editar at all, rather than one that does nothing.
  const main = screen().getByRole("main");
  expect(within(main).queryByRole("radio", { name: "Editar" })).toBeNull();
  expect(within(main).queryByText("Editar")).toBeNull();
  expect(within(main).queryByText("Esta versão é só imagem: não há o que editar.")).toBeNull();
  // The E key doesn't open an editor there either.
  await act(async () => fireEvent.keyDown(window, { key: "e" }));
  expect(main.querySelector(".dr-panel")).toBeNull();
  // No "E edita" in the shortcuts where E opens nothing.
  const pictureKeys = main.querySelector(".vr-keys")?.textContent ?? "";
  expect(pictureKeys).toContain("←/→ lâminas");
  expect(pictureKeys).not.toContain("E edita");
  cleanup();
  await go(review({ status: "approved" }));
  expect(screen().getByText("Só a versão mais nova, em revisão, pode ser editada.")).toBeTruthy();
});

test("carousel with multiple slides offers a .zip download link, single slide does not", async () => {
  await go(review());
  const zipLink = screen().getByRole("link", { name: "Baixar todas (.zip)" }) as HTMLAnchorElement;
  expect(zipLink.getAttribute("href")).toContain("/pages.zip");
  cleanup();
  await go(
    review({
      versions: [
        {
          version: 1,
          artifactId: "a1",
          note: "",
          light: false,
          pages: ["a1"],
          source: true,
          editedBy: null,
          createdAt: "",
        },
      ],
    }),
  );
  expect(screen().queryByRole("link", { name: "Baixar todas (.zip)" })).toBeNull();
});

test("leaving a typed draft by switching slides saves the comment automatically", async () => {
  const calls = await go(review({ notes: [] }));
  const main = screen().getByRole("main");
  const hit = main.querySelector(".dr-hit") as HTMLElement;
  await act(async () => {
    fireEvent.pointerDown(hit, { clientX: 10, clientY: 10 });
    fireEvent.pointerUp(hit, { clientX: 10, clientY: 10 });
  });
  await settle(3);
  fireEvent.change(within(main).getByPlaceholderText("O que muda aqui?"), { target: { value: "ajuste na capa" } });
  await act(async () => fireEvent.click(within(main).getByRole("button", { name: "Próxima lâmina" })));
  await settle(4);
  expect(calls).toContain("note:1:ajuste na capa");
});

test("cancelling a typed draft asks in a dialog before discarding", async () => {
  const calls = await go(review({ notes: [] }));
  const main = screen().getByRole("main");
  const hit = main.querySelector(".dr-hit") as HTMLElement;
  await act(async () => {
    fireEvent.pointerDown(hit, { clientX: 10, clientY: 10 });
    fireEvent.pointerUp(hit, { clientX: 10, clientY: 10 });
  });
  await settle(3);
  fireEvent.change(within(main).getByPlaceholderText("O que muda aqui?"), {
    target: { value: "rascunho importante" },
  });
  await act(async () => fireEvent.click(within(main).getByRole("button", { name: "Cancelar" })));
  const dialog = screen().getByRole("dialog", { name: "Descartar este comentário?" });
  expect(dialog.textContent).toContain("Ele ainda não foi salvo.");
  // Backing out keeps the draft open.
  await act(async () => fireEvent.click(within(dialog).getByText("Cancelar")));
  expect((within(main).getByPlaceholderText("O que muda aqui?") as HTMLTextAreaElement).value).toBe(
    "rascunho importante",
  );
  // Confirming discards it without saving.
  await act(async () => fireEvent.click(within(main).getByRole("button", { name: "Cancelar" })));
  await act(async () =>
    fireEvent.click(
      within(screen().getByRole("dialog", { name: "Descartar este comentário?" })).getByRole("button", {
        name: "Descartar",
      }),
    ),
  );
  await settle(2);
  expect(within(main).queryByPlaceholderText("O que muda aqui?")).toBeNull();
  expect(calls).toEqual([]);
});

test("approving with unsent comments asks for confirmation first", async () => {
  const calls = await go(review({ notes: [note({ page: 1, x: 0.5, y: 0.5, body: "trocar logo", sent: false })] }));
  await act(async () => fireEvent.click(screen().getByRole("button", { name: "Aprovar" })));
  expect(calls).toEqual([]);
  const dialog = screen().getByRole("dialog", { name: "Aprovar com comentários pendentes?" });
  await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "Aprovar mesmo assim" })));
  await settle(4);
  expect(calls).toEqual(["decide:approve"]);
});

/* Looking closer (nothing saved): thirds, the magnifier, a point's colour and a pen over the slide. */

test("the thirds grid shows and hides over the slide", async () => {
  await go(review());
  const main = screen().getByRole("main");
  expect(main.querySelector(".dr-thirds")).toBeNull();
  await act(async () => fireEvent.click(within(main).getByRole("button", { name: "Terços" })));
  expect(main.querySelector(".dr-thirds")).toBeTruthy();
  await act(async () => fireEvent.click(within(main).getByRole("button", { name: "Terços" })));
  expect(main.querySelector(".dr-thirds")).toBeNull();
});

/** The marking layer, measured as a 100×100 box (the test DOM lays nothing out). */
const markLayer = (main: HTMLElement) => {
  const layer = main.querySelector(".dr-inspect") as HTMLElement;
  layer.getBoundingClientRect = () =>
    ({ left: 0, top: 0, right: 100, bottom: 100, width: 100, height: 100, x: 0, y: 0, toJSON() {} }) as DOMRect;
  return layer;
};
const gesture = async (layer: HTMLElement, from: [number, number], to: [number, number]) => {
  await act(async () => {
    fireEvent.pointerDown(layer, { clientX: from[0], clientY: from[1], pointerId: 1 });
    fireEvent.pointerMove(layer, { clientX: (from[0] + to[0]) / 2, clientY: (from[1] + to[1]) / 2, pointerId: 1 });
    fireEvent.pointerMove(layer, { clientX: to[0], clientY: to[1], pointerId: 1 });
    fireEvent.pointerUp(layer, { clientX: to[0], clientY: to[1], pointerId: 1 });
  });
};
const shapesOn = (main: HTMLElement) =>
  [...main.querySelectorAll(".dr-marks--open [data-shape]")].map((s) => s.getAttribute("data-shape"));

test("marking: each shape in the colour picked, undo and clear; the slide's note tap is not used meanwhile", async () => {
  const calls = await go(review({ notes: [] }));
  const main = screen().getByRole("main");
  await act(async () => fireEvent.click(within(main).getByRole("button", { name: "Marcar" })));
  const layer = markLayer(main);
  expect(layer.getAttribute("data-tool")).toBe("draw");
  const tools = within(main.querySelector(".dr-inspect__tip") as HTMLElement);
  // The arrow and red are where it starts.
  expect(tools.getByRole("button", { name: "Seta" }).getAttribute("aria-pressed")).toBe("true");
  expect(tools.getByRole("button", { name: "Vermelho" }).getAttribute("aria-pressed")).toBe("true");
  await gesture(layer, [10, 10], [40, 50]);
  for (const name of ["Retângulo", "Círculo", "Traço livre", "Ponto"]) {
    await act(async () => fireEvent.click(tools.getByRole("button", { name })));
    await gesture(layer, [20, 20], [60, 70]);
  }
  expect(shapesOn(main)).toEqual(["arrow", "rect", "ellipse", "free", "dot"]);
  await act(async () => fireEvent.click(tools.getByRole("button", { name: "Azul" })));
  await gesture(layer, [5, 5], [5, 5]);
  const dots = main.querySelectorAll(".dr-marks--open circle");
  expect((dots[dots.length - 1] as Element).getAttribute("fill")).toBe("#0A84FF");
  // A click with a shape that needs a drag draws nothing.
  await act(async () => fireEvent.click(tools.getByRole("button", { name: "Seta" })));
  await gesture(layer, [30, 30], [30, 30]);
  expect(shapesOn(main).length).toBe(6);
  await act(async () => fireEvent.click(tools.getByRole("button", { name: "Desfazer" })));
  expect(shapesOn(main).length).toBe(5);
  await act(async () => fireEvent.click(tools.getByRole("button", { name: "Limpar" })));
  expect(shapesOn(main)).toEqual([]);
  expect(calls).toEqual([]);
  // Turning the tool off gives the slide back to notes.
  await act(async () => fireEvent.click(within(main).getByRole("button", { name: "Marcar" })));
  expect(main.querySelector(".dr-inspect")).toBeNull();
});

test("Comentar opens a note at the arrow's tip and the drawing goes with it, then leaves the slide", async () => {
  const calls = await go(review({ notes: [] }));
  const main = screen().getByRole("main");
  await act(async () => fireEvent.click(within(main).getByRole("button", { name: "Marcar" })));
  const layer = markLayer(main);
  await gesture(layer, [10, 20], [40, 60]);
  const tools = within(main.querySelector(".dr-inspect__tip") as HTMLElement);
  await act(async () => fireEvent.click(tools.getByRole("button", { name: "Comentar" })));
  await settle(2);
  const pop = main.querySelector(".dr-pop") as HTMLElement;
  expect(within(pop).getByText("O desenho vai junto com esta nota.")).toBeTruthy();
  const pin = main.querySelector(".dr-pin[data-draft]") as HTMLElement;
  expect(pin.style.left).toBe("40%");
  expect(pin.style.top).toBe("60%");
  await act(async () =>
    fireEvent.change(within(pop).getByPlaceholderText("O que muda aqui?"), { target: { value: "logo aqui" } }),
  );
  await act(async () => fireEvent.click(within(pop).getByRole("button", { name: "Salvar" })));
  await settle(6);
  expect(calls[0]).toBe("note:1:logo aqui");
  // The test DOM decodes no picture: the marks go alone, and nothing is made up for the pictures or the colour.
  expect(JSON.parse((calls[1] as string).slice("markup:".length))).toEqual({
    marks: [{ shape: "arrow", color: "red", from: [0.1, 0.2], to: [0.4, 0.6] }],
  });
  expect(shapesOn(main)).toEqual([]);
});

test("a saved note's drawing and colour show in the list, and on the slide when it is picked", async () => {
  await go(
    review({
      notes: [
        note({
          page: 1,
          x: 0.4,
          y: 0.6,
          body: "logo aqui",
          color: "#1A2B3C",
          markup: {
            marks: [{ shape: "rect", color: "green", from: [0.1, 0.1], to: [0.5, 0.5] }],
            full: null,
            crop: null,
            area: null,
          },
        }),
      ],
    }),
  );
  const main = screen().getByRole("main");
  expect(within(main).getByText("Cor no ponto #1A2B3C")).toBeTruthy();
  expect(within(main).getByText("Com desenho")).toBeTruthy();
  expect(main.querySelector(".dr-marks[data-faded]")).toBeNull();
  await act(async () => fireEvent.click(main.querySelector(".dr-pin--row") as HTMLElement));
  await settle(2);
  expect(main.querySelector(".dr-marks[data-faded] [data-shape='rect']")).toBeTruthy();
});

test("the point colour says so when the picture cannot be read; the magnifier follows the pointer", async () => {
  await go(review());
  const main = screen().getByRole("main");
  await act(async () => fireEvent.click(within(main).getByRole("button", { name: "Cor do ponto" })));
  const layer = main.querySelector(".dr-inspect") as HTMLElement;
  await act(async () => fireEvent.pointerDown(layer, { clientX: 20, clientY: 20, pointerId: 1 }));
  // No decoded pixels in the test DOM: it must not invent a colour.
  expect(within(main).getByRole("alert").textContent).toBe("Esta imagem não permite ler as cores.");
  await act(async () => fireEvent.click(within(main).getByRole("button", { name: "Lupa" })));
  await act(async () =>
    fireEvent.pointerMove(main.querySelector(".dr-inspect") as HTMLElement, { clientX: 20, clientY: 20 }),
  );
  expect((main.querySelector(".dr-inspect") as HTMLElement).getAttribute("data-tool")).toBe("loupe");
});

test("V4 compares with the V3 made by hand (page only), shown from its page under the curtain", async () => {
  const pictured = (n: number) => ({
    version: n,
    artifactId: `v${n}`,
    note: "",
    light: false,
    pages: [`v${n}p1`],
    source: true,
    editedBy: null,
    createdAt: "",
  });
  const byHand = { ...pictured(3), pages: [], editedBy: { id: "u1", name: "Ana" } };
  await go(review({ version: 4, versions: [pictured(1), pictured(2), byHand, pictured(4)], notes: [] }));
  const main = screen().getByRole("main");
  const button = within(main).getByRole("button", { name: "Comparar com a V3" });
  await act(async () => fireEvent.click(button));
  await settle(5);
  const curtain = within(main).getByRole("slider", { name: /cortina|Cortina|curtain/i });
  expect(curtain.querySelector("img.dr-compare__older")).toBeNull();
  expect(curtain.querySelector(".dr-compare__page iframe[title='V3, lâmina 1']")).toBeTruthy();
});

test("the marking tools sit outside the slide, so every point of it can be marked", async () => {
  await go(review({ notes: [] }));
  const main = screen().getByRole("main");
  await act(async () => fireEvent.click(within(main).getByRole("button", { name: "Marcar" })));
  expect(main.querySelector(".dr-board .dr-inspect__tip")).toBeNull();
  const tools = within(main.querySelector(".dr-inspect-dock .dr-inspect__tip") as HTMLElement);
  // A press on the tools draws nothing on the slide.
  await act(async () => {
    fireEvent.pointerDown(tools.getByRole("button", { name: "Ponto" }), { clientX: 5, clientY: 5, pointerId: 1 });
    fireEvent.pointerUp(tools.getByRole("button", { name: "Ponto" }), { clientX: 5, clientY: 5, pointerId: 1 });
  });
  expect(shapesOn(main)).toEqual([]);
});

test("a point's colour is read from the slide's original, not from the lighter copy on screen", async () => {
  const loaded: string[] = [];
  const Real = globalThis.Image;
  globalThis.Image = class extends Real {
    override set src(v: string) {
      loaded.push(v);
      super.src = v;
    }
    override get src() {
      return super.src;
    }
  } as typeof Image;
  try {
    await go(review(), (v, n, w) => `/pages/${v}/${n}${w ? `?w=${w}` : ""}`);
    const main = screen().getByRole("main");
    expect((within(main).getByRole("img", { name: "Lâmina 1" }) as HTMLImageElement).getAttribute("src")).toBe(
      "/pages/1/1?w=1200",
    );
    await act(async () => fireEvent.click(within(main).getByRole("button", { name: "Cor do ponto" })));
    await act(async () =>
      fireEvent.pointerDown(main.querySelector(".dr-inspect") as HTMLElement, {
        clientX: 20,
        clientY: 20,
        pointerId: 1,
      }),
    );
    await settle(2);
    expect(loaded).toContain("/pages/1/1");
  } finally {
    globalThis.Image = Real;
  }
});

test("on a version that is only its page, the magnifier and the point colour say why they are off", async () => {
  const byHand = {
    version: 1,
    artifactId: "a1",
    note: "",
    light: false,
    pages: [],
    source: true,
    editedBy: { id: "u1", name: "Ana" },
    createdAt: "",
  };
  await go(review({ versions: [byHand], notes: [] }));
  const main = screen().getByRole("main");
  for (const name of ["Lupa", "Cor do ponto"]) {
    const button = within(main).getByRole("button", { name });
    expect(button.getAttribute("aria-disabled")).toBe("true");
    expect(button.getAttribute("title")).toBe("Disponível quando a versão tiver imagem.");
    await act(async () => fireEvent.click(button));
    expect(main.querySelector(".dr-inspect")).toBeNull();
  }
  // Marking doesn't need the picture.
  expect(within(main).getByRole("button", { name: "Marcar" }).getAttribute("aria-disabled")).toBeNull();
});
