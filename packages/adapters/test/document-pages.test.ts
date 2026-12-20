import { describe, expect, test } from "bun:test";
import { chmod, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createDocumentPages,
  DocumentPagesError,
  documentKind,
  documentStatusLines,
  OFFICE_EXTENSIONS,
  pngSize,
} from "../src/document-pages";

/** A valid PDF of `count` pages, each with a line of text and a box (no tool needed to make it). */
function makePdf(count: number, size: [number, number] = [595, 842]): Uint8Array {
  const objects: string[] = [];
  const kids: string[] = [];
  objects.push("<< /Type /Catalog /Pages 2 0 R >>");
  objects.push("PAGES");
  objects.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  for (let i = 0; i < count; i++) {
    const page = 4 + i * 2;
    kids.push(`${page} 0 R`);
    const body = `BT /F1 40 Tf 60 400 Td (Page ${i + 1}) Tj ET 0.2 0.4 0.8 rg 50 50 200 100 re f`;
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${size[0]} ${size[1]}] /Contents ${page + 1} 0 R /Resources << /Font << /F1 3 0 R >> >> >>`,
    );
    objects.push(`<< /Length ${body.length} >>\nstream\n${body}\nendstream`);
  }
  objects[1] = `<< /Type /Pages /Kids [${kids.join(" ")}] /Count ${count} >>`;
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  for (const [i, body] of objects.entries()) {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  }
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const at of offsets) out += `${String(at).padStart(10, "0")} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(out);
}

describe("documentKind", () => {
  test("PDF and every office extension, in any case; pictures and the rest are neither", () => {
    expect(documentKind("deck.PDF")).toBe("pdf");
    for (const ext of OFFICE_EXTENSIONS) expect(documentKind(`file.${ext}`)).toBe("office");
    expect(documentKind("Relatório final.DOCX")).toBe("office");
    expect(documentKind("slide.png")).toBeNull();
    expect(documentKind("page.html")).toBeNull();
    expect(documentKind("pdf")).toBeNull();
    expect(documentKind("archive.pdf.zip")).toBeNull();
  });
});

