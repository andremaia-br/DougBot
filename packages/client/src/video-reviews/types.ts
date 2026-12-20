/** Video review (docs/adr/doug-0007-video-review.md): what the server answers. */

export type {
  VideoTemplateView,
  VideoTimelineClip,
  VideoTimelineClipKind,
  VideoTimelineEasing,
  VideoTimelineEffect,
  VideoTimelineEffectCategory,
  VideoTimelineMarker,
  VideoTimelineMarkerKind,
  VideoTimelineProject,
  VideoTimelineRenderEngine,
  VideoTimelineSpeedPoint,
  VideoTimelineTrack,
  VideoTimelineTrackKind,
  VideoTimelineTransition,
} from "./timeline-types";

export type VideoReviewStatus = "in_review" | "changes" | "approved" | "archived";
/** A video, or a design piece: slides as pictures and the page they were drawn from (docs/adr/doug-0010-design-review.md). */
export type ReviewMedium = "video" | "design";

export interface VideoReviewSummary {
  /** A short preview of the caption, version note or brief. */
  excerpt?: string;
  /** A video's post cover when one was chosen. */
  poster?: string | null;
  /** In the personal list only, for the current version. */
  dismissed?: boolean;
  id: string;
  medium: ReviewMedium;
  title: string;
  client: string;
  status: VideoReviewStatus;
  /** Why a review was archived automatically (`files_removed`), or null. */
  archivedReason?: string | null;
  version: number;
  /** The newest version's video file. */
  artifactId: string | null;
  /** A design piece's first slide (a picture file), from its newest version with pictures. */
  cover: string | null;
  /** Which version `cover` belongs to, for requesting its slide 1 preview. */
  coverVersion?: number | null;
  /** How many slides `coverVersion` has; 0 for a video. Absent on an older server. */
  pageCount?: number;
  /** Whose post the piece is: the Gestão client's name and Instagram handle, else the client named; null: none. */
  account?: { name: string; handle: string | null } | null;
  agent: { id: string; name: string; handle: string } | null;
  /** A person of the team who sent it from a task (docs/adr/doug-0012-editor-delivery.md); null: an agent did. */
  sender?: { id: string; name: string } | null;
  /** The task it delivers, when sent from one. */
  taskId?: string | null;
  /** That task's number and title, and this video's number among its videos (a task may ask for several). */
  taskNumber?: number | null;
  taskTitle?: string | null;
  taskPart?: number | null;
  /** A person's review: the newest round of changes asked of them (doug-0012 §10). */
  round?: ReviewRound | null;
  channelId: string;
  threadId: string | null;
  /** Notes on the newest version not yet sent to the agent. */
  openNotes: number;
  updatedAt: string;
  createdAt: string;
}

export interface VideoReviewNote {
  id: string;
  version: number;
  /** Milliseconds into the video; null: about the whole video. */
  atMs: number | null;
  /** Where a stretch ends; null: one point. */
  endMs: number | null;
  /** A design piece's slide, from 1; null: a video, or the whole piece. */
  page: number | null;
  kind: VideoReviewNoteKind | null;
  /** Where on the picture the reviewer pointed (fractions of width and height); null: nowhere in particular. */
  x: number | null;
  y: number | null;
  body: string;
  /** Files of the review's conversation and links the reviewer handed over with the note. */
  attachments: VideoReviewAttachment[];
  /** What the reviewer drew on the slide with it, and its pictures; null or absent: nothing drawn. */
  markup?: ReviewMarkup | null;
  /** The slide's colour where the note points (`#RRGGBB`); null or absent: not read. */
  color?: string | null;
  /** Said aloud and transcribed. */
  voice: boolean;
  author: { id: string; name: string } | null;
  /** The client wrote it at the approval portal: `author` is their name. */
  fromClient?: boolean;
  /** Already went to the agent with a decision: read only. */
  sent: boolean;
  /** Resolved by the agent's proposal adopted as this version (a design piece); absent or null: none. */
  answeredBy?: { version: number } | null;
  createdAt: string;
}

