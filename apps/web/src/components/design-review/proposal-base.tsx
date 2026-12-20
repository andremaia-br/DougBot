import { type DesignProposal, useDesignSource, type VideoReview } from "@dougbot/client";
import { editorPage, type FrameCommand, type FrameMessage } from "@dougbot/client/lib/design-bridge";
import { PAGE_SANDBOX } from "@dougbot/client/lib/isolated-page";
import { prefersReducedMotion } from "@dougbot/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import { usePageUrl } from "@/components/artifacts/HtmlFrame";

/*
 * What an agent's proposal is compared with under the curtain (docs/adr/doug-0010-design-review.md, addendum
 * 2026-12-20, part 3): the very version it was made from, never the nearest version with pictures. A version a person
 * saved by hand in the editor has a page and no pictures, so that slide is drawn from its page, in a frame scaled to
 * the board. Kept apart from the comparison of versions (`compare.ts`), which has its own rules.
 */

type Version = VideoReview["versions"][number];

/** The proposal's base for this slide: its picture when it has one, else its page; null when it has neither. */
export function proposalBase(
  versions: VideoReview["versions"],
  proposal: Pick<DesignProposal, "baseVersion">,
  slide: number,
): { version: Version; picture: boolean } | null {
  const base = versions.find((v) => v.version === proposal.baseVersion);
  if (!base) return null;
  const picture = Boolean(base.pages[slide - 1]) && !base.missingPages?.includes(slide);
  if (picture) return { version: base, picture: true };
  return base.source ? { version: base, picture: false } : null;
}

/** Brings the stage into view when a person asks to see a proposal from below it (a phone), gently unless asked not to. */
export function showStage(stage: HTMLElement | null, focus: HTMLElement | null) {
  if (!stage) return;
  stage.scrollIntoView?.({ behavior: prefersReducedMotion() ? "auto" : "smooth", block: "nearest" });
  focus?.focus({ preventScroll: true });
}

/**
 * One slide of a version's page, as the older side of the curtain: the page in the editor's isolated frame, showing
 * that slide only, scaled from its own size to the board's width, never touched (the curtain takes the pointer).
 */
export function BaseFrame({
  orgId,
  reviewId,
  version,
  slide,
  width,
  clip,
  title,
}: {
  orgId: string;
  reviewId: string;
  version: number;
  slide: number;
  /** The board's width on screen, in pixels. */
  width: number;
  clip: string;
  title: string;
}) {
  const source = useDesignSource(orgId, reviewId, version, true);
  const page = useMemo(() => (source.data ? editorPage(source.data) : ""), [source.data]);
  const [ready, setReady] = useState(false);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const { url } = usePageUrl(page, ready);
  const frame = useRef<HTMLIFrameElement | null>(null);
  const k = size && size.w > 0 ? width / size.w : 0;
  const send = (cmd: FrameCommand) => frame.current?.contentWindow?.postMessage(cmd, "*");
  const sendRef = useRef(send);
  sendRef.current = send;
  const want = useRef({ slide, k });
  want.current = { slide, k };

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (!frame.current || e.source !== frame.current.contentWindow) return;
      const m = e.data as FrameMessage;
      if (!m || typeof m !== "object" || !("ed" in m)) return;
      if (m.ed === "ready" || m.ed === "slide") setSize({ w: m.w, h: m.h });
      if (m.ed === "ready") {
        setReady(true);
        sendRef.current({ ed: "mode", mode: "view" });
        sendRef.current({ ed: "slide", slide: want.current.slide });
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);
  useEffect(() => {
    if (ready) sendRef.current({ ed: "slide", slide });
  }, [ready, slide]);
  useEffect(() => {
    if (ready && k > 0) sendRef.current({ ed: "scale", k });
  }, [ready, k]);

  if (!url) return null;
  return (
    <iframe
      ref={frame}
      title={title}
      src={url}
      sandbox={PAGE_SANDBOX}
      tabIndex={-1}
      aria-hidden="true"
      className="dr-frame dr-compare__older dr-compare__frame"
      data-ready={(ready && k > 0) || undefined}
      style={{
        width: size?.w ?? 1080,
        height: size?.h ?? 1350,
        transform: `scale(${k || 0.0001})`,
        clipPath: clip,
      }}
    />
  );
}
