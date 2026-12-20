import { useDesignSource } from "@dougbot/client";
import { editorPage, type FrameCommand, type FrameMessage } from "@dougbot/client/lib/design-bridge";
import { PAGE_SANDBOX } from "@dougbot/client/lib/isolated-page";
import { useEffect, useMemo, useRef, useState } from "react";
import { usePageUrl } from "@/components/artifacts/HtmlFrame";

/** The slide's own size, in its own pixels, fitted whole into a box of `box` pixels: the scale and the margins. */
export function fitSlide(size: { w: number; h: number }, box: { w: number; h: number }) {
  const k = size.w > 0 && size.h > 0 ? Math.max(0, Math.min(box.w / size.w, box.h / size.h)) : 0;
  return { k, x: (box.w - size.w * k) / 2, y: (box.h - size.h * k) / 2 };
}

/**
 * One version's slide shown from its page, where the version has no picture of it: a version saved by hand in the
 * editor (docs/adr/doug-0010-design-review.md §5). The page runs as in the editor, isolated (ADR 0019), on one slide in
 * view mode, laid out at the slide's own size (1080 x 1080, 1080 x 1350…) and scaled whole into the box, so it reads
 * the same on a phone as on a wide screen. Nothing on it takes a touch: it sits under the stage's own layers.
 */
export function VersionFrame({
  orgId,
  reviewId,
  version,
  slide,
  box,
  title,
}: {
  orgId: string;
  reviewId: string;
  version: number;
  slide: number;
  /** The box it fills, in screen pixels. */
  box: { w: number; h: number };
  title: string;
}) {
  const source = useDesignSource(orgId, reviewId, version, true);
  const page = useMemo(() => (source.data ? editorPage(source.data) : ""), [source.data]);
  const frame = useRef<HTMLIFrameElement | null>(null);
  const [ready, setReady] = useState(false);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const { url } = usePageUrl(page, ready);
  const fit = fitSlide(size ?? box, box);
  const slideRef = useRef(slide);
  slideRef.current = slide;

  // biome-ignore lint/correctness/useExhaustiveDependencies: another page starts over
  useEffect(() => {
    setReady(false);
    setSize(null);
  }, [page]);

  useEffect(() => {
    const send = (cmd: FrameCommand) => frame.current?.contentWindow?.postMessage(cmd, "*");
    const onMessage = (e: MessageEvent) => {
      if (!frame.current || e.source !== frame.current.contentWindow) return;
      const m = e.data as FrameMessage;
      if (!m || typeof m !== "object" || !("ed" in m)) return;
      if (m.ed === "ready") {
        setReady(true);
        setSize({ w: m.w, h: m.h });
        send({ ed: "mode", mode: "view" });
        send({ ed: "slide", slide: slideRef.current });
      } else if (m.ed === "slide") setSize({ w: m.w, h: m.h });
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);
  useEffect(() => {
    if (ready) frame.current?.contentWindow?.postMessage({ ed: "slide", slide } satisfies FrameCommand, "*");
  }, [ready, slide]);
  useEffect(() => {
    if (ready && fit.k > 0)
      frame.current?.contentWindow?.postMessage({ ed: "scale", k: fit.k } satisfies FrameCommand, "*");
  }, [ready, fit.k]);

  if (!url) return null;
  return (
    <iframe
      ref={frame}
      title={title}
      src={url}
      sandbox={PAGE_SANDBOX}
      className="dr-frame"
      tabIndex={-1}
      style={{
        width: size?.w ?? box.w,
        height: size?.h ?? box.h,
        transform: `translate(${fit.x}px, ${fit.y}px) scale(${fit.k})`,
        visibility: size ? undefined : "hidden",
      }}
    />
  );
}
