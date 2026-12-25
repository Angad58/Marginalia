import { z } from "zod";

export const InlineMarkSchema = z.enum([
  "bold",
  "italic",
  "underline",
  "strike",
  "code",
  "sup",
  "sub",
  "highlight",
  "kbd",
  "smallcaps",
]);
export type InlineMark = z.infer<typeof InlineMarkSchema>;

export type InlineNode =
  | {
      type: "text";
      text: string;
      marks?: InlineMark[];
    }
  | {
      type: "link";
      href: string;
      targetKind: "external" | "internal";
      targetBlockId?: string;
      children: InlineNode[];
    }
  | {
      type: "footnote-ref";
      footnoteId: string;
      label: string;
    }
  | {
      type: "inline-math";
      tex?: string;
      mathml?: string;
      fallbackText: string;
    }
  | {
      type: "inline-image";
      assetId: string;
      alt: string;
      width?: number;
      height?: number;
    }
  | {
      type: "badge";
      text: string;
      tone: "neutral" | "accent" | "muted";
    };

export const InlineNodeSchema: z.ZodType<InlineNode, z.ZodTypeDef, unknown> =
  z.discriminatedUnion("type", [
    z.object({
      type: z.literal("text"),
      text: z.string(),
      marks: z.array(InlineMarkSchema).optional(),
    }),
    z.object({
      type: z.literal("link"),
      href: z.string(),
      targetKind: z.enum(["external", "internal"]),
      targetBlockId: z.string().optional(),
      children: z.array(z.lazy(() => InlineNodeSchema)),
    }),
    z.object({
      type: z.literal("footnote-ref"),
      footnoteId: z.string().min(1),
      label: z.string(),
    }),
    z.object({
      type: z.literal("inline-math"),
      tex: z.string().optional(),
      mathml: z.string().optional(),
      fallbackText: z.string(),
    }),
    z.object({
      type: z.literal("inline-image"),
      assetId: z.string().min(1),
      alt: z.string().default(""),
      width: z.number().positive().optional(),
      height: z.number().positive().optional(),
    }),
    z.object({
      type: z.literal("badge"),
      text: z.string(),
      tone: z.enum(["neutral", "accent", "muted"]).default("neutral"),
    }),
  ]);

export const HeadingLevelSchema = z.union([
  z.literal(1),
  z.literal(2),
  z.literal(3),
  z.literal(4),
  z.literal(5),
  z.literal(6),
]);
export type HeadingLevel = z.infer<typeof HeadingLevelSchema>;

export type ListItem = {
  id: string;
  checked?: boolean;
  inlines?: InlineNode[];
  children: Block[];
};

export type TabItem = {
  id: string;
  label: string;
  children: Block[];
};

export type Block =
  | {
      id: string;
      type: "heading";
      level: HeadingLevel;
      inlines: InlineNode[];
      anchorSlug?: string;
    }
  | {
      id: string;
      type: "paragraph";
      inlines: InlineNode[];
    }
  | {
      id: string;
      type: "blockquote";
      children: Block[];
      citation?: string;
    }
  | {
      id: string;
      type: "divider";
    }
  | {
      id: string;
      type: "list";
      ordered: boolean;
      start?: number;
      items: ListItem[];
    }
  | {
      id: string;
      type: "callout";
      tone: "note" | "tip" | "warning" | "quote" | "info";
      title?: string;
      children: Block[];
    }
  | {
      id: string;
      type: "columns";
      columns: Block[][];
    }
  | {
      id: string;
      type: "table";
      caption?: string;
      headers: InlineNode[][][];
      rows: InlineNode[][][];
    }
  | {
      id: string;
      type: "code";
      language?: string;
      code: string;
      caption?: string;
    }
  | {
      id: string;
      type: "math";
      tex?: string;
      mathml?: string;
      svgFallback?: string;
      fallbackText: string;
    }
  | {
      id: string;
      type: "image";
      assetId: string;
      alt: string;
      caption?: string;
      naturalWidth?: number;
      naturalHeight?: number;
    }
  | {
      id: string;
      type: "disclosure";
      variant: "details" | "omission" | "accordion" | "solution";
      summary: InlineNode[];
      defaultOpen: boolean;
      children: Block[];
    }
  | {
      id: string;
      type: "tabs";
      defaultTabId: string;
      tabs: TabItem[];
    }
  | {
      id: string;
      type: "svg-figure";
      svgMarkup: string;
      viewBox?: string;
      caption?: string;
      fallbackText: string;
    }
  | {
      id: string;
      type: "raw-fragment";
      html: string;
      css?: string;
      fallbackText: string;
      intrinsicHeight?: number;
    };

