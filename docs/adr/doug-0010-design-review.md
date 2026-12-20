# doug-0010: design review, a piece's slides, notes on a point of a slide and edits by hand

Status: accepted. This instance's own. 2026-11-15.

## Context

A designer agent makes pieces for clients: a post, a carousel, a cover, a thumbnail. Each is drawn as an HTML page
and exported as pictures, one per slide. Until now the team reviewed them outside the app: a link to a page the agent
served from its own computer, with its own editor and its own notes, that nothing in the workspace knew about. A
reviewer often knows exactly what to fix ("move this glass down", "this title smaller", "swap this photo") and waits a
whole round for the agent to do it.

## Decision

1. **A design piece is a review like a video** (doug-0007): the same `video_reviews` row, with `medium = "design"`.
   Access, the list (Revisão), the card under the agent's message, notes said or typed with photos and links, and the
   decision that goes back to the agent as the person's message all stay one thing for both.
2. **A version is its slides and the page they were drawn from.** The agent calls `send_design_for_review` with
   `pages`, the slides as picture files in order, and `source_artifact_id`, the HTML file (`video_review_versions.pages`,
   `source_artifact_id`). The page must be self-contained: every photo, logo and font inlined as `data:` URLs. A page
   that loads anything by address is refused with the addresses named (`outsideReferences`), since the editor runs it
   with no network. The next version is the same call with `review_id`.
3. **Notes sit on a slide and a point of it** (`video_review_notes.page`, with the existing `x`, `y`), or on the whole
   piece. The decision message lists them by slide (`[lâmina 2] … [na lâmina: 80% da largura, 25% da altura]`) and
   names the version's HTML file. Design notes have their own kinds (`layout`, `image`, `type`) beside text, color and
   other.
4. **People edit the piece itself.** "Editar" opens the version's page in the editor: the agent's page in a frame
   sandboxed like every agent page (ADR 0019: opaque origin, no network), with a script put in first
   (`packages/client/src/lib/design-bridge.ts`) that shows one slide at a time, finds what can be edited (what the agent
   marked `data-layer`, otherwise the slide's pictures, texts and shapes) and does the editing: select one or several
   (Shift, or "Selecionar vários" on a phone), move with alignment guides, resize and rotate from the handles or with two
   fingers, rewrite a text in place, color, size, opacity, order, hide, swap and reframe a photo, undo and redo. Every
   change is the element's own inline style or content, so the page saved is the piece without a trace of the editor.
   The same script speaks to the web page by `postMessage` and to the phone app through its WebView channel.
5. **An edit is saved as the next version, made by the person** (`POST …/video-reviews/{id}/design`,
   `video_review_versions.edited_by`): the page is stored as their file in the review's conversation, the version has
   no pictures (`pages = []`, the apps show it live), and the notes they had not sent move to it. Only the newest version
   while in review can be edited; one that arrived meanwhile refuses the save (`video_review.stale_version`). The
   decision on an edited version tells the agent who edited it and that its page is the base from then on: on approval
   it renders the slides from that page before delivering.
6. **Pictures first, the page on demand.** Reviewing shows the slides' pictures (light, crisp, what the agent
   rendered); the page, which can weigh several megabytes with its photos inlined, is fetched only to edit or to show a
   version that has no pictures.
8. **What "Aprovar" does is the client's, set on its page in the Portal.** A piece is tied to the approval portal's
   client, and to the card it finishes, by the portal task the agent names (`task`, ADR 9001 §11) or by the client's id
   (`portal_client`). Each client has `after_approve` (`portal_client_settings`, in the client's menu beside its colour
   and logo, `assign_work` to change): `portal`, the default, sends the approved slides to the client's approval;
   `direct`, for a client whose approval is the team's own, sends them, marks the post approved and releases it for
   its card's day and hour. The send is code (`design-delivery.ts`, job `design_review.deliver`, the same upload and
   send as ADR 9001 §4, keyed by review and version so a retried job never sends twice), and what happened is said
   in the review's conversation by the workspace's assistant: sent to the client, scheduled for a day, approved with
   no day yet (the card has none), or why it didn't go. The decision message tells the agent the server delivers it;
   a version made by hand has no pictures, so then the agent renders and sends them with the portal's tools.
9. **Tables stay outside the numbered migrations**, like doug-0007's: the new columns are in `EXTRA_COLUMNS`.

## Consequences

