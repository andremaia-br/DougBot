import { expect, test } from "bun:test";
import { ownWindow, setupDom } from "@dougbot/ui/testing/dom";

setupDom();

import { editorPage } from "@dougbot/client/lib/design-bridge";

/* The piece's own editor script, run for real: blur, duplicate, delete and reorder a layer, each undone and redone. */

const BODY = `<section class="slide" style="width:400px;height:500px"><p data-layer="titulo" style="font-size:40px">Oi</p><div data-layer="selo" style="width:50px;height:50px;background:#f00"></div></section>`;

async function run() {
  const page = editorPage(`<body>${BODY}</body>`);
  const script = /<script data-ed-ui="1">([\s\S]*)<\/script>/.exec(page)?.[1] ?? "";
  const window = ownWindow();
  const { document } = window;
  document.body.innerHTML = BODY;
  Object.defineProperty(document, "images", { value: [], configurable: true });
  const sent: any[] = [];
  (window as any).ReactNativeWebView = { postMessage: (s: string) => sent.push(JSON.parse(s)) };
  new Function("window", "document", "getComputedStyle", script)(
    window,
    document,
    window.getComputedStyle.bind(window),
  );
  const cmd = (window as any).__ed;
  await new Promise((r) => setTimeout(r, 20));
  cmd({ ed: "mode", mode: "edit" });
  const last = (ed: string) => [...sent].reverse().find((m) => m.ed === ed);
  const layers = () => last("layers").layers as { id: string; name: string }[];
  return { cmd, document, last, layers };
}

test("blur is reported in px, set as a filter, and one undo clears it", async () => {
  const { cmd, document, last } = await run();
  cmd({ ed: "select", id: "l1" });
  expect(last("selected").info.blur).toBe(0);
  cmd({ ed: "set", id: "l1", patch: { blur: 8, key: "blur" } });
  const el = document.querySelector("[data-ed-id=l1]") as unknown as HTMLElement;
  expect(el.style.filter).toBe("blur(8px)");
  expect(last("selected").info.blur).toBe(8);
  cmd({ ed: "set", id: "l1", patch: { blur: 0, key: "blur" } });
  expect(el.style.filter).toBe("");
  cmd({ ed: "undo" });
  expect(el.style.filter).toBe("");
});

test("duplicate puts a selected copy right after, undo removes it and redo brings it back", async () => {
  const { cmd, document, last, layers } = await run();
  cmd({ ed: "select", id: "l1" });
  cmd({ ed: "duplicate" });
  expect(document.querySelectorAll("[data-layer^=titulo]").length).toBe(2);
  expect(layers().length).toBe(3);
  const copy = document.querySelectorAll("[data-layer^=titulo]")[1] as unknown as HTMLElement;
  expect(copy.getAttribute("data-ed-id")).not.toBe("l1");
  expect(copy.style.translate).toBe("24px 24px");
  expect(last("selected").info.id).toBe(copy.getAttribute("data-ed-id"));
  expect(copy.getAttribute("data-layer")).toBe("titulo (copy)");
  expect(
    layers()
      .map((l) => l.name)
      .sort(),
  ).toEqual(["selo", "titulo", "titulo (copy)"]);
  cmd({ ed: "undo" });
  expect(document.querySelectorAll("[data-layer^=titulo]").length).toBe(1);
  expect(layers().length).toBe(2);
  cmd({ ed: "redo" });
  expect(document.querySelectorAll("[data-layer^=titulo]").length).toBe(2);
  expect(layers().length).toBe(3);
});

test("delete removes the layer from the page and undo puts it back in its place", async () => {
  const { cmd, document, layers } = await run();
  cmd({ ed: "select", id: "l1" });
  cmd({ ed: "remove" });
  expect(document.querySelector("[data-layer=titulo]")).toBeNull();
  expect(layers().map((l) => l.id)).toEqual(["l2"]);
  cmd({ ed: "undo" });
  const slide = document.querySelector(".slide") as unknown as HTMLElement;
  expect((slide.firstElementChild as HTMLElement).getAttribute("data-layer")).toBe("titulo");
  expect(layers().length).toBe(2);
});

test("forward and backward reorder a layer, and undo puts the order back", async () => {
  const { cmd, document } = await run();
  const z = () => (document.querySelector("[data-ed-id=l1]") as unknown as HTMLElement).style.zIndex;
  cmd({ ed: "set", id: "l1", patch: { z: 1 } });
  expect(z()).toBe("1");
  cmd({ ed: "set", id: "l1", patch: { z: -1 } });
  expect(z()).toBe("0");
  cmd({ ed: "undo" });
  expect(z()).toBe("1");
});

test("a text typed from the panel comes back as typed, spaces and all, and stays a text while it is only a space", async () => {
  const { cmd, last } = await run();
  cmd({ ed: "select", id: "l1" });
  for (const text of ["Garanta ", "Garanta sua vaga", " ", " x", "Matrículas  abertas\n2027 "]) {
    cmd({ ed: "set", id: "l1", patch: { text, key: "text" } });
    expect(last("selected").info.text).toBe(text);
    expect(last("selected").info.kind).toBe("text");
  }
  // An undo puts the page's own words back, read from the page again.
  cmd({ ed: "undo" });
  expect(last("selected").info.text).toBe("Oi");
});

test("a key typed into a field of the piece is the field's: never a shortcut, never sent to the app", async () => {
  const { cmd, document, last } = await run();
  const View = document.defaultView as unknown as typeof globalThis;
  // The test window's own elements and events (not the DOM's types the app is checked against).
  const press = (at: unknown, key: string) =>
    (at as EventTarget).dispatchEvent(new View.KeyboardEvent("keydown", { key, bubbles: true }));
  const field = document.createElement("input");
  document.querySelector(".slide")?.appendChild(field);
  cmd({ ed: "select", id: "l2" });
  const before = last("key");
  for (const key of [" ", "e", "Backspace"]) press(field, key);
  expect(last("key")).toBe(before);
  // Backspace on the page itself hides the selected layer; typed in the field it did nothing.
  expect(last("selected").info.hidden).toBe(false);
  press(document.body, " ");
  expect(last("key")?.key).toBe(" ");
});
