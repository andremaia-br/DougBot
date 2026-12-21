import { expect, test } from "bun:test";
import { type BrainTool, mcpListing } from "../src";

test("an agent with more than 200 tools still lists find_tools, use_tool and its connectors' tools", () => {
  const listed = (name: string): BrainTool => ({ name, description: name, inputSchema: { type: "object" } });
  // The bridge's order: our own by name, the on-demand pair, then the connectors' (`allBridgeTools`).
  const names = [
    ...Array.from({ length: 240 }, (_, i) => `own_${i}`),
    "find_tools",
    "use_tool",
    ...Array.from({ length: 100 }, (_, i) => `google_docs_${i}`),
  ];
  expect(mcpListing(names.map(listed)).map((t) => t.name)).toEqual(names);
});