export const BlockSchema: z.ZodType<Block, z.ZodTypeDef, unknown> = z.discriminatedUnion("type", [
  z.object({
    id: z.string().min(1),
    type: z.literal("heading"),
    level: HeadingLevelSchema,
    inlines: z.array(InlineNodeSchema),
    anchorSlug: z.string().optional(),
  }),
  z.object({
    id: z.string().min(1),
    type: z.literal("paragraph"),
    inlines: z.array(InlineNodeSchema),
  }),
  z.object({
    id: z.string().min(1),
    type: z.literal("blockquote"),
    children: z.array(z.lazy(() => BlockSchema)),
    citation: z.string().optional(),
  }),
  z.object({
    id: z.string().min(1),
    type: z.literal("divider"),
  }),
  z.object({
    id: z.string().min(1),
    type: z.literal("list"),
    ordered: z.boolean(),
    start: z.number().int().optional(),
    items: z.array(
      z.object({
        id: z.string().min(1),
        checked: z.boolean().optional(),
        inlines: z.array(InlineNodeSchema).optional(),
        children: z.array(z.lazy(() => BlockSchema)).default([]),
      }),
    ),
  }),
  z.object({
    id: z.string().min(1),
    type: z.literal("callout"),
    tone: z.enum(["note", "tip", "warning", "quote", "info"]),
    title: z.string().optional(),
    children: z.array(z.lazy(() => BlockSchema)),
  }),
  z.object({
    id: z.string().min(1),
    type: z.literal("columns"),
    columns: z.array(z.array(z.lazy(() => BlockSchema))),
  }),
  z.object({
    id: z.string().min(1),
    type: z.literal("table"),
    caption: z.string().optional(),
    headers: z.array(z.array(z.array(InlineNodeSchema))),
    rows: z.array(z.array(z.array(InlineNodeSchema))),
  }),
  z.object({
    id: z.string().min(1),
    type: z.literal("code"),
    language: z.string().optional(),
    code: z.string(),
    caption: z.string().optional(),
  }),
  z.object({
    id: z.string().min(1),
    type: z.literal("math"),
    tex: z.string().optional(),
    mathml: z.string().optional(),
    svgFallback: z.string().optional(),
    fallbackText: z.string(),
  }),
  z.object({
    id: z.string().min(1),
    type: z.literal("image"),
    assetId: z.string().min(1),
    alt: z.string(),
    caption: z.string().optional(),
    naturalWidth: z.number().positive().optional(),
    naturalHeight: z.number().positive().optional(),
  }),
  z.object({
    id: z.string().min(1),
    type: z.literal("disclosure"),
    variant: z.enum(["details", "omission", "accordion", "solution"]),
    summary: z.array(InlineNodeSchema),
    defaultOpen: z.boolean().default(false),
    children: z.array(z.lazy(() => BlockSchema)),
  }),
  z.object({
    id: z.string().min(1),
    type: z.literal("tabs"),
    defaultTabId: z.string().min(1),
    tabs: z.array(
      z.object({
        id: z.string().min(1),
        label: z.string(),
        children: z.array(z.lazy(() => BlockSchema)),
      }),
    ),
  }),
  z.object({
    id: z.string().min(1),
    type: z.literal("svg-figure"),
    svgMarkup: z.string(),
    viewBox: z.string().optional(),
    caption: z.string().optional(),
    fallbackText: z.string(),
  }),
  z.object({
    id: z.string().min(1),
    type: z.literal("raw-fragment"),
    html: z.string(),
    css: z.string().optional(),
    fallbackText: z.string(),
    intrinsicHeight: z.number().positive().optional(),
  }),
]);

