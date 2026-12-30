import { z } from "zod";
import { AnchorRefSchema } from "./anchors.js";
import { MarginaliaBlockDocumentSchema } from "./blockIr.js";

export const CoordinateSpaceSchema = z.enum(["page", "world"]);
export type CoordinateSpace = z.infer<typeof CoordinateSpaceSchema>;

export const PageFrameSchema = z.object({
  id: z.string().min(1),
  index: z.number().int().nonnegative(),
  x: z.number(),
  y: z.number(),
  width: z.number().positive(),
  height: z.number().positive(),
  locked: z.boolean().default(true),
  /** Optional multi-source / paginated frame metadata (100% backward compatible) */
  contentKind: z.enum(["primary", "web-slice", "image", "text", "block-ir"]).optional(),
  blockIds: z.array(z.string()).optional(),
  sliceOffsetY: z.number().nonnegative().optional(),
  imageDataUrl: z.string().optional(),
  textTitle: z.string().optional(),
  textBody: z.string().optional(),
  extraSnapshotHtml: z.string().optional(),
  extraFrozenWidth: z.number().positive().optional(),
  label: z.string().optional(),
});
export type PageFrame = z.infer<typeof PageFrameSchema>;

export const InkPointSchema = z.object({
  x: z.number(),
  y: z.number(),
  pressure: z.number().min(0).max(1),
  tiltX: z.number().default(0),
  tiltY: z.number().default(0),
  t: z.number().nonnegative(),
});
export type InkPoint = z.infer<typeof InkPointSchema>;

export const SnappedShapeSchema = z.object({
  kind: z.enum(["line", "arrow"]),
  x1: z.number(),
  y1: z.number(),
  x2: z.number(),
  y2: z.number(),
});
export type SnappedShape = z.infer<typeof SnappedShapeSchema>;

export const InkToolKindSchema = z.enum(["pen", "fine-pen", "pencil", "highlighter"]);
export type InkToolKind = z.infer<typeof InkToolKindSchema>;

export const InkStrokeSchema = z.object({
  id: z.string().min(1),
  space: CoordinateSpaceSchema,
  pageId: z.string().optional(),
  tool: InkToolKindSchema,
  color: z.string().min(1),
  size: z.number().positive(),
  opacity: z.number().min(0).max(1),
  points: z.array(InkPointSchema).min(1),
  snappedShape: SnappedShapeSchema.optional(),
  anchor: AnchorRefSchema.optional(),
  createdAt: z.string(),
});
export type InkStroke = z.infer<typeof InkStrokeSchema>;

export const RectSchema = z.object({
  x: z.number(),
  y: z.number(),
  width: z.number().nonnegative(),
  height: z.number().nonnegative(),
});
export type Rect = z.infer<typeof RectSchema>;

export const TextHighlightSchema = z.object({
  id: z.string().min(1),
  pageId: z.string().min(1),
  rects: z.array(RectSchema).min(1),
  exactText: z.string(),
  contextBefore: z.string().default(""),
  contextAfter: z.string().default(""),
  source: z.enum(["pen-underline", "mouse-highlight", "pen-circle", "pen-mark"]),
  linkedStrokeIds: z.array(z.string()).default([]),
  color: z.string().min(1),
  anchor: AnchorRefSchema.optional(),
  createdAt: z.string(),
});
export type TextHighlight = z.infer<typeof TextHighlightSchema>;

