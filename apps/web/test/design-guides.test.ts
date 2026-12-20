import { expect, test } from "bun:test";
import { ownWindow, setupDom } from "@dougbot/ui/testing/dom";

setupDom();

import { editorPage } from "@dougbot/client/lib/design-bridge";

/* The piece's own editor script, run for real: the reviewer's straight guides, drawn with a magnet, never saved in the page. */

const BODY = `<section class="slide" style="width:400px;height:500px"><p data-layer="titulo" style="font-size:40px">Oi</p></section>`;

async function run() {
  const page = editorPage(`<body>${BODY}</body>`);
  const script = /<script data-ed-ui="1">([\s\S]*)<\/script>/.exec(page)?.[1] ?? "";
  const window = ownWindow() as any;
  const { document } = window;
  document.body.innerHTML = BODY;
  Object.defineProperty(document, "images", { value: [], configurable: true });
  const sent: any[] = [];
  window.ReactNativeWebView = { postMessage: (s: string) => sent.push(JSON.parse(s)) };
  // The test page has no layout: the slide is 400 x 500 at the corner, the title a box in its upper left.
  window.HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
    const box = (l: number, t: number, w: number, h: number) => ({
      left: l,
      top: t,
      width: w,
      height: h,
      right: l + w,
      bottom: t + h,
      x: l,
      y: t,
    });
    return this.hasAttribute("data-ed-id") ? box(40, 60, 100, 50) : box(0, 0, 400, 500);
  };
  new Function("window", "document", "getComputedStyle", script)(
    window,
    document,
    window.getComputedStyle.bind(window),
  );
  const cmd = window.__ed;
  await new Promise((r) => setTimeout(r, 20));
  cmd({ ed: "mode", mode: "edit" });
  const last = (ed: string) => [...sent].reverse().find((m) => m.ed === ed);
  const mouse = (type: string, x: number, y: number) => {
    const e = new window.Event(type, { bubbles: true, cancelable: true });
    Object.assign(e, { clientX: x, clientY: y, pointerId: 1, pointerType: "mouse" });
    document.dispatchEvent(e);
  };
  const draw = (x1: number, y1: number, x2 = x1, y2 = y1) => {
    mouse("pointerdown", x1, y1);
    mouse("pointermove", x2, y2);
    mouse("pointerup", x2, y2);
  };
  return { cmd, document, last, draw, sent };
}

test("a horizontal guide sticks to the middle of the slide and to a layer's edge, and is told to the app", async () => {
  const { cmd, last, draw } = await run();
  cmd({ ed: "guideTool", tool: "h" });
  draw(200, 253);
  expect(last("guides").guides).toEqual([{ slide: 1, kind: "h", x1: 0, y1: 0.5, x2: 1, y2: 0.5 }]);
  // The title's bottom edge is at 110 px.
  draw(200, 108);
  expect(last("guides").guides[1]).toMatchObject({ kind: "h", y1: 110 / 500 });
  // Far from every edge it stays where the hand left it.
  draw(200, 400);
  expect(last("guides").guides[2].y1).toBeCloseTo(0.8, 5);
});

test("a vertical and a slanted guide, and a click on one drawn takes it away", async () => {
  const { cmd, last, draw } = await run();
  cmd({ ed: "guideTool", tool: "v" });
  draw(141, 300);
  expect(last("guides").guides).toEqual([{ slide: 1, kind: "v", x1: 140 / 400, y1: 0, x2: 140 / 400, y2: 1 }]);
  cmd({ ed: "guideTool", tool: "diag" });
  draw(300, 400, 360, 460);
  const [, diag] = last("guides").guides;
  expect(diag).toMatchObject({ kind: "diag", x1: 0.75, y1: 0.8 });
  expect(diag.x2).toBeCloseTo(0.9, 5);
  // A slanted guide too short to mean anything is dropped.
  draw(10, 10, 12, 12);
  expect(last("guides").guides.length).toBe(2);
  // A click on the vertical one removes it.
  draw(140, 300);
  expect(last("guides").guides.map((g: any) => g.kind)).toEqual(["diag"]);
});

test("guides load from the app, hide, clear by slide and never reach the page handed back", async () => {
  const { cmd, document, last } = await run();
  cmd({
    ed: "guides",
    guides: [
      { slide: 1, kind: "h", x1: 0, y1: 0.3, x2: 1, y2: 0.3 },
      { slide: 2, kind: "v", x1: 0.5, y1: 0, x2: 0.5, y2: 1 },
    ],
  });
  expect(document.querySelectorAll("svg.ed-rg line").length).toBe(2);
  cmd({ ed: "guideShow", on: false });
  expect(document.querySelector("svg.ed-rg")).toBeNull();
  cmd({ ed: "guideShow", on: true });
  cmd({ ed: "serialize", req: 1 });
  expect(last("page").html).not.toContain("ed-rg");
  expect(last("page").html).not.toContain("ed-guide");
  cmd({ ed: "guideClear" });
  expect(last("guides").guides).toEqual([{ slide: 2, kind: "v", x1: 0.5, y1: 0, x2: 0.5, y2: 1 }]);
  expect(document.querySelector("svg.ed-rg")).toBeNull();
});
