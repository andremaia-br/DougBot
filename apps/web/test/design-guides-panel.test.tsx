import { afterEach, expect, test } from "bun:test";
import { setupDom } from "@dougbot/ui/testing/dom";

setupDom();

import { reviewWords } from "@dougbot/client";
import type { LayerInfo } from "@dougbot/client/lib/design-bridge";
import { act, cleanup, fireEvent, render, within } from "@testing-library/react";
import { LayerPanel } from "@/components/design-review/LayerPanel";

/* The editor's panel (docs/adr/doug-0010-design-review.md §10): the reviewer's guides and "redo this layer". */

afterEach(cleanup);

const w = reviewWords("pt-BR");
const selected: LayerInfo = {
  id: "l1",
  name: "Selo",
  kind: "shape",
  text: null,
  fontSize: 16,
  lineHeight: 120,
  letterSpacing: 0,
  color: null,
  fill: "#ff0000",
  opacity: 100,
  rotate: 0,
  scale: 100,
  blur: 0,
  hidden: false,
  image: null,
  parent: false,
};

function panel(over: Partial<Parameters<typeof LayerPanel>[0]> = {}) {
  const calls: string[] = [];
  const view = render(
    <LayerPanel
      w={w}
      version={1}
      layers={[{ id: "l1", name: "Selo", kind: "shape", hidden: false }]}
      selected={selected}
      count={1}
      adding={false}
      onAdding={() => {}}
      colors={[]}
      history={{ changes: 0, undo: false, redo: false }}
      saving={false}
      saveNote=""
      onSaveNote={() => {}}
      onSelect={() => {}}
      onToggle={() => {}}
      onPatch={() => {}}
      onParent={() => {}}
      onRewrite={() => {}}
      onPhoto={() => {}}
      onUndo={() => {}}
      onRedo={() => {}}
      onSave={() => {}}
      onDiscard={() => {}}
      onDone={() => {}}
      onDuplicate={() => {}}
      onRemove={() => {}}
      guideTool=""
      onGuideTool={(t) => calls.push(`tool:${t}`)}
      guidesShown
      onGuidesShown={(on) => calls.push(`show:${on}`)}
      guidesHere={2}
      onGuidesClear={() => calls.push("clear")}
      onRedoLayer={(name, ask) => calls.push(`redo:${name}:${ask}`)}
      {...over}
    />,
  );
  return { calls, view };
}

test("the three guides, show/hide and clear are asked of the piece", async () => {
  const { calls, view } = panel();
  const q = within(view.container);
  await act(async () => fireEvent.click(q.getByRole("button", { name: "Horizontal" })));
  await act(async () => fireEvent.click(q.getByRole("button", { name: "Vertical" })));
  await act(async () => fireEvent.click(q.getByRole("button", { name: "Inclinada" })));
  await act(async () => fireEvent.click(q.getByRole("button", { name: "Ocultar guias" })));
  await act(async () => fireEvent.click(q.getByRole("button", { name: "Limpar as guias desta lâmina" })));
  expect(calls).toEqual(["tool:h", "tool:v", "tool:diag", "show:false", "clear"]);
});

test("the guide in use is pressed, and pressing it again stops drawing; no clear without guides", async () => {
  const { calls, view } = panel({ guideTool: "v", guidesHere: 0 });
  const q = within(view.container);
  expect(q.getByRole("button", { name: "Vertical" }).getAttribute("aria-pressed")).toBe("true");
  expect(q.queryByRole("button", { name: "Limpar as guias desta lâmina" })).toBeNull();
  await act(async () => fireEvent.click(q.getByRole("button", { name: "Vertical" })));
  expect(calls).toEqual(["tool:"]);
});

test("redo this layer asks what should change, then sends it with the layer's name", async () => {
  const { calls, view } = panel();
  const q = within(view.container);
  await act(async () => fireEvent.click(q.getByRole("button", { name: "Refazer esta camada" })));
  const send = q.getByRole("button", { name: "Pedir ao agente" }) as HTMLButtonElement;
  expect(send.disabled).toBe(true);
  fireEvent.change(q.getByPlaceholderText("O que deve mudar nesta camada?"), { target: { value: "mais vermelho" } });
  await act(async () => fireEvent.click(q.getByRole("button", { name: "Pedir ao agente" })));
  expect(calls).toEqual(["redo:Selo:mais vermelho"]);
  // Back to the button, with the field empty.
  expect(q.getByRole("button", { name: "Refazer esta camada" })).toBeTruthy();
});