export const MarginCalloutSchema = z.object({
  id: z.string().min(1),
  anchorType: z.enum(["highlight", "point"]),
  anchorId: z.string().optional(),
  pageId: z.string().min(1),
  anchorPoint: z.object({ x: z.number(), y: z.number() }),
  side: z.enum(["left", "right"]),
  cardOffset: z.object({ x: z.number(), y: z.number() }),
  width: z.number().positive(),
  height: z.number().positive(),
  typedText: z.string().default(""),
  inkStrokes: z.array(InkStrokeSchema).default([]),
  color: z.string().default("#FFFDF9"),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type MarginCallout = z.infer<typeof MarginCalloutSchema>;

export const StickyColorSchema = z.enum(["butter", "sage", "blush", "sky", "cream"]);
export type StickyColor = z.infer<typeof StickyColorSchema>;

export const StickyAnchorSchema = z.object({
  id: z.string().min(1),
  pageId: z.string().min(1),
  highlightId: z.string().optional(),
  strokeId: z.string().optional(),
  point: z.object({ x: z.number(), y: z.number() }),
  anchor: AnchorRefSchema.optional(),
});
export type StickyAnchor = z.infer<typeof StickyAnchorSchema>;

export const StickyNoteSchema = z.object({
  id: z.string().min(1),
  space: CoordinateSpaceSchema,
  pageId: z.string().optional(),
  x: z.number(),
  y: z.number(),
  width: z.number().positive(),
  height: z.number().positive(),
  color: StickyColorSchema.default("butter"),
  folded: z.boolean().default(false),
  typedText: z.string().default(""),
  inkStrokes: z.array(InkStrokeSchema).default([]),
  anchors: z.array(StickyAnchorSchema).default([]),
  anchor: AnchorRefSchema.optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type StickyNote = z.infer<typeof StickyNoteSchema>;

export const TextBoxNoteSchema = z.object({
  id: z.string().min(1),
  space: CoordinateSpaceSchema,
  pageId: z.string().optional(),
  x: z.number(),
  y: z.number(),
  width: z.number().positive().default(220),
  text: z.string().default(""),
  color: z.string().default("#1F2328"),
  fontSize: z.number().positive().default(15),
  anchor: AnchorRefSchema.optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type TextBoxNote = z.infer<typeof TextBoxNoteSchema>;

export const StandaloneArrowSchema = z.object({
  id: z.string().min(1),
  start: z.object({ x: z.number(), y: z.number() }),
  end: z.object({ x: z.number(), y: z.number() }),
  control: z.object({ x: z.number(), y: z.number() }).optional(),
  color: z.string().min(1),
  strokeWidth: z.number().positive().default(2.2),
  createdAt: z.string(),
});
export type StandaloneArrow = z.infer<typeof StandaloneArrowSchema>;

export const DocumentMetaSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  source: z.enum(["pdf", "web", "demo"]),
  sourceUrl: z.string().optional(),
  captureMode: z.enum(["exact", "clean-paper", "block-ir"]).optional(),
  pageCount: z.number().int().positive(),
  tags: z.array(z.string()).default([]),
  collectionId: z.string().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type DocumentMeta = z.infer<typeof DocumentMetaSchema>;

export const BookmarkEntrySchema = z.object({
  id: z.string().min(1),
  pageId: z.string().min(1),
  pageIndex: z.number().int().nonnegative(),
  cameraX: z.number(),
  cameraY: z.number(),
  scale: z.number().positive(),
  label: z.string().default(""),
  note: z.string().default(""),
  kind: z.enum(["auto", "manual"]).default("manual"),
  blockId: z.string().optional(),
  anchor: AnchorRefSchema.optional(),
  lineY: z.number().optional(),
  excerpt: z.string().optional(),
  scrollPercent: z.number().min(0).max(100).optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type BookmarkEntry = z.infer<typeof BookmarkEntrySchema>;

export const ViewStateSchema = z.object({
  deviceId: z.string().min(1),
  cameraX: z.number(),
  cameraY: z.number(),
  scale: z.number().positive(),
  boardMode: z.enum(["continuous", "freeform"]).default("continuous"),
  updatedAt: z.string(),
});
export type ViewState = z.infer<typeof ViewStateSchema>;

export const ClipPayloadSchema = z.object({
  title: z.string().min(1),
  sourceUrl: z.string().url(),
  captureMode: z.enum(["exact", "clean-paper"]).default("exact"),
  clutterStripped: z.boolean().default(false),
  autoPaginate: z.boolean().optional(),
  frozenWidth: z.number().positive(),
  html: z.string().min(1),
  assets: z.record(z.string(), z.string()).default({}),
});
export type ClipPayload = z.infer<typeof ClipPayloadSchema>;

export const BlockClipPayloadSchema = z.object({
  title: z.string().min(1),
  sourceUrl: z.string().url(),
  autoPaginate: z.boolean().optional(),
  blockDoc: MarginaliaBlockDocumentSchema,
});
export type BlockClipPayload = z.infer<typeof BlockClipPayloadSchema>;