- The same review screen serves the web, the desktop apps (they load the site) and a phone's browser; the phone app
  has its own screens on the same API and the same editor script.
- A designer agent's instructions need the step that inlines a piece's assets before sending it, and the marks
  (`data-layer`, `section.slide`) that make its layers editable by name.
- Rendering the final pictures stays on the agent's computer: the server does not run a browser.

## Addendum 2026-11-15: up to 60 slides

A piece may have up to 60 slides (`DESIGN_PAGES`), not 20. The client's sales decks (32 and 35 slides at 1920 x 1080) go through the same review as a carousel, so the team and the client can comment on any slide and edit the deck in place. The page's 40 MB cap (`DESIGN_SOURCE_BYTES`) still holds a deck of that size.

## Addendum 2026-11-17: `direct` approves and stops there

For a `direct` client the post is still sent and marked approved at the portal, but it is no longer released for its
card's day: nothing schedules a post but a person, by hand, at the Portal (ADR 9001, addendum 2026-11-17). The
conversation is told the post is ready and that the team schedules it.

## Addendum 2026-11-30: archived when files leave the Drive, and light slide previews

1. **Removed files close the review.** When every file of an open (`in_review`) review's latest version is trashed or
   purged (whether by an agent's `trash_artifacts`, a person deleting it in the Drive, a draft sweep or a purge), the
   review leaves "Para ver": `video_reviews.status` becomes `"archived"` with `archived_reason = "files_removed"`
   (column in `EXTRA_COLUMNS`), and an audit row `video_review.archived` is recorded (`packages/engine/src/review-files.ts`).
   Restoring a file from the Drive trash reopens the review (`status = "in_review"`, `archived_reason = null`, audit
   `video_review.restored`). A one-off idempotent boot pass (`archiveReviewsWithRemovedFiles`) closes reviews already
   in that state. Opening a slide whose file was removed returns 404 (`video_review.file_removed`, `"The file of this
   version was removed"`), `getVideoReview` reports `missingPages`, and both apps show a clear removed-file state and a
   loading indicator instead of a black box.
2. **Light slide previews and design thumbnails.** `GET …/versions/:version/pages/:page?w=` snaps `w` to fixed buckets
   (`320`, `720`, `1200`), generates a WebP (or JPEG fallback) preview once via `ffmpeg` (`createFfmpegImagePreview` in
   `packages/adapters/src/image-preview.ts`), caches it beside the artifact version's bytes (`previewKey`, deleted on
   purge) and in the server's process cache (`caches.designPreviews`), and serves it with `Cache-Control: private,
   max-age=86400, immutable`. Requests without `?w=` keep returning the original bytes for zoom and download. The phone
   uses `expo-image` `cachePolicy="memory-disk"` with a stable key and prefetches the next slide and neighboring
   version's slide. In the Revisão list, hero card, chat card and home row, design pieces show their first slide's light
   preview via the review's page route (`coverVersion`, readable by every workspace member per doug-0014) with no play
   button; videos keep their poster and play mark.

## Addendum 2026-12-09: the piece is checked as drawn before the team sees it

A piece often reached the team with a title cut at the slide's edge, a line hidden in its box or text on a background
it can't be read on, and the first review round went to that. The server checks these itself now.

1. **Measured in the server's browser.** `send_design_for_review` with a page has it opened, before anything is stored,
   in a Chrome of its own on the server's browser (doug-0062: `measurePage` in `apps/server/src/server-browser/driver.ts`,
   one page at a time, its Chrome closed after). The page loads nothing from elsewhere, as in the editor's frame: a
   `Content-Security-Policy` of `default-src 'none'` with only `data:` and `blob:` is put first in it (`withoutNetwork`),
   and its own scripts run. `DESIGN_MEASURE_SCRIPT` (`packages/engine/src/design-check.ts`) waits for the page's fonts
   and pictures and measures every text of every slide as drawn: its box in the slide's units, whether the slide's edge
   or a box that hides overflow cuts it, its font and size, its color and the solid color behind it (null over a
   picture, a gradient or a shape). Only the window scrolls while it measures, so nothing the picture cuts is shown.
2. **Fixes and looks.** `designFindings` reads those numbers. A fix keeps the piece from the team and comes back to the
   agent as the tool's error (`video_review.design_check`), each slide and layer named: a text cut at the edge or hidden
   in its box, contrast under 3:1 (WCAG's minimum for large text), slides on the page that don't match the pictures
   sent. A look goes back with the link: text under 24 px on a 1080 px slide (about 9 px on a phone), text in the bands
   a story's or reel's buttons cover (the top 13%, the bottom 18% of a tall slide), texts that overlap, more than two
   font families, more than three accent colors, slides of different sizes. Ghost text (under half opacity, or hidden
   from readers) is never judged, nor is contrast over a picture or with an outline.
3. **What is on purpose says so.** An element marked `data-check="off"` (or inside one) is never checked: a word
   bleeding off the edge, a ghost word. The agent reads this in the tool's description and in the refusal.
4. **The check never stands between an agent and the team when it can't run.** No server browser (`SERVER_BROWSER=off`,
   no Chrome), a failure, an answer that isn't a measure, or more than 60 s: the piece is sent unchecked
   (`checkDesignPage` answers null).

The rules are measured numbers, never taste: a piece can pass and still be wrong for the brand, which stays the
team's review.

## Addendum 2026-12-09, part 2: a piece edited by its layers on the server

A change the team asks on a piece ("título menor", "troca a foto", "tira o selo") made the agent rewrite its whole
page, render every slide on its computer and send it again: slow, costly for a page of megabytes, and a person's fix
by hand in the editor could be lost in the rewrite. The server's browser that checks a piece now edits it too.

1. **`edit_design`, by layer.** The agent names the review and the edits, in order (`packages/engine/src/design-edit.ts`,
   `readDesignEdits`): a layer's change `{layer, slide?, text?, style?, move?, image?, hidden?}`, a layer's removal, or a
   slide's `duplicate`, `remove` or `move`. Style is a closed list read as numbers or a color (`STYLE`: size, color,
   fill, width, height, opacity, weight, spacing, line height, alignment, rotation); `move` shifts by pixels through
   `translate`; `image` puts one of the agent's picture files, inlined, in an `img` or as the box's background. Every
   change is the element's own inline style or content, as the editor writes them (§4).
2. **On the page as written.** The newest version's page (a person's edited one included) is opened with its scripts
   off (`script-src 'none'`), the edits carried in it as a JSON script element nothing runs, applied by
   `designEditScript`, the server's policy taken out and the page read back as HTML. A layer not found or a value that
   isn't right changes nothing, and the refusal lists each slide's layers. Only a review the agent sent, in review or
   with changes asked, is edited; an approved or archived one is a new piece.
3. **Checked and pictured there.** The edited page is opened as it will be seen (scripts on), checked as in the first
   part of this addendum (a fix refuses the edit and nothing is stored), and each slide pictured whole by the browser
   (`PageWork.shot`). The page and the pictures become the agent's files and the next version of the same review,
   through `sendDesignForReview` with the check it already made (`checked`).
4. **Offered where it works.** The tool is offered only where the server's browser can work on pages
   (`ServerBrowser.pageWork`), beside `send_design_for_review`, which stays for a new layout or a new piece.

## Addendum 2026-12-20: a PDF or an office file as slides

`send_design_for_review` takes, among its `pages`, a PDF or an office file (docx, doc, odt, rtf, pptx, ppt, odp, xlsx,
xls, ods, csv). The server turns each page into a PNG, stores it as a file of its own in the conversation and puts it
in the document's place, so the review, its notes, its versions and its decision see pictures only, as before. No
table, route, migration or web code changes; the ceiling stays `DESIGN_PAGES` (60), counting the other slides.

The conversion is done by programs the machine already has (`packages/adapters/src/document-pages.ts`), looked for each
time a document arrives (installing one needs no restart): `pdftoppm` (poppler), Ghostscript, then macOS's own PDFKit
for PDFs; LibreOffice, which makes a PDF first, for office files. None is a dependency of the package. A machine without
one refuses the document with what to install. `DOCUMENT_PAGES`, `DOCUMENT_OFFICE`, `DOCUMENT_PDF_ENGINE`, the `*_PATH`
settings, `DOCUMENT_TIMEOUT_SECONDS` and `DOCUMENT_MEMORY_MB` configure it; `bun run doctor:documents` lists what is there.

A document is an untrusted file: one conversion at a time, in a folder of its own that is always removed, by a program
that gets none of the server's environment, with a time limit, macros off in LibreOffice's profile and a ceiling on
pages (the converter draws at most one more than the ceiling). Not done: a pure-JavaScript fallback (pdf.js with a
canvas binding) for a machine with none of the tools, which would add tens of MB of dependencies to every install.

## Addendum 2026-12-20: the reviewer's straight guides, and "redo this layer"

- **Guides are kept on the review** (`video_reviews.guides_json`, a `jsonb` list, `[]` by default, created by
  `EXTRA_COLUMNS`), not on a version: they are about the piece and hold over every version. Each is
  `{ slide, kind: "h" | "v" | "diag", x1, y1, x2, y2 }` in fractions of the slide (0 to 1), so it holds at any size of
  screen. At most 50 per review. `PUT …/video-reviews/{id}/guides` replaces the list (no new version; 409
  `video_review.not_open` once decided, 404 for a video); reading the review returns `guides`.
- **The editor draws them** (`design-bridge.ts`): pick horizontal, vertical or slanted, drag on the slide; the point
  sticks to the edges and the middle of the layers and of the slide; a click on a drawn guide takes it away; show or
  hide them. They are overlay (`data-ed-ui`), so the page handed back never has a trace of them.
- **"Redo this layer" needs nothing new**: it is a note on the slide (kind `layout`) that names the layer, so the
  decision message hands it to the agent, which edits by layer (§Addendum 2026-12-09, part 2).
## Addendum 2026-12-20: what a reviewer draws goes with the note, and the colour where it points

The slide's look-closer tools (thirds, magnifier, a point's colour, a pen) kept nothing: what a reviewer drew to show
what they meant stayed on their screen, and the agent read a note as words and a point in percent only.

1. **Marking tools.** "Marcar" on the slide's bar draws a dot, a free stroke, an arrow, a rectangle or a circle, in
   four colours (red, yellow, green, blue), with undo and clear (`apps/web/src/components/design-review/InspectLayer.tsx`;
   shapes, colours and geometry in `packages/client/src/video-reviews/markup.ts`). What is drawn on a slide waits on the
   page, per version and slide, until the next note on that slide takes it; "Comentar" opens that note at the last
   mark (the arrow's tip, a shape's middle, a stroke's end). A note picked in the list shows its drawing again.
2. **Kept on the note.** `video_review_notes.markup` (jsonb, made by `EXTRA_COLUMNS`) holds the marks, as fractions of
   the slide, and two pictures the page makes of them before saving: the whole slide with the drawing painted on it and
   the marked area (with the note's point) cut out with room around it, 8% of the slide's larger side on every side and
   never less than a quarter of it (`cropArea`). They are uploaded to the review's conversation like a note's
   attachments, so they are checked the same way (`cleanMarkup` in `packages/engine/src/review-markup.ts`) and the agent
   brings them with `import_file`. Shapes and colours are a closed list, a stroke at most 400 points and a note at most
   40 marks. A picture the page can't make (a version made by hand has no slide pictures; a slide the browser won't
   read) leaves the marks alone: the agent still reads them in words.
3. **The colour where it points.** `video_review_notes.color` is the slide's colour at the note's point, read by the
   page from the slide's picture when it is shown (`#RRGGBB`; null when it can't be read).