export interface VideoReview extends VideoReviewSummary {
  /** A design piece's client at the approval portal and what an approval does there (doug-0010 §8). */
  portal?: { client: string; afterApprove: "portal" | "direct"; caption?: string } | null;
  /** What happened at the portal after the approval. */
  delivery?: {
    state?: "sending" | "sent" | "scheduled" | "approved" | "failed";
    link?: string | null;
    when?: string | null;
    error?: string;
  } | null;
  /** A person's video: its post's cover and caption, each approved or not (doug-0012). */
  post?: ReviewPost;
  /** The approved original kept as the final, and its backup. */
  final?: EditorFinal | null;
  /** The task it delivers and where its post stands at the portal (`approval`, `adjusting`, `approved`…). */
  task?: { id: string; number: number; title: string; stage: string | null } | null;
  /** Every round of changes asked of the person who sent it: the log. */
  rounds?: ReviewRound[];
  /** What was asked of the editor and whether there was direction; "" when the agent didn't say. */
  brief: string;
  /** The task, the footage, the delivery. */
  links: { label: string; url: string }[];
  /** A design piece's straight guides over its slides, in fractions (0 to 1) of the slide. */
  guides?: ReviewGuide[];
  /** `light`: its light copy for phones is ready (`videoUrl` plays it unless `original`). */
  versions: VideoReviewVersion[];
  /**
   * A design piece's open proposals from its agent, oldest first (docs/adr/doug-0010-design-review.md, addendum
   * 2026-12-20, part 2); absent from an older server.
   */
  proposals?: DesignProposal[];
  notes: VideoReviewNote[];
  decidedBy: { id: string; name: string } | null;
  decidedAt: string | null;
}

export interface VideoReviewVersion {
  version: number;
  artifactId: string;
  note: string;
  light: boolean;
  /** A design version's slides (picture files), in order; [] for a video or a page edited by hand. */
  pages: string[];
  /** 1-based slide numbers whose file was trashed or removed. */
  missingPages?: number[];
  /** A design version has an editable page. */
  source: boolean;
  /** Who made this version in the editor; null: the agent. */
  editedBy: { id: string; name: string } | null;
  /** The version's edit was kept as a timeline (`videoReviews.timeline`). */
  hasTimeline?: boolean;
  /** A person set it aside: out of the list and the comparison until restored (never deleted). */
  archived?: boolean;
  createdAt: string;
}

/** An agent's proposed change to a design piece: not a version until a person adopts it. */
export interface DesignProposal {
  id: string;
  /** The version it was made from. */
  baseVersion: number;
  /** The note it answers; null: about the piece. */
  noteId: string | null;
  kind: "edits" | "page";
  summary: string;
  /** Its slides, as picture files (`videoReviews.proposalPageUrl`). */
  pages: string[];
  /** A newer version came since it was made, or the piece left review: it can only be discarded. */
  stale: boolean;
  createdAt: string;
}

export type VideoReviewDecision = "approve" | "changes";

/** One round of changes asked of the person who sent the work: asked, told, seen, answered. */
export interface ReviewRound {
  id: string;
  version: number;
  askedBy: string;
  fromClient: boolean;
  notes: number;
  askedAt: string;
  notified: { whatsapp?: { at: string; chat: string }; error?: string; none?: boolean } | null;
  seenAt: string | null;
  answeredAt: string | null;
  answeredVersion: number | null;
}

/** Where a person is told of the changes asked of them: a conversation of one of the workspace's numbers. */
export interface ReviewWhatsAppTarget {
  userId: string;
  accountId: string;
  accountLabel: string;
  chatId: string;
  chatName: string;
}

/** The parts of a post besides its video: a cover (a picture of the task) or none, and the caption. */
export interface ReviewPost {
  cover?: string | null;
  noCover?: boolean;
  coverOk?: boolean;
  caption?: string;
  captionOk?: boolean;
}

export type ReviewPostPatch = Partial<ReviewPost>;

/** The final of an editor's post: kept in the workspace's storage, and its backup. */
export interface EditorFinal {
  state: "queued" | "kept" | "backed_up" | "failed";
  version?: number;
  artifactId?: string;
  backup?: { name: string; link: string | null } | null;
  error?: string;
  at: string;
}

