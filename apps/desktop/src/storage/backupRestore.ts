import type {
  BookmarkEntry,
  DocumentMeta,
  InkStroke,
  MarginCallout,
  MarginaliaBlockDocument,
  PageFrame,
  StickyNote,
  TextBoxNote,
  TextHighlight,
  ViewState,
} from "@marginalia/shared";
import type { StoredThemePrefs } from "../state/studioState";
import {
  base64ToUint8Array,
  clearAllDocumentBundles,
  listAllFullDocumentBundles,
  saveDocumentBundle,
  setLastOpenedDocId,
  type StoredDocumentBundle,
} from "./libraryBridge";

export const BACKUP_FORMAT_ID = "marginalia-full-backup" as const;
export const BACKUP_SCHEMA_VERSION = 1 as const;

export interface BackupPreferences {
  themePrefs?: StoredThemePrefs;
  inkColors?: { penColor: string; highlighterColor: string };
  customColors?: { pen: string[]; highlighter: string[] };
  lastOpenedDocId?: string | null;
  deviceId?: string | null;
}

export interface SerializedDocumentBundle {
  meta: DocumentMeta;
  frames: PageFrame[];
  strokes: InkStroke[];
  highlights: TextHighlight[];
  callouts: MarginCallout[];
  stickies: StickyNote[];
  textBoxes?: TextBoxNote[];
  bookmarks?: BookmarkEntry[];
  viewState?: ViewState;
  pdfBase64?: string;
  snapshotHtml?: string;
  blockDoc?: MarginaliaBlockDocument;
}

export interface MarginaliaBackupFile {
  format: typeof BACKUP_FORMAT_ID;
  version: typeof BACKUP_SCHEMA_VERSION;
  exportedAt: string;
  stats: {
    documentCount: number;
    pdfCount: number;
    webCount: number;
    highlightCount: number;
    stickyCount: number;
    strokeCount: number;
  };
  preferences: BackupPreferences;
  documents: SerializedDocumentBundle[];
}

export type RestoreMode = "merge" | "replace";

export interface RestoreResult {
  restoredDocuments: number;
  restoredHighlights: number;
  restoredStickies: number;
  restoredStrokes: number;
  preferences: BackupPreferences;
}

/**
 * Chunked stack-safe Uint8Array -> Base64 encoder that handles multi-megabyte PDFs
 * without hitting maximum call stack size limits.
 */
export function uint8ArrayToBase64(bytes: Uint8Array): string {
  const CHUNK = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += CHUNK) {
    const slice = bytes.subarray(i, Math.min(i + CHUNK, bytes.length));
    binary += String.fromCharCode.apply(null, Array.from(slice));
  }
  return btoa(binary);
}

export function serializeBundleForBackup(bundle: StoredDocumentBundle): SerializedDocumentBundle {
  return {
    meta: { ...bundle.meta, tags: [...(bundle.meta.tags ?? [])] },
    frames: bundle.frames ?? [],
    strokes: bundle.strokes ?? [],
    highlights: bundle.highlights ?? [],
    callouts: bundle.callouts ?? [],
    stickies: bundle.stickies ?? [],
    textBoxes: bundle.textBoxes ?? [],
    bookmarks: bundle.bookmarks ?? [],
    viewState: bundle.viewState,
    pdfBase64:
      bundle.pdfBytes && bundle.pdfBytes.byteLength > 0
        ? uint8ArrayToBase64(bundle.pdfBytes)
        : undefined,
    snapshotHtml: bundle.snapshotHtml,
    blockDoc: bundle.blockDoc,
  };
}

export function deserializeBundleFromBackup(
  serialized: SerializedDocumentBundle,
): StoredDocumentBundle {
  return {
    meta: {
      ...serialized.meta,
      tags: Array.isArray(serialized.meta.tags) ? serialized.meta.tags : [],
    },
    frames: Array.isArray(serialized.frames) ? serialized.frames : [],
    strokes: Array.isArray(serialized.strokes) ? serialized.strokes : [],
    highlights: Array.isArray(serialized.highlights) ? serialized.highlights : [],
    callouts: Array.isArray(serialized.callouts) ? serialized.callouts : [],
    stickies: Array.isArray(serialized.stickies) ? serialized.stickies : [],
    textBoxes: Array.isArray(serialized.textBoxes) ? serialized.textBoxes : [],
    bookmarks: Array.isArray(serialized.bookmarks) ? serialized.bookmarks : [],
    viewState: serialized.viewState,
    pdfBytes:
      typeof serialized.pdfBase64 === "string" && serialized.pdfBase64.length > 0
        ? base64ToUint8Array(serialized.pdfBase64)
        : undefined,
    snapshotHtml: typeof serialized.snapshotHtml === "string" ? serialized.snapshotHtml : undefined,
    blockDoc:
      serialized.blockDoc &&
      typeof serialized.blockDoc === "object" &&
      !Array.isArray(serialized.blockDoc)
        ? serialized.blockDoc
        : undefined,
  };
}