4. **What the agent reads.** Under each note of a decision, and in `read_review`: the colour, every mark in words with
   its points in percent, and the two pictures' ids with what each is (`markupLines`). People read the colour and how
   many marks (`markupShown`), never ids.

The drawing is the reviewer's way of pointing, not a proposed edit: nothing here changes the piece or its layers.

## Addendum 2026-12-20, part 2: the agent's proposals, and versions set aside

Every round of changes left a version behind, rejected ones too, and the queue grew with them. The owner asked for
neither.

1. **A proposal is not a version.** `propose_design_edit` (beside `send_design_for_review`, the same offer and run
   policy as `edit_design`) makes a change for the team to look at: by layer, applied on the server to the newest
   version's page as `edit_design` does (text, color, size, position, a layer swapped or adjusted), or a whole new page
   the agent drew with its slides. It is kept apart (`design_proposals`, created by `EXTRA_COLUMNS`): its page and
   slides, the version it was made from (`base_version`), the note it answers (`note_id`, optional) and a summary. No
   version is made and nothing enters the queue. Only for a piece whose newest version has a page: a piece of pictures
   alone and a video take none. At most five wait on one piece (`DESIGN_PROPOSALS_OPEN`).
2. **Adopt or discard, beside the piece.** Reading the review returns its open `proposals`; the apps lay one over the
   newest version under the comparison's curtain. `POST …/design-proposals/{id}/adopt` makes it the next version by
   the same insert a new version takes (its summary as what changed, the piece in review again, unsent notes moved
   along, the note it answered marked sent); `POST …/discard` marks it discarded (it leaves every list) and moves its
   files to the Drive's trash. A proposal made on an older version is `stale`: adopting it is refused
   (`design_proposal.stale`), discarding is not. Slides at `GET …/design-proposals/{id}/pages/{page}`. Same access as
   the review's other actions (every member, doug-0014).