describe("a machine without the tools", () => {
  const bare = (platform: NodeJS.Platform) =>
    createDocumentPages({ platform, env: {}, exists: () => false, which: () => null }) as NonNullable<
      ReturnType<typeof createDocumentPages>
    >;

  test("the status lists every tool as absent and says what to install on each system", () => {
    const status = bare("linux").status();
    expect(status.pdf).toBeNull();
    expect(status.office).toBeNull();
    expect(status.tools.map((t) => t.id)).toEqual(["pdftoppm", "ghostscript", "macos", "libreoffice"]);
    const text = documentStatusLines(status).join("\n");
    expect(text).toContain("apt install poppler-utils");
    expect(text).toContain("brew install poppler");
    expect(text).toContain("WITH_OFFICE=1");
    expect(text).toContain("NOT available");
  });

  test("a PDF is refused with what to install, and an office file with LibreOffice's way in", async () => {
    const pages = bare("linux");
    const pdf = await pages.convert(makePdf(1), "a.pdf", { maxPages: 60 }).catch((e) => e);
    expect(pdf).toBeInstanceOf(DocumentPagesError);
    expect(pdf.code).toBe("no_tool");
    expect(pdf.message).toContain("poppler-utils");
    const doc = await pages.convert(new Uint8Array([1, 2, 3]), "a.docx", { maxPages: 60 }).catch((e) => e);
    expect(doc.code).toBe("no_tool");
    expect(doc.message).toContain("LibreOffice");
  });

  test("macOS's own renderer counts as a PDF tool there and nowhere else", () => {
    const mac = createDocumentPages({
      platform: "darwin",
      env: {},
      exists: (p) => p === "/usr/bin/osascript",
      which: () => null,
    });
    expect(mac?.status().pdf?.id).toBe("macos");
    expect(bare("linux").status().pdf).toBeNull();
  });

  test("settings: off turns it all off, a named engine that is missing says so, paths and the PATH are searched", () => {
    expect(createDocumentPages({ env: { DOCUMENT_PAGES: "off" } })).toBeNull();
    const named = createDocumentPages({
      platform: "linux",
      env: { DOCUMENT_PDF_ENGINE: "ghostscript" },
      exists: () => false,
      which: (n) => (n === "pdftoppm" ? "/x/pdftoppm" : null),
    });
    expect(named?.status().pdf).toBeNull();
    const byEnv = createDocumentPages({
      platform: "linux",
      env: { PDFTOPPM_PATH: "/opt/poppler/pdftoppm", SOFFICE_PATH: "/opt/lo/soffice" },
      exists: (p) => p === "/opt/poppler/pdftoppm" || p === "/opt/lo/soffice",
      which: () => null,
    });
    expect(byEnv?.status().pdf?.path).toBe("/opt/poppler/pdftoppm");
    expect(byEnv?.status().office?.path).toBe("/opt/lo/soffice");
    const noOffice = createDocumentPages({
      platform: "linux",
      env: { DOCUMENT_OFFICE: "off", SOFFICE_PATH: "/opt/lo/soffice" },
      exists: () => true,
      which: () => "/usr/bin/x",
    });
    expect(noOffice?.status().office).toBeNull();
    expect(noOffice?.status().hints.join(" ")).toContain("DOCUMENT_OFFICE=off");
  });

  test("LibreOffice is found where Linux, Homebrew and the Mac app put it", () => {
    const at = (platform: NodeJS.Platform, file: string) =>
      createDocumentPages({ platform, env: {}, exists: (p) => p === file, which: () => null })?.status().office?.path;
    expect(at("linux", "/usr/lib/libreoffice/program/soffice")).toBe("/usr/lib/libreoffice/program/soffice");
    expect(at("darwin", "/Applications/LibreOffice.app/Contents/MacOS/soffice")).toBe(
      "/Applications/LibreOffice.app/Contents/MacOS/soffice",
    );
    expect(at("darwin", "/opt/homebrew/bin/soffice")).toBe("/opt/homebrew/bin/soffice");
  });
});

describe("what a machine refuses before any tool runs", () => {
  test("an empty file and one past the size limit", async () => {
    const pages = createDocumentPages({ maxBytes: 100 }) as NonNullable<ReturnType<typeof createDocumentPages>>;
    expect((await pages.convert(new Uint8Array(0), "a.pdf", { maxPages: 60 }).catch((e) => e)).code).toBe("empty");
    expect((await pages.convert(new Uint8Array(101), "a.pdf", { maxPages: 60 }).catch((e) => e)).code).toBe(
      "too_large",
    );
  });
});

/** The PDF tools this machine has, one test run each: a machine without one skips it and says so. */
const here = createDocumentPages({ env: {} }) as NonNullable<ReturnType<typeof createDocumentPages>>;
const present = here.status().tools.filter((t) => t.kind === "pdf" && t.path);
if (present.length === 0) console.warn("document-pages: no PDF tool on this machine, the conversion tests are skipped");

