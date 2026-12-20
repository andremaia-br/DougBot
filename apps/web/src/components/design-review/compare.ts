import type { VideoReview } from "@dougbot/client";

/*
 * Comparing a slide with the same slide of the version before it (docs/adr/doug-0010-design-review.md): the older
 * picture sits under a draggable curtain on top of the newer one. Pure helpers, so the rules are tested apart from
 * the stage.
 */

/** The curtain before anyone drags it: half and half. */
export const CURTAIN_START = 0.5;

/**
 * Whether a version shows this slide as a picture. A version saved in the editor may have no pictures, only its page
 * (doug-0010 §5): it is shown live, in a frame of its own.
 */
export function hasPicture(v: VideoReview["versions"][number], slide: number): boolean {
  return Boolean(v.pages[slide - 1]) && !v.missingPages?.includes(slide);
}

/**
 * The version right before this one that shows this slide, or null when there is nothing to compare with: its picture,
 * or, for a version that is only its page (made by hand in the editor), the page itself. Skipping those compared a V4
 * with the V2 and left the V3 out.
 */
export function previousVersion(
  versions: VideoReview["versions"],
  version: number,
  slide: number,
): VideoReview["versions"][number] | null {
  let found: VideoReview["versions"][number] | null = null;
  for (const v of versions) {
    if (v.version >= version) continue;
    const pageOnly = v.pages.length === 0 && v.source;
    if (!hasPicture(v, slide) && !pageOnly) continue;
    if (!found || v.version > found.version) found = v;
  }
  return found;
}

/** Where the curtain stands, 0 (all the newer) to 1 (all the older), for a pointer at `clientX` over the board. */
export function curtainAt(clientX: number, rect: { left: number; width: number }): number {
  if (rect.width <= 0) return CURTAIN_START;
  return Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
}

/** The older picture shows from the left edge up to the curtain: what `clip-path` cuts from its right side. */
export function olderClip(curtain: number): string {
  return `inset(0 ${((1 - Math.min(1, Math.max(0, curtain))) * 100).toFixed(2)}% 0 0)`;
}

/** An arrow key moves the curtain by a tenth, Shift by a hundredth; Home and End send it to the ends. */
export function curtainKey(key: string, curtain: number, shift: boolean): number | null {
  const step = shift ? 0.01 : 0.1;
  if (key === "ArrowLeft") return Math.max(0, curtain - step);
  if (key === "ArrowRight") return Math.min(1, curtain + step);
  if (key === "Home") return 0;
  if (key === "End") return 1;
  return null;
}
