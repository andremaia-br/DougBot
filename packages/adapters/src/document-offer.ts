import { existsSync, readFileSync } from "node:fs";

/**
 * What to offer when a document cannot become pages (docs/adr/doug-0010-design-review.md, addendum 2026-12-20): not a
 * bare refusal but the whole way out, as plain fields an agent can read: why it failed, which system this server runs
 * on, the exact command for that system, what to do right now instead, and that the same file can be sent again as
 * soon as the tool is there (tools are looked for on each file, so nothing restarts).
 *
 * Nothing here installs anything. A person decides, and an agent with a computer runs the command only with their ok.
 */

export type SystemId = "docker" | "macos" | "debian" | "alpine" | "fedora" | "windows" | "linux";

/** Why a document was not turned into pages, in words a program can switch on. */
export type OfferReason =
  | "unsupported_format"
  | "documents_off"
  | "office_off"
  | "no_pdf_tool"
  | "no_office_tool"
  | "too_many_pages"
  | "too_large"
  | "corrupt"
  | "timeout";

export interface DocumentOffer {
  reason: OfferReason;
  /** The family of tool that is missing: `pdf`, `office` or none. */
  need: "pdf" | "office" | null;
  system: SystemId;
  /** The exact command for `system`, or null when nothing needs installing. */
  command: string | null;
  /** Something to do right now, without installing anything. */
  alternative: string;
  /** The guide that covers every system. */
  docs: string;
  /** What happens after installing: the same file can be sent again, no restart. */
  retry: "same_file";
  /** An agent with a computer may run `command` only after the person says yes. */
  install: "person_decides";
}

export const DOCS_PATH = "docs/document-conversion.md";

export interface SystemProbe {
  platform: NodeJS.Platform;
  /** The text of /etc/os-release, when there is one. */
  osRelease?: string;
  exists?: (file: string) => boolean;
  env?: Readonly<Record<string, string | undefined>>;
}

/** The system this server runs on, as far as installing a package goes. */
export function detectSystem(probe: Partial<SystemProbe> = {}): SystemId {
  const platform = probe.platform ?? process.platform;
  const exists = probe.exists ?? existsSync;
  const env = probe.env ?? process.env;
  if (platform === "darwin") return "macos";
  if (platform === "win32") return "windows";
  if (exists("/.dockerenv") || exists("/run/.containerenv") || env.DOUGBOT_IN_DOCKER === "1") return "docker";
  let text = probe.osRelease;
  if (text === undefined) {
    try {
      text = readFileSync("/etc/os-release", "utf8");
    } catch {
      text = "";
    }
  }
  const ids = /^ID(?:_LIKE)?=(.*)$/gm;
  const found: string[] = [];
  for (let m = ids.exec(text); m; m = ids.exec(text)) found.push(...(m[1] ?? "").replaceAll('"', "").split(/\s+/));
  if (found.includes("alpine")) return "alpine";
  if (found.some((id) => id === "debian" || id === "ubuntu")) return "debian";
  if (found.some((id) => id === "fedora" || id === "rhel" || id === "centos")) return "fedora";
  return "linux";
}

const PDF_COMMAND: Record<SystemId, string> = {
  docker: "docker build -t dougbot . (the standard image already has poppler-utils)",
  macos: "brew install poppler (a Mac also renders PDFs on its own, with no install)",
  debian: "sudo apt install poppler-utils",
  alpine: "apk add poppler-utils",
  fedora: "sudo dnf install poppler-utils",
  windows: "install Ghostscript (https://ghostscript.com) or poppler and set GHOSTSCRIPT_PATH or PDFTOPPM_PATH",
  linux: "install poppler-utils (pdftoppm) or ghostscript with your package manager",
};

const OFFICE_COMMAND: Record<SystemId, string> = {
  docker: "docker build --build-arg WITH_OFFICE=1 -t dougbot:office . (then run that image)",
  macos: "brew install --cask libreoffice",
  debian:
    "sudo apt install --no-install-recommends libreoffice-writer libreoffice-calc libreoffice-impress fonts-liberation fonts-crosextra-carlito fonts-crosextra-caladea",
  alpine: "apk add libreoffice font-liberation font-carlito",
  fedora: "sudo dnf install libreoffice-writer libreoffice-calc libreoffice-impress",
  windows: "install LibreOffice (https://www.libreoffice.org) and set SOFFICE_PATH to soffice.exe",
  linux: "install LibreOffice (writer, calc and impress) with your package manager, or set SOFFICE_PATH",
};