export function buildFullBackupObject(
  bundles: StoredDocumentBundle[],
  preferences: BackupPreferences,
): MarginaliaBackupFile {
  const documents = bundles.map(serializeBundleForBackup);
  let pdfCount = 0;
  let webCount = 0;
  let highlightCount = 0;
  let stickyCount = 0;
  let strokeCount = 0;

  for (const doc of documents) {
    if (doc.meta.source === "pdf") pdfCount += 1;
    if (doc.meta.source === "web") webCount += 1;
    highlightCount += doc.highlights.length;
    stickyCount += doc.stickies.length;
    strokeCount += doc.strokes.length;
  }

  return {
    format: BACKUP_FORMAT_ID,
    version: BACKUP_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    stats: {
      documentCount: documents.length,
      pdfCount,
      webCount,
      highlightCount,
      stickyCount,
      strokeCount,
    },
    preferences,
    documents,
  };
}

export function parseAndValidateBackup(rawJson: string): MarginaliaBackupFile {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    throw new Error("Backup file is not valid JSON.");
  }

  if (!parsed || typeof parsed !== "object") {
    throw new Error("Backup file has an invalid structure.");
  }

  const obj = parsed as Partial<MarginaliaBackupFile>;
  if (obj.format !== BACKUP_FORMAT_ID) {
    throw new Error("This file is not a Marginalia backup (.marginalia.json).");
  }
  if (obj.version !== BACKUP_SCHEMA_VERSION) {
    throw new Error(`Unsupported backup version: ${String(obj.version)}.`);
  }
  if (!Array.isArray(obj.documents)) {
    throw new Error("Backup file is missing its documents array.");
  }

  for (let i = 0; i < obj.documents.length; i++) {
    const doc = obj.documents[i];
    if (!doc || typeof doc !== "object" || !doc.meta || typeof doc.meta.id !== "string") {
      throw new Error(`Backup document at index ${i} is missing valid metadata.`);
    }
  }

  return obj as MarginaliaBackupFile;
}

export function readLocalPreferences(): BackupPreferences {
  const safeParse = <T,>(key: string): T | undefined => {
    try {
      const raw = localStorage.getItem(key);
      return raw ? (JSON.parse(raw) as T) : undefined;
    } catch {
      return undefined;
    }
  };

  let lastOpenedDocId: string | null = null;
  let deviceId: string | null = null;
  try {
    lastOpenedDocId = localStorage.getItem("marginalia.lastDocId.v1");
    deviceId = localStorage.getItem("marginalia.deviceId.v1");
  } catch {
    // Ignore
  }

  return {
    themePrefs: safeParse<StoredThemePrefs>("marginalia.prefs.v4"),
    inkColors: safeParse<{ penColor: string; highlighterColor: string }>("marginalia.inkColors.v1"),
    customColors: safeParse<{ pen: string[]; highlighter: string[] }>("marginalia.customColors.v1"),
    lastOpenedDocId,
    deviceId,
  };
}

export function writeLocalPreferences(prefs: BackupPreferences): void {
  try {
    if (prefs.themePrefs) {
      localStorage.setItem("marginalia.prefs.v4", JSON.stringify(prefs.themePrefs));
    }
    if (prefs.inkColors) {
      localStorage.setItem("marginalia.inkColors.v1", JSON.stringify(prefs.inkColors));
    }
    if (prefs.customColors) {
      localStorage.setItem("marginalia.customColors.v1", JSON.stringify(prefs.customColors));
    }
    if (prefs.lastOpenedDocId) {
      setLastOpenedDocId(prefs.lastOpenedDocId);
    }
    if (prefs.deviceId) {
      localStorage.setItem("marginalia.deviceId.v1", prefs.deviceId);
    }
  } catch {
    // Ignore storage errors
  }
}

/**
 * Captures 100% of local library documents (including full binary PDFs, full HTML snapshots,
 * all strokes, underlines, highlights, sticky notes + handwritten sticky ink + anchors,
 * page layouts, camera view states) AND 100% of theme, ink, and custom color preferences.
 */
export async function exportFullLibraryBackup(): Promise<{
  backup: MarginaliaBackupFile;
  json: string;
  filename: string;
}> {
  const allFullBundles = await listAllFullDocumentBundles();
  const prefs = readLocalPreferences();
  const backup = buildFullBackupObject(allFullBundles, prefs);
  const json = JSON.stringify(backup);
  const dateStamp = new Date().toISOString().slice(0, 10);
  const filename = `marginalia-backup-${dateStamp}.marginalia.json`;
  return { backup, json, filename };
}

/**
 * Restores 100% of documents, binary PDFs, web snapshots, annotations, and preferences
 * from a validated Marginalia backup file.
 */
export async function restoreFullLibraryBackup(
  backup: MarginaliaBackupFile,
  mode: RestoreMode,
): Promise<RestoreResult> {
  if (mode === "replace") {
    await clearAllDocumentBundles();
  }

  let restoredHighlights = 0;
  let restoredStickies = 0;
  let restoredStrokes = 0;

  for (const serialized of backup.documents) {
    const bundle = deserializeBundleFromBackup(serialized);
    await saveDocumentBundle(bundle);
    restoredHighlights += bundle.highlights.length;
    restoredStickies += (bundle.stickies ?? []).length;
    restoredStrokes += bundle.strokes.length;
  }

  const prefs = backup.preferences ?? {};
  writeLocalPreferences(prefs);

  return {
    restoredDocuments: backup.documents.length,
    restoredHighlights,
    restoredStickies,
    restoredStrokes,
    preferences: prefs,
  };
}