3. **A version is set aside, never deleted.** `PUT …/versions/{version}/archived` sets or clears
   `video_review_versions.archived_at`/`archived_by`. A version set aside leaves the list of versions, the comparison
   and the piece's cover; its files and notes stay, and Restaurar brings it back. The newest version (the one in
   review, or the approved one) is refused (`video_review.current_version`).
4. **The agent is told** (replaced by part 3 below) in the review's conversation, as the person, the way a decision reaches it
   (`tellReviewAgent`: the message, then a notice when no run of it works there): adopted (its version and page),
   discarded (the version that stands), a version set aside or restored. The messages carry `meta.designProposal` or
   `meta.designVersion`.

## Addendum 2026-12-20, part 3: what was learned trying part 2

1. **The agent is told as an event, never as the person.** Part 2 said each outcome in the review's conversation as
   the person who acted, with an @mention: people read "@designer Ana descartou…" as if Ana wrote it, with the review's
   id in sight, and each line drew one more card of the piece. Now `tellReviewAgent` (`design-proposals.ts`) hands it
   as a notice of a kind of its own, `review_event`, only for the agent (`AGENT_ONLY_NOTICES`, as `review_decision` and
   `proposal_result`, whose card already says it): people saw it happen on the review's screen, so the conversation
   gets nothing, nor previews, unread counts or notifications. The notice joins the agent's run working there or
   starts one, on behalf of the person who acted (`refs.personId`, as a decision); its text carries the ids, and the
   agent is told to keep it for its next step and pass unless it changes something it is doing. The notice keeps
   `meta.designProposal` or `meta.designVersion`.
