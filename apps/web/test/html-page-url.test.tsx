import { afterEach, expect, test } from "bun:test";
import { setupDom } from "@dougbot/ui/testing/dom";

setupDom();

import { cleanup, renderHook } from "@testing-library/react";
import { usePageUrl } from "@/components/artifacts/HtmlFrame";

/*
 * The address a page goes into its frame by. Switching a design review's version (docs/adr/doug-0010-design-review.md)
 * handed the new frame the last page's blob address, already revoked, for one render: the browser showed its own
 * "file not found" page ("Talvez ele tenha sido movido, editado ou excluído.") before "Abrindo a peça…".
 */

afterEach(cleanup);

test("an address is only ever handed out for its own page, never once revoked", () => {
  const made: string[] = [];
  const revoked = new Set<string>();
  const create = URL.createObjectURL;
  const revoke = URL.revokeObjectURL;
  URL.createObjectURL = () => {
    const url = `blob:test/${made.length + 1}`;
    made.push(url);
    return url;
  };
  URL.revokeObjectURL = (url: string) => {
    revoked.add(url);
  };
  try {
    const view = renderHook(
      ({ page }) => {
        const { url } = usePageUrl(page, false);
        // Every render's answer: what the frame would open right then.
        if (url && revoked.has(url)) throw new Error(`revoked address handed out: ${url}`);
        return url;
      },
      { initialProps: { page: "<p>V3</p>" } },
    );
    expect(view.result.current).toBe("blob:test/1");
    // The next version's page is still loading: nothing to open, not the last one's address.
    view.rerender({ page: "" });
    expect(view.result.current).toBeNull();
    expect(revoked.has("blob:test/1")).toBe(true);
    view.rerender({ page: "<p>V4</p>" });
    expect(view.result.current).toBe("blob:test/2");
    // Straight from one page to another, too.
    view.rerender({ page: "<p>V2</p>" });
    expect(view.result.current).toBe("blob:test/3");
  } finally {
    URL.createObjectURL = create;
    URL.revokeObjectURL = revoke;
  }
});