export type VideoReviewAttachment =
  | { type: "file"; artifactId: string; name: string; media: "image" | "video" | "audio" | "other" }
  | { type: "link"; url: string; label: string };

/** What a note hands over: a file uploaded to the review's conversation, or a link. */
export type VideoReviewAttachmentInput = { artifactId: string; name?: string } | { url: string; label?: string };

/** What a note is about, as the reviewer tagged it (the engine's `REVIEW_NOTE_KINDS`). */
export const VIDEO_REVIEW_NOTE_KINDS = ["cut", "text", "motion", "sound", "color", "broll", "other"] as const;
/** A design piece's kinds, in the order the note box shows them. */
export const DESIGN_REVIEW_NOTE_KINDS = ["text", "type", "color", "image", "layout", "other"] as const;
export type VideoReviewNoteKind = (typeof VIDEO_REVIEW_NOTE_KINDS)[number] | (typeof DESIGN_REVIEW_NOTE_KINDS)[number];

export interface VideoReviewNoteInput {
  version: number;
  atMs: number | null;
  endMs?: number | null;
  page?: number | null;
  kind?: VideoReviewNoteKind | null;
  x?: number | null;
  y?: number | null;
  attachments?: VideoReviewAttachmentInput[];
  /** Only on a note at a point of a slide: what was drawn, and its two pictures uploaded first. */
  markup?: ReviewMarkupInput | null;
  color?: string | null;
  body: string;
}

/** A marking pen's colour (the engine's `REVIEW_MARK_COLORS`; each drawn with `MARK_HEX`). */
export type ReviewMarkColor = "red" | "yellow" | "green" | "blue";
/** A point of a slide, as fractions (0–1) of its width and height. */
export type ReviewMarkPoint = [number, number];
/** One thing drawn on a slide (docs/adr/doug-0010-design-review.md, addendum 2026-12-20). */
export type ReviewMark =
  | { shape: "dot"; color: ReviewMarkColor; at: ReviewMarkPoint }
  | { shape: "free"; color: ReviewMarkColor; points: ReviewMarkPoint[] }
  | { shape: "arrow" | "rect" | "ellipse"; color: ReviewMarkColor; from: ReviewMarkPoint; to: ReviewMarkPoint };
/** A part of a slide, as fractions of it. */
export interface ReviewMarkArea {
  x: number;
  y: number;
  w: number;
  h: number;
}
/** A note's drawing: the marks, the whole slide drawn on, and the marked area with room around it. */
export interface ReviewMarkup {
  marks: ReviewMark[];
  full: string | null;
  crop: string | null;
  area: ReviewMarkArea | null;
}
export interface ReviewMarkupInput {
  marks: ReviewMark[];
  full?: string | null;
  crop?: string | null;
  area?: ReviewMarkArea | null;
}

export interface VideoReviewVoiceInput {
  file: Blob;
  fileName: string;
  version: number;
  atMs: number | null;
  endMs?: number | null;
  page?: number | null;
  kind?: VideoReviewNoteKind | null;
  x?: number | null;
  y?: number | null;
  attachments?: VideoReviewAttachmentInput[];
  markup?: ReviewMarkupInput | null;
  color?: string | null;
  language?: string;
}

/** A design piece edited by hand, saved as its next version. */
/** A straight guide a reviewer drew over a slide: horizontal, vertical or slanted, in fractions of the slide. */
export interface ReviewGuide {
  slide: number;
  kind: "h" | "v" | "diag";
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface DesignEditInput {
  /** The version the editor opened: a newer one arriving meanwhile refuses the save. */
  baseVersion: number;
  html: string;
  note?: string;
}

/**
 * Work a person made, sent for review from Revisão (docs/adr/doug-0015-team-work-review.md): a video or a design
 * piece's slides, uploaded first to the conversation it goes to (the task's, or a group's; a next version, its review's).
 */
export interface PersonWorkInput {
  medium: "video" | "design";
  files: string[];
  title?: string;
  note?: string;
  reviewId?: string;
  taskId?: string;
  channelId?: string;
}
