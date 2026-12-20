# Documents as design slides: what to install

A PDF sent as a slide of a design piece becomes one picture per page (up to 60). With LibreOffice, Word, PowerPoint and
Excel files do too (docx, doc, odt, rtf, pptx, ppt, odp, xlsx, xls, ods, csv). The server only ever stores pictures.

DougBot looks for the converters each time a document arrives, so installing one needs no restart.
Check what this machine has: `bun run doctor:documents`.

| Need | Tool | Where it is looked for |
|---|---|---|
| PDF | `pdftoppm` (poppler), else Ghostscript `gs`, else macOS's own renderer | PATH, then usual folders; `PDFTOPPM_PATH`, `GHOSTSCRIPT_PATH` |
| Word, PowerPoint, Excel, OpenDocument, rtf, csv | LibreOffice `soffice` | PATH, Linux folders, Homebrew, `/Applications/LibreOffice.app`; `SOFFICE_PATH` |

## Docker (VPS or any host)

The standard image has poppler: PDFs work. Office files are an option, off by default so the image does not grow:

    docker build --build-arg WITH_OFFICE=1 -t dougbot:office .

It installs Writer, Calc and Impress headless, with `--no-install-recommends` (no Java, help, language packs or
gallery), plus Liberation, Carlito and Caladea fonts (same metrics as Arial, Calibri and Cambria, so page breaks hold).
Debian 13 gets the `-nogui` packages; Debian 12 gets the plain ones. To see what it costs on your host, run
`scripts/measure-office-image.sh`.

## Linux without Docker

    # Debian / Ubuntu
    sudo apt install poppler-utils
    sudo apt install --no-install-recommends libreoffice-writer libreoffice-calc libreoffice-impress \
        fonts-liberation fonts-crosextra-carlito fonts-crosextra-caladea
    # Alpine
    apk add poppler-utils
    apk add libreoffice font-liberation font-carlito
    # Fedora
    sudo dnf install poppler-utils libreoffice-writer libreoffice-calc libreoffice-impress

## macOS

    brew install poppler            # PDF; without it macOS's own renderer is used
    brew install --cask libreoffice # Word, PowerPoint, Excel

## When a file cannot be converted

A refusal is an offer, not a dead end. Its text says what is missing, the exact command for the system the server runs on
(Docker, Debian/Ubuntu, Alpine, Fedora, macOS, Windows), what to do right now instead (export as PDF, set a print area,
send fewer pages) and that the same file can be sent again after installing, with no restart. It ends with a tag an agent
can read, `[offer reason=no_office_tool need=office system=debian]`, and the error's params carry the same as fields
(`reason`, `need`, `system`, `command`, `alternative`, `docs`, `retry`). Reasons: `unsupported_format`, `documents_off`,
`office_off`, `no_pdf_tool`, `no_office_tool`, `too_many_pages`, `too_large`, `corrupt`, `timeout`.

Nothing installs by itself. An agent that has a computer may run the command only after the person says yes; in Docker the
way is a rebuild (`--build-arg WITH_OFFICE=1`), never an install at run time.

## Limits and safety

- One conversion at a time, a fresh LibreOffice profile for each, macros off, `--headless --norestore`.
- Time limit `DOCUMENT_TIMEOUT_SECONDS` (120), optional memory limit `DOCUMENT_MEMORY_MB`, at most 60 pages.
- `DOCUMENT_OFFICE=off` refuses office files; `DOCUMENT_PAGES=off` refuses all documents.
- No always-on LibreOffice in this version (cold start is a few seconds). A future keep-alive mode can plug into the
  same converter.

## What is lost

PDF: links and selectable text. Word: page breaks move if a font is replaced. PowerPoint: animations, transitions,
media and speaker notes. Excel: formulas become values, hidden sheets vanish, wide sheets split by the print area.