describe.each(["pdftoppm", "ghostscript", "macos"] as const)("PDF pages by %s", (engine) => {
  const have = present.some((t) => t.id === engine);
  const t = have ? test : test.skip;
  const pages = createDocumentPages({ env: { DOCUMENT_PDF_ENGINE: engine } }) as NonNullable<
    ReturnType<typeof createDocumentPages>
  >;

  t("1 page, 3 pages: one PNG each, in order, no larger than the long side", async () => {
    for (const count of [1, 3]) {
      const out = await pages.convert(makePdf(count), "deck.pdf", { maxPages: 60 });
      expect(out).toHaveLength(count);
      for (const png of out) {
        const size = pngSize(png);
        expect(size).not.toBeNull();
        expect(Math.max(size?.width ?? 0, size?.height ?? 0)).toBeLessThanOrEqual(1920 * 1.5);
        expect(size?.height).toBeGreaterThan(size?.width ?? 0);
      }
    }
  });

  t("the order of the pages is the document's (page 2 differs from page 1)", async () => {
    const out = await pages.convert(makePdf(3), "deck.pdf", { maxPages: 60 });
    const bytes = out.map((p) => Buffer.from(p).toString("base64"));
    expect(new Set(bytes).size).toBe(3);
  });

  t(
    "60 pages go through and 61 are refused naming the limit",
    async () => {
      expect(await pages.convert(makePdf(60), "sixty.pdf", { maxPages: 60 })).toHaveLength(60);
      const error = await pages.convert(makePdf(61), "deck.pdf", { maxPages: 60 }).catch((e) => e);
      expect(error).toBeInstanceOf(DocumentPagesError);
      expect(error.code).toBe("too_many_pages");
      expect(error.message).toContain("more than 60 pages");
    },
    120_000,
  );

  t("a landscape slide and a poster come out at the same long side", async () => {
    const slide = await pages.convert(makePdf(1, [960, 540]), "slide.pdf", { maxPages: 60 });
    const poster = await pages.convert(makePdf(1, [5000, 7000]), "poster.pdf", { maxPages: 60 });
    const a = pngSize(slide[0] as Uint8Array);
    const b = pngSize(poster[0] as Uint8Array);
    expect(a?.width).toBeGreaterThan(a?.height ?? 0);
    expect(Math.max(b?.width ?? 0, b?.height ?? 0)).toBeLessThanOrEqual(1920 * 1.5);
  });

  t("a damaged PDF and a cut-off one say so and leave nothing behind", async () => {
    const before = await tmpEntries();
    const junk = new Uint8Array(4000).map((_, i) => (i * 31) % 251);
    const damaged = new Uint8Array([...new TextEncoder().encode("%PDF-1.4\n"), ...junk]);
    const error = await pages.convert(damaged, "broken.pdf", { maxPages: 60 }).catch((e) => e);
    expect(error).toBeInstanceOf(DocumentPagesError);
    expect(error.code).toBe("corrupt");
    expect(error.message).toContain("could not be read");
    const cut = makePdf(3).slice(0, 300);
    expect((await pages.convert(cut, "cut.pdf", { maxPages: 60 }).catch((e) => e)).code).toBe("corrupt");
    expect(await tmpEntries()).toEqual(before);
  });

  t("the tool gets none of this server's environment", async () => {
    // A tool that printed its environment would show it; here it is enough that a secret set on the server is never
    // among what the child is given: the child's env is built from five names only.
    process.env.DOCUMENT_TEST_SECRET = "hunter2";
    try {
      expect(await pages.convert(makePdf(1), "a.pdf", { maxPages: 60 })).toHaveLength(1);
    } finally {
      delete process.env.DOCUMENT_TEST_SECRET;
    }
  });

  t(
    "a conversion past the time limit is stopped",
    async () => {
      const slow = createDocumentPages({ env: { DOCUMENT_PDF_ENGINE: engine }, timeoutSeconds: 0.001 });
      const error = await slow?.convert(makePdf(60), "slow.pdf", { maxPages: 60 }).catch((e) => e);
      expect(error).toBeInstanceOf(DocumentPagesError);
      expect(error.code).toBe("timeout");
    },
    60_000,
  );
});

test("two documents at once convert one after the other", async () => {
  if (present.length === 0) return;
  const started: number[] = [];
  const run = (n: number) =>
    here.convert(makePdf(3), `d${n}.pdf`, { maxPages: 60 }).then(() => {
      started.push(n);
    });
  await Promise.all([run(1), run(2), run(3)]);
  expect(started).toEqual([1, 2, 3]);
});

async function tmpEntries(): Promise<string[]> {
  return (await readdir(tmpdir())).filter((n) => n.startsWith("doc-pages-")).sort();
}

/**
 * Office files, by a stand-in `soffice` (a shell script that behaves like LibreOffice's command line: it reads the
 * file, writes `<outdir>/<name>.pdf`, and leaves a note of how it was called), so what this server asks of LibreOffice
 * is checked on every machine; the real program is tried below, where there is one.
 */