export const BlockOutlineItemSchema = z.object({
  id: z.string().min(1),
  label: z.string(),
  level: HeadingLevelSchema,
  targetBlockId: z.string().min(1),
});
export type BlockOutlineItem = z.infer<typeof BlockOutlineItemSchema>;

export const BlockAssetSchema = z.object({
  id: z.string().min(1),
  mimeType: z.string(),
  dataUrl: z.string().optional(),
  originalUrl: z.string(),
  width: z.number().positive().optional(),
  height: z.number().positive().optional(),
});
export type BlockAsset = z.infer<typeof BlockAssetSchema>;

export const MarginaliaBlockDocumentSchema = z.object({
  irVersion: z.literal(1),
  title: z.string(),
  sourceUrl: z.string(),
  capturedAt: z.string(),
  byline: z.string().optional(),
  siteName: z.string().optional(),
  readingTimeMin: z.number().nonnegative().optional(),
  outline: z.array(BlockOutlineItemSchema).default([]),
  footnotes: z.record(z.string(), z.array(BlockSchema)).default({}),
  assets: z.record(z.string(), BlockAssetSchema).default({}),
  blocks: z.array(BlockSchema),
});
export type MarginaliaBlockDocument = z.infer<typeof MarginaliaBlockDocumentSchema>;

export function extractInlinesPlainText(inlines: InlineNode[]): string {
  let out = "";
  for (let i = 0; i < inlines.length; i++) {
    const node = inlines[i]!;
    switch (node.type) {
      case "text":
        out += node.text;
        break;
      case "link":
        out += extractInlinesPlainText(node.children);
        break;
      case "footnote-ref":
        break;
      case "inline-math":
        out += node.fallbackText;
        break;
      case "inline-image":
        out += node.alt;
        break;
      case "badge":
        out += node.text;
        break;
      default: {
        const _exhaustive: never = node;
        void _exhaustive;
      }
    }
  }
  return out;
}

export function extractBlockPlainText(block: Block): string {
  switch (block.type) {
    case "heading":
    case "paragraph":
      return extractInlinesPlainText(block.inlines);
    case "blockquote":
      return [...block.children.map(extractBlockPlainText), block.citation]
        .filter((s): s is string => Boolean(s && s.trim().length > 0))
        .join("\n");
    case "divider":
      return "";
    case "list":
      return block.items
        .map((item) =>
          [
            item.inlines ? extractInlinesPlainText(item.inlines) : "",
            ...item.children.map(extractBlockPlainText),
          ]
            .filter((s) => s.trim().length > 0)
            .join("\n"),
        )
        .filter((s) => s.trim().length > 0)
        .join("\n");
    case "callout":
      return [block.title, ...block.children.map(extractBlockPlainText)]
        .filter((s): s is string => Boolean(s && s.trim().length > 0))
        .join("\n");
    case "columns":
      return block.columns
        .map((col) =>
          col
            .map(extractBlockPlainText)
            .filter((s) => s.trim().length > 0)
            .join("\n"),
        )
        .filter((s) => s.trim().length > 0)
        .join("\n");
    case "table": {
      const lines: string[] = [];
      if (block.caption && block.caption.trim().length > 0) {
        lines.push(block.caption);
      }
      for (const row of block.headers) {
        const rowText = row
          .map((cell) => extractInlinesPlainText(cell).trim())
          .filter((s) => s.length > 0)
          .join(" | ");
        if (rowText.length > 0) lines.push(rowText);
      }
      for (const row of block.rows) {
        const rowText = row
          .map((cell) => extractInlinesPlainText(cell).trim())
          .filter((s) => s.length > 0)
          .join(" | ");
        if (rowText.length > 0) lines.push(rowText);
      }
      return lines.join("\n");
    }
    case "code":
      return [block.caption, block.code]
        .filter((s): s is string => Boolean(s && s.trim().length > 0))
        .join("\n");
    case "math":
      return block.fallbackText;
    case "image":
      return [block.alt, block.caption]
        .filter((s): s is string => Boolean(s && s.trim().length > 0))
        .join("\n");
    case "disclosure":
      return [
        extractInlinesPlainText(block.summary),
        ...block.children.map(extractBlockPlainText),
      ]
        .filter((s) => s.trim().length > 0)
        .join("\n");
    case "tabs":
      return block.tabs
        .map((tab) =>
          [tab.label, ...tab.children.map(extractBlockPlainText)]
            .filter((s) => s.trim().length > 0)
            .join("\n"),
        )
        .filter((s) => s.trim().length > 0)
        .join("\n");
    case "svg-figure":
      return [block.caption, block.fallbackText]
        .filter((s): s is string => Boolean(s && s.trim().length > 0))
        .join("\n");
    case "raw-fragment":
      return block.fallbackText;
    default: {
      const _exhaustive: never = block;
      return _exhaustive;
    }
  }
}

