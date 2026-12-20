import { afterEach, expect, test } from "bun:test";
import { setupDom } from "@dougbot/ui/testing/dom";

setupDom();

import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { useState } from "react";
import { LayerText } from "@/components/design-review/LayerPanel";

/*
 * The text field of a layer in the editor's panel (docs/adr/doug-0010-design-review.md §4). The piece answers every
 * change with the words as the browser reads them back, which drops a space at the end of a line: typed one key at a
 * time, "Garanta sua vaga" came out "Garantasuavaga" and a space then "x" came out "x".
 */

afterEach(cleanup);

/** The panel and a piece that answers each change a beat later, its spaces collapsed as innerText reads them. */
function Piece({ start, sent }: { start: string; sent: string[] }) {
  const [words, setWords] = useState(start);
  return (
    <LayerText
      id="l1"
      label="Texto"
      value={words}
      onChange={(text) => {
        sent.push(text);
        setTimeout(
          () =>
            setWords(
              text
                .replace(/[ \t]+/g, " ")
                .replace(/ +$/gm, "")
                .replace(/^ +/gm, ""),
            ),
          0,
        );
      }}
    />
  );
}

async function type(box: HTMLTextAreaElement, keys: string) {
  for (const key of keys) {
    // A key goes where the caret is, at the end: on top of whatever the field shows now.
    fireEvent.change(box, { target: { value: box.value + key } });
    await act(() => new Promise((r) => setTimeout(r, 1)));
  }
}

for (const [start, keys, want] of [
  ["", "Garanta sua vaga", "Garanta sua vaga"],
  ["", " x", " x"],
  ["Matrículas abertas", " 2027  já", "Matrículas abertas 2027  já"],
] as const) {
  test(`typing "${keys}" with the space bar keeps every space (${want})`, async () => {
    const sent: string[] = [];
    const view = render(<Piece start={start} sent={sent} />);
    const box = view.getByLabelText("Texto") as HTMLTextAreaElement;
    fireEvent.focus(box);
    await type(box, keys);
    expect(box.value).toBe(want);
    expect(sent.at(-1)).toBe(want);
  });
}

test("once the focus leaves, the field shows the piece's words again (an undo from the panel)", async () => {
  const sent: string[] = [];
  const view = render(<Piece start="Oi" sent={sent} />);
  const box = view.getByLabelText("Texto") as HTMLTextAreaElement;
  fireEvent.focus(box);
  await type(box, " ");
  expect(box.value).toBe("Oi ");
  fireEvent.blur(box);
  await act(() => new Promise((r) => setTimeout(r, 1)));
  expect(box.value).toBe("Oi");
});