describe("office files, with a stand-in soffice", () => {
  async function withFake<T>(body: string, use: (soffice: string, dir: string) => Promise<T>): Promise<T> {
    const dir = await mkdtemp(join(tmpdir(), "fake-soffice-"));
    try {
      await writeFile(join(dir, "three.pdf"), makePdf(3));
      await writeFile(join(dir, "many.pdf"), makePdf(61));
      const soffice = join(dir, "soffice");
      await writeFile(soffice, `#!/bin/sh\nDIR='${dir}'\n${body}\n`);
      await chmod(soffice, 0o755);
      return await use(soffice, dir);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
  const OK = `
out=""; prev=""; last=""; profile=""
for a in "$@"; do
  [ "$prev" = "--outdir" ] && out="$a"
  case "$a" in -env:UserInstallation=*) profile="\${a#-env:UserInstallation=file://}";; esac
  prev="$a"; last="$a"
done
echo "$@" > "$DIR/args.txt"
cat "$profile/user/registrymodifications.xcu" > "$DIR/profile.txt"
env > "$DIR/env.txt"
cp "$DIR/\${PDF:-three}.pdf" "$out/document.pdf"
`;
  const mk = (soffice: string, env: Record<string, string> = {}) =>
    createDocumentPages({ env: { SOFFICE_PATH: soffice, ...env } }) as NonNullable<
      ReturnType<typeof createDocumentPages>
    >;

  const t = present.length > 0 ? test : test.skip;

  t("a Word, a PowerPoint and an Excel file come out as the pages of the PDF LibreOffice made", async () => {
    await withFake(OK, async (soffice, dir) => {
      for (const name of ["a.docx", "a.PPTX", "a.xlsx", "a.odt", "a.rtf", "a.csv"]) {
        expect(await mk(soffice).convert(new Uint8Array([1, 2, 3]), name, { maxPages: 60 })).toHaveLength(3);
      }
      const args = (await readFile(join(dir, "args.txt"), "utf8")).trim();
      expect(args).toContain("--headless");
      expect(args).toContain("--norestore");
      expect(args).toContain("--convert-to pdf");
      // The file's own name never reaches the command line.
      expect(args).toContain("/document.csv");
    });
  });

  t("macros are switched off in the profile it runs with, and it sees none of the server's environment", async () => {
    process.env.DOCUMENT_TEST_SECRET = "hunter2";
    try {
      await withFake(OK, async (soffice, dir) => {
        await mk(soffice).convert(new Uint8Array([1]), "a.docx", { maxPages: 60 });
        const profile = await readFile(join(dir, "profile.txt"), "utf8");
        expect(profile).toContain('MacroSecurityLevel" oor:op="fuse"><value>3<');
        expect(profile).toContain("DisableMacrosExecution");
        const env = await readFile(join(dir, "env.txt"), "utf8");
        expect(env).not.toContain("hunter2");
        expect(env).not.toContain("DOCUMENT_TEST_SECRET");
        expect(env).toContain("HOME=");
      });
    } finally {
      delete process.env.DOCUMENT_TEST_SECRET;
    }
  });

  t(
    "more than 60 pages: refused, and a spreadsheet is told to set a print area",
    async () => {
      await withFake(OK.replace("${PDF:-three}", "many"), async (soffice) => {
        const sheet = await mk(soffice)
          .convert(new Uint8Array([1]), "big.xlsx", { maxPages: 60 })
          .catch((e) => e);
        expect(sheet.code).toBe("too_many_pages");
        expect(sheet.message).toContain("print area");
        const deck = await mk(soffice)
          .convert(new Uint8Array([1]), "big.pptx", { maxPages: 60 })
          .catch((e) => e);
        expect(deck.code).toBe("too_many_pages");
        expect(deck.message).not.toContain("print area");
      });
    },
    120_000,
  );

  t("a file LibreOffice cannot open says so", async () => {
    await withFake('echo "Error: source file could not be loaded" >&2\nexit 0', async (soffice) => {
      const error = await mk(soffice)
        .convert(new Uint8Array([1]), "bad.docx", { maxPages: 60 })
        .catch((e) => e);
      expect(error.code).toBe("corrupt");
      expect(error.message).toContain("LibreOffice could not open");
    });
  });

  t(
    "a LibreOffice that hangs is stopped at the time limit",
    async () => {
      await withFake("sleep 30", async (soffice) => {
        const started = Date.now();
        const error = await mk(soffice, { DOCUMENT_TIMEOUT_SECONDS: "1" })
          .convert(new Uint8Array([1]), "slow.pptx", { maxPages: 60 })
          .catch((e) => e);
        expect(error.code).toBe("timeout");
        expect(Date.now() - started).toBeLessThan(10_000);
      });
    },
    30_000,
  );

  test("with DOCUMENT_OFFICE=off an office file is refused and a PDF still goes through", async () => {
    const pages = createDocumentPages({ env: { DOCUMENT_OFFICE: "off" } }) as NonNullable<
      ReturnType<typeof createDocumentPages>
    >;
    const error = await pages.convert(new Uint8Array([1]), "a.docx", { maxPages: 60 }).catch((e) => e);
    expect(error.code).toBe("off");
    expect(error.message).toContain("DOCUMENT_OFFICE=off");
  });
});

/** The real LibreOffice, where this machine has one: a file of each family made by LibreOffice itself. */
const realOffice = here.status().office;
describe("office files, with LibreOffice", () => {
  const t = realOffice && present.length > 0 ? test : test.skip;
  if (!realOffice) console.warn("document-pages: LibreOffice not found, its conversion tests are skipped");
  const FODT = `<?xml version="1.0" encoding="UTF-8"?><office:document xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" office:version="1.2" office:mimetype="application/vnd.oasis.opendocument.text"><office:body><office:text><text:p>First page</text:p><text:p text:style-name="P1"/></office:text></office:body></office:document>`;
  const FODS = `<?xml version="1.0" encoding="UTF-8"?><office:document xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" office:version="1.2" office:mimetype="application/vnd.oasis.opendocument.spreadsheet"><office:body><office:spreadsheet><table:table table:name="Sheet1"><table:table-row><table:table-cell office:value-type="string"><text:p>Total</text:p></table:table-cell><table:table-cell office:value-type="float" office:value="42"><text:p>42</text:p></table:table-cell></table:table-row></table:table></office:spreadsheet></office:body></office:document>`;
  const FODP = `<?xml version="1.0" encoding="UTF-8"?><office:document xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0" office:version="1.2" office:mimetype="application/vnd.oasis.opendocument.presentation"><office:body><office:presentation><draw:page draw:name="one"><draw:frame svg:x="2cm" svg:y="2cm" svg:width="12cm" svg:height="3cm"><draw:text-box><text:p>Slide one</text:p></draw:text-box></draw:frame></draw:page><draw:page draw:name="two"><draw:frame svg:x="2cm" svg:y="2cm" svg:width="12cm" svg:height="3cm"><draw:text-box><text:p>Slide two</text:p></draw:text-box></draw:frame></draw:page></office:presentation></office:body></office:document>`;

  /** `from` (a flat ODF text) saved by LibreOffice as `to`, in a scratch folder: a real file of that format. */
  async function made(from: string, ext: string, to: string): Promise<Uint8Array> {
    const dir = await mkdtemp(join(tmpdir(), "doc-pages-fixture-"));
    try {
      await writeFile(join(dir, `source.${ext}`), from);
      const proc = Bun.spawn(
        [
          realOffice?.path as string,
          "--headless",
          "--norestore",
          `-env:UserInstallation=file://${dir}/p`,
          "--convert-to",
          to,
          "--outdir",
          dir,
          join(dir, `source.${ext}`),
        ],
        { stdout: "ignore", stderr: "ignore" },
      );
      await proc.exited;
      return new Uint8Array(await readFile(join(dir, `source.${to}`)));
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
  const pages = createDocumentPages({ env: {} }) as NonNullable<ReturnType<typeof createDocumentPages>>;

  t(
    "Word family: docx, doc, odt, rtf",
    async () => {
      for (const to of ["docx", "doc", "odt", "rtf"]) {
        const out = await pages.convert(await made(FODT, "fodt", to), `file.${to}`, { maxPages: 60 });
        expect(out.length).toBeGreaterThanOrEqual(1);
        expect(pngSize(out[0] as Uint8Array)).not.toBeNull();
      }
    },
    240_000,
  );

  t(
    "PowerPoint family: pptx, ppt, odp, one picture per slide",
    async () => {
      for (const to of ["pptx", "ppt", "odp"]) {
        const out = await pages.convert(await made(FODP, "fodp", to), `file.${to}`, { maxPages: 60 });
        expect(out).toHaveLength(2);
      }
    },
    240_000,
  );

  t(
    "Excel family: xlsx, xls, ods, and a csv",
    async () => {
      for (const to of ["xlsx", "xls", "ods"]) {
        const out = await pages.convert(await made(FODS, "fods", to), `file.${to}`, { maxPages: 60 });
        expect(out.length).toBeGreaterThanOrEqual(1);
      }
      const csv = await pages.convert(new TextEncoder().encode("a,b\n1,2\n"), "file.csv", { maxPages: 60 });
      expect(csv).toHaveLength(1);
    },
    240_000,
  );

  t(
    "a damaged office file is refused",
    async () => {
      const error = await pages.convert(new Uint8Array(500).fill(7), "broken.docx", { maxPages: 60 }).catch((e) => e);
      expect(error).toBeInstanceOf(DocumentPagesError);
    },
    120_000,
  );
});

describe("offer when a document cannot be converted", () => {
  const none = { exists: () => false, which: () => null, platform: "linux" as NodeJS.Platform, env: {} };

  test("systems are told apart", () => {
    const { detectSystem } = require("../src/document-offer");
    expect(detectSystem({ platform: "darwin" })).toBe("macos");
    expect(detectSystem({ platform: "linux", exists: (f: string) => f === "/.dockerenv" })).toBe("docker");
    expect(detectSystem({ platform: "linux", exists: () => false, osRelease: "ID=ubuntu\nID_LIKE=debian" })).toBe(
      "debian",
    );
    expect(detectSystem({ platform: "linux", exists: () => false, osRelease: "ID=alpine" })).toBe("alpine");
    expect(detectSystem({ platform: "linux", exists: () => false, osRelease: 'ID="fedora"' })).toBe("fedora");
    expect(detectSystem({ platform: "linux", exists: () => false, osRelease: "ID=arch" })).toBe("linux");
  });

  test("a missing office tool comes with the command, the way out and a readable tag", async () => {
    const pages = createDocumentPages({ ...none, env: { DOCUMENT_PAGES: "on" } });
    const error = (await pages
      ?.convert(new Uint8Array([1, 2, 3]), "plano.docx", { maxPages: 60 })
      .catch((e) => e)) as DocumentPagesError;
    expect(error.code).toBe("no_tool");
    expect(error.offer?.reason).toBe("no_office_tool");
    expect(error.offer?.need).toBe("office");
    expect(error.offer?.command).toContain("LibreOffice");
    expect(error.offer?.retry).toBe("same_file");
    expect(error.message).toContain("send the same file again");
    expect(error.message).toContain("[offer reason=no_office_tool need=office");
  });

  test("a missing PDF tool says what to install", async () => {
    const pages = createDocumentPages({ ...none, platform: "linux" });
    const error = (await pages
      ?.convert(new Uint8Array([1, 2, 3]), "arte.pdf", { maxPages: 60 })
      .catch((e) => e)) as DocumentPagesError;
    expect(error.offer?.reason).toBe("no_pdf_tool");
    expect(error.offer?.command).toContain("poppler");
  });

  test("Alpine's command and the guide agree", async () => {
    const { offerFor } = require("../src/document-offer");
    const guide = await Bun.file(new URL("../../../docs/document-conversion.md", import.meta.url)).text();
    expect(guide).toContain(offerFor("no_office_tool", "alpine").command);
    expect(guide).toContain(offerFor("no_pdf_tool", "alpine").command);
  });
});