2. **The note a proposal answers is resolved, on the new version.** Adopting it moves that note to the version it
   became, sent (never again to the agent with a decision), and reading the review returns `answeredBy: { version }` on
   it, from the adopted proposal's `note_id`: the apps say "Resolvida pela proposta adotada como Vn". The other open
   notes move along as before. `read_review` now gives each note's `note_id` (the agent had no way to name the note it
   answered) and says when a proposal of its own resolved one.
3. **A proposal is compared with the version it was made from**, its `base_version`, not the nearest version with
   pictures: a version saved by hand in the editor has a page and no pictures, so that slide is drawn from its page in
   the editor's isolated frame, scaled to the board (`proposal-base.tsx` in the web app).
4. **On a phone.** "Ver ao lado da peça" brings the stage into view (smooth unless the system asks for reduced motion)
   and focuses the curtain. What a proposal or a version set aside came to is said in a line of the panel's head
   (`useSaid`), not in a toast that lands over the versions' selector.
5. **Style the edits don't take is refused in words.** The tool's `edits` schema no longer closes its objects, so a key
   they don't take (`text_shadow` in `style`) reaches the tool, which refuses it naming what `style` and an edit take
   and pointing to a whole page for the rest (`editsRefusal`), as its other refusals do; types and bounds are still the
   tool gateway's.

## Addendum 2026-12-20, editor: a version saved by hand is pictured too, and compared like any other

- **Pictured where the server can.** Saving in the editor (§5) opens the saved page in the server's browser, with its
  own scripts, and pictures each slide whole (`pictureDesignPage`: the same `PageWork` and slide marks as `edit_design`).
  The pictures become the person's files beside the page and the version's `pages`, so the magnifier, a point's color,
  the curtain, drawing and the delivery read it like any other; the decision tells the agent the slides are already
  pictures. Where the server has no browser for pages, or it fails, the version is its page alone, as before, and the
  magnifier and a point's color say they need a picture.
- **The version before is the one before.** Comparing a slide takes the nearest older version that shows it: its
  picture, or, for a version that is only its page, the page itself, run as in the editor on that slide and scaled whole
  into the board at the slide's own size. A version made by hand is no longer skipped.
- **Editar is offered only for a version with a page to edit**; a version that is only pictures (a PDF or Office file
  turned into slides) shows no Editar at all.