const BASE = { docs: DOCS_PATH, retry: "same_file", install: "person_decides" } as const;

/** The offer for one failure. `name` is the file, for the spreadsheet hint. */
export function offerFor(
  reason: OfferReason,
  system: SystemId,
  options: { name?: string; maxPages?: number } = {},
): DocumentOffer {
  const sheet = /\.(xlsx?|ods|csv)$/i.test(options.name ?? "");
  switch (reason) {
    case "no_pdf_tool":
      return {
        reason,
        need: "pdf",
        system,
        command: PDF_COMMAND[system],
        alternative: "Export each page as a PNG and send those pictures in order.",
        ...BASE,
      };
    case "no_office_tool":
      return {
        reason,
        need: "office",
        system,
        command: OFFICE_COMMAND[system],
        alternative: "Export the file as PDF (File, Export as PDF) and send the PDF, or send one PNG per page.",
        ...BASE,
      };
    case "office_off":
      return {
        reason,
        need: "office",
        system,
        command: null,
        alternative:
          "Export the file as PDF and send the PDF, or ask whoever runs the server to remove DOCUMENT_OFFICE=off.",
        ...BASE,
      };
    case "documents_off":
      return {
        reason,
        need: null,
        system,
        command: null,
        alternative: "Send one PNG, JPG or WebP per page, or ask whoever runs the server to remove DOCUMENT_PAGES=off.",
        ...BASE,
      };
    case "too_many_pages":
      return {
        reason,
        need: null,
        system,
        command: null,
        alternative: sheet
          ? "Set a print area in the spreadsheet (Page Layout, Print Area) or send only the sheet that matters, then send it again."
          : `Send fewer pages (at most ${options.maxPages ?? 60}), for instance the pages that need review.`,
        ...BASE,
      };
    case "too_large":
      return {
        reason,
        need: null,
        system,
        command: null,
        alternative: "Reduce the file (compress its pictures, or split it) and send it again.",
        ...BASE,
      };
    case "corrupt":
      return {
        reason,
        need: null,
        system,
        command: null,
        alternative:
          "Open the file and save it again (or export it as PDF). If it has a password, remove the password first.",
        ...BASE,
      };
    case "timeout":
      return {
        reason,
        need: null,
        system,
        command: null,
        alternative: "Split the file in parts, or ask whoever runs the server to raise DOCUMENT_TIMEOUT_SECONDS.",
        ...BASE,
      };
    default:
      return {
        reason: "unsupported_format",
        need: null,
        system,
        command: null,
        alternative:
          "Export it as PDF, or as PNG, JPG or WebP, and send that. PDF, Word, PowerPoint, Excel, OpenDocument, rtf and csv work.",
        ...BASE,
      };
  }
}

/** The offer as words for a person, ending in one `[offer key=value ...]` tag a program can read. */
export function offerText(offer: DocumentOffer): string {
  const parts: string[] = [];
  if (offer.command) parts.push(`To install it on this server (${offer.system}): ${offer.command}.`);
  parts.push(offer.alternative);
  if (offer.command) parts.push("Once installed, send the same file again: no restart needed.");
  parts.push(`Guide: ${offer.docs}.`);
  parts.push(`[offer reason=${offer.reason} need=${offer.need ?? "none"} system=${offer.system}]`);
  return parts.join(" ");
}

/** Flat fields that fit an error's params. */
export function offerParams(offer: DocumentOffer): Record<string, string | null> {
  return {
    reason: offer.reason,
    need: offer.need,
    system: offer.system,
    command: offer.command,
    alternative: offer.alternative,
    docs: offer.docs,
    retry: offer.retry,
    install: offer.install,
  };
}

/** The command for every system, one line each: what a status check shows, since it does not know who will read it. */
export function installEverywhere(need: "pdf" | "office"): string {
  const table = need === "pdf" ? PDF_COMMAND : OFFICE_COMMAND;
  const systems: SystemId[] = ["debian", "alpine", "fedora", "macos", "docker", "windows"];
  return `${need === "pdf" ? "PDF" : "Office files"}: ${systems.map((id) => `${id}: ${table[id]}`).join("; ")}.`;
}