export function extractDocumentPlainText(doc: MarginaliaBlockDocument): string {
  const parts: string[] = [];
  for (const block of doc.blocks) {
    const text = extractBlockPlainText(block);
    if (text.trim().length > 0) parts.push(text);
  }
  for (const fnBlocks of Object.values(doc.footnotes)) {
    for (const block of fnBlocks) {
      const text = extractBlockPlainText(block);
      if (text.trim().length > 0) parts.push(text);
    }
  }
  return parts.join("\n");
}

function getChildBlockLists(block: Block): Block[][] {
  switch (block.type) {
    case "blockquote":
    case "callout":
    case "disclosure":
      return [block.children];
    case "list":
      return block.items.map((item) => item.children);
    case "columns":
      return block.columns;
    case "tabs":
      return block.tabs.map((tab) => tab.children);
    case "heading":
    case "paragraph":
    case "divider":
    case "table":
    case "code":
    case "math":
    case "image":
    case "svg-figure":
    case "raw-fragment":
      return [];
    default: {
      const _exhaustive: never = block;
      void _exhaustive;
      return [];
    }
  }
}

export function walkBlocks(
  blocks: Block[],
  visitor: (block: Block, ancestors: Block[]) => void,
  ancestors: Block[] = [],
): void {
  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i]!;
    visitor(block, ancestors);
    const nextAncestors = [...ancestors, block];
    const childLists = getChildBlockLists(block);
    for (let j = 0; j < childLists.length; j++) {
      walkBlocks(childLists[j]!, visitor, nextAncestors);
    }
  }
}

export interface AncestorRevealPath {
  disclosureIds: string[];
  tabSelections: Array<{ tabsBlockId: string; tabId: string }>;
}

export function findAncestorRevealPath(
  blocks: Block[],
  targetBlockId: string,
): AncestorRevealPath {
  const disclosureIds: string[] = [];
  const tabSelections: Array<{ tabsBlockId: string; tabId: string }> = [];

  function search(list: Block[]): boolean {
    for (let i = 0; i < list.length; i++) {
      const block = list[i]!;
      if (block.id === targetBlockId) {
        return true;
      }
      switch (block.type) {
        case "disclosure": {
          if (search(block.children)) {
            disclosureIds.unshift(block.id);
            return true;
          }
          break;
        }
        case "tabs": {
          for (const tab of block.tabs) {
            if (search(tab.children)) {
              tabSelections.unshift({ tabsBlockId: block.id, tabId: tab.id });
              return true;
            }
          }
          break;
        }
        case "blockquote":
        case "callout": {
          if (search(block.children)) return true;
          break;
        }
        case "list": {
          for (const item of block.items) {
            if (search(item.children)) return true;
          }
          break;
        }
        case "columns": {
          for (const col of block.columns) {
            if (search(col)) return true;
          }
          break;
        }
        case "heading":
        case "paragraph":
        case "divider":
        case "table":
        case "code":
        case "math":
        case "image":
        case "svg-figure":
        case "raw-fragment":
          break;
        default: {
          const _exhaustive: never = block;
          void _exhaustive;
        }
      }
    }
    return false;
  }

  search(blocks);
  return { disclosureIds, tabSelections };
}

export function findAncestorDisclosureIds(blocks: Block[], targetBlockId: string): string[] {
  return findAncestorRevealPath(blocks, targetBlockId).disclosureIds;
}
