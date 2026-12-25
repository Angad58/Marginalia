import type {
  BlockClipPayload,
  BookmarkEntry,
  ClipPayload,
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

export interface StoredDocumentBundle {
  meta: DocumentMeta;
  frames: PageFrame[];
  strokes: InkStroke[];
  highlights: TextHighlight[];
  callouts?: MarginCallout[];
  stickies?: StickyNote[];
  textBoxes?: TextBoxNote[];
  bookmarks?: BookmarkEntry[];
  viewState?: ViewState;
  pdfBytes?: Uint8Array;
  snapshotHtml?: string;
  blockDoc?: MarginaliaBlockDocument;
}

export interface IncomingPdfClip {
  title: string;
  sourceUrl: string;
  pdfBase64: string;
}

export interface ClipStatusEvent {
  phase: "extracting" | "sending" | "complete" | "error";
  title: string;
  at?: number;
}

const DEVICE_ID_KEY = "marginalia.deviceId.v1";
const LIBRARY_DIR_KEY = "marginalia.libraryDir.v1";
const LAST_DOC_KEY = "marginalia.lastDocId.v1";
const IDB_NAME = "marginalia-library-v1";
const IDB_STORE = "bundles";

function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export function getDeviceId(): string {
  try {
    const existing = localStorage.getItem(DEVICE_ID_KEY);
    if (existing) return existing;
    const id = `dev-${Math.random().toString(36).slice(2, 10)}`;
    localStorage.setItem(DEVICE_ID_KEY, id);
    return id;
  } catch {
    return "dev-local";
  }
}

export function getLastOpenedDocId(): string | null {
  try {
    return localStorage.getItem(LAST_DOC_KEY);
  } catch {
    return null;
  }
}

export function setLastOpenedDocId(docId: string): void {
  try {
    localStorage.setItem(LAST_DOC_KEY, docId);
  } catch {
    // Ignore storage errors
  }
}

async function resolveLibraryDir(): Promise<string> {
  const cached = localStorage.getItem(LIBRARY_DIR_KEY);
  if (cached) return cached;
  if (isTauriRuntime()) {
    const { invoke } = await import("@tauri-apps/api/core");
    const info = await invoke<{ defaultLibraryDir: string }>("get_app_info");
    localStorage.setItem(LIBRARY_DIR_KEY, info.defaultLibraryDir);
    return info.defaultLibraryDir;
  }
  return "Marginalia Library";
}

function openIdb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE, { keyPath: "meta.id" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveDocumentBundle(bundle: StoredDocumentBundle): Promise<void> {
  const deviceId = getDeviceId();

  if (isTauriRuntime()) {
    const { invoke } = await import("@tauri-apps/api/core");
    const libraryDir = await resolveLibraryDir();
    await invoke("save_document_bundle", {
      libraryDir,
      docId: bundle.meta.id,
      metaJson: JSON.stringify(bundle.meta, null, 2),
      framesJson: JSON.stringify(bundle.frames, null, 2),
      strokesJson: JSON.stringify(bundle.strokes, null, 2),
      highlightsJson: JSON.stringify(bundle.highlights, null, 2),
      calloutsJson: JSON.stringify(bundle.callouts ?? [], null, 2),
      stickiesJson: JSON.stringify(bundle.stickies ?? [], null, 2),
      textBoxesJson: JSON.stringify(bundle.textBoxes ?? [], null, 2),
      bookmarksJson: JSON.stringify(bundle.bookmarks ?? [], null, 2),
      viewStateJson: bundle.viewState ? JSON.stringify(bundle.viewState, null, 2) : null,
      deviceId,
      pdfBytes: bundle.pdfBytes ? Array.from(bundle.pdfBytes) : null,
      snapshotHtml: bundle.snapshotHtml ?? null,
      blockDocJson: bundle.blockDoc ? JSON.stringify(bundle.blockDoc) : null,
    });
    return;
  }

  const db = await openIdb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, "readwrite");
    tx.objectStore(IDB_STORE).put(bundle);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function loadDocumentBundle(docId: string): Promise<StoredDocumentBundle | null> {
  const deviceId = getDeviceId();

  if (isTauriRuntime()) {
    const { invoke } = await import("@tauri-apps/api/core");
    const libraryDir = await resolveLibraryDir();
    try {
      const raw = await invoke<{
        metaJson: string;
        framesJson?: string | null;
        strokesJson?: string | null;
        highlightsJson?: string | null;
        calloutsJson?: string | null;
        stickiesJson?: string | null;
        textBoxesJson?: string | null;
        bookmarksJson?: string | null;
        viewStateJson?: string | null;
        pdfBytes?: number[] | null;
        snapshotHtml?: string | null;
        blockDocJson?: string | null;
      }>("load_document_bundle", { libraryDir, docId, deviceId });

      return {
        meta: JSON.parse(raw.metaJson) as DocumentMeta,
        frames: raw.framesJson ? (JSON.parse(raw.framesJson) as PageFrame[]) : [],
        strokes: raw.strokesJson ? (JSON.parse(raw.strokesJson) as InkStroke[]) : [],
        highlights: raw.highlightsJson ? (JSON.parse(raw.highlightsJson) as TextHighlight[]) : [],
        callouts: raw.calloutsJson ? (JSON.parse(raw.calloutsJson) as MarginCallout[]) : [],
        stickies: raw.stickiesJson ? (JSON.parse(raw.stickiesJson) as StickyNote[]) : [],
        textBoxes: raw.textBoxesJson ? (JSON.parse(raw.textBoxesJson) as TextBoxNote[]) : [],
        bookmarks: raw.bookmarksJson ? (JSON.parse(raw.bookmarksJson) as BookmarkEntry[]) : [],
        viewState: raw.viewStateJson ? (JSON.parse(raw.viewStateJson) as ViewState) : undefined,
        pdfBytes: raw.pdfBytes ? new Uint8Array(raw.pdfBytes) : undefined,
        snapshotHtml: raw.snapshotHtml ?? undefined,
        blockDoc: raw.blockDocJson
          ? (JSON.parse(raw.blockDocJson) as MarginaliaBlockDocument)
          : undefined,
      };
    } catch {
      return null;
    }
  }

  try {
    const db = await openIdb();
    return await new Promise<StoredDocumentBundle | null>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, "readonly");
      const req = tx.objectStore(IDB_STORE).get(docId);
      req.onsuccess = () => resolve((req.result as StoredDocumentBundle | undefined) ?? null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function listAllDocumentBundles(): Promise<StoredDocumentBundle[]> {
  if (isTauriRuntime()) {
    const { invoke } = await import("@tauri-apps/api/core");
    const libraryDir = await resolveLibraryDir();
    try {
      const metaJsons = await invoke<string[]>("list_library_documents", { libraryDir });
      const bundles: StoredDocumentBundle[] = [];
      for (const metaJson of metaJsons) {
        const meta = JSON.parse(metaJson) as DocumentMeta;
        const loaded = await loadDocumentBundle(meta.id);
        if (loaded) {
          // Strip heavy pdfBytes for lightweight library shelf listing
          bundles.push({ ...loaded, pdfBytes: undefined });
        }
      }
      return bundles.sort((a, b) => b.meta.updatedAt.localeCompare(a.meta.updatedAt));
    } catch {
      return [];
    }
  }

  try {
    const db = await openIdb();
    const all = await new Promise<StoredDocumentBundle[]>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, "readonly");
      const req = tx.objectStore(IDB_STORE).getAll();
      req.onsuccess = () => resolve((req.result as StoredDocumentBundle[] | undefined) ?? []);
      req.onerror = () => reject(req.error);
    });
    return all
      .map((b) => ({ ...b, pdfBytes: undefined }))
      .sort((a, b) => b.meta.updatedAt.localeCompare(a.meta.updatedAt));
  } catch {
    return [];
  }
}

export async function listAllFullDocumentBundles(): Promise<StoredDocumentBundle[]> {
  if (isTauriRuntime()) {
    const { invoke } = await import("@tauri-apps/api/core");
    const libraryDir = await resolveLibraryDir();
    try {
      const metaJsons = await invoke<string[]>("list_library_documents", { libraryDir });
      const bundles: StoredDocumentBundle[] = [];
      for (const metaJson of metaJsons) {
        const meta = JSON.parse(metaJson) as DocumentMeta;
        const loaded = await loadDocumentBundle(meta.id);
        if (loaded) {
          bundles.push(loaded);
        }
      }
      return bundles.sort((a, b) => b.meta.updatedAt.localeCompare(a.meta.updatedAt));
    } catch {
      return [];
    }
  }

  try {
    const db = await openIdb();
    const all = await new Promise<StoredDocumentBundle[]>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, "readonly");
      const req = tx.objectStore(IDB_STORE).getAll();
      req.onsuccess = () => resolve((req.result as StoredDocumentBundle[] | undefined) ?? []);
      req.onerror = () => reject(req.error);
    });
    return all.sort((a, b) => b.meta.updatedAt.localeCompare(a.meta.updatedAt));
  } catch {
    return [];
  }
}

export async function deleteDocumentBundle(docId: string): Promise<void> {
  if (isTauriRuntime()) {
    const { invoke } = await import("@tauri-apps/api/core");
    const libraryDir = await resolveLibraryDir();
    await invoke("delete_document_bundle", { libraryDir, docId });
    return;
  }

  const db = await openIdb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, "readwrite");
    tx.objectStore(IDB_STORE).delete(docId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function deleteDocumentBundles(docIds: string[]): Promise<void> {
  if (docIds.length === 0) return;
  if (isTauriRuntime()) {
    for (const id of docIds) {
      await deleteDocumentBundle(id);
    }
    return;
  }
  const db = await openIdb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, "readwrite");
    const store = tx.objectStore(IDB_STORE);
    for (const id of docIds) {
      store.delete(id);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function clearAllDocumentBundles(): Promise<void> {
  if (isTauriRuntime()) {
    const all = await listAllDocumentBundles();
    for (const b of all) {
      await deleteDocumentBundle(b.meta.id);
    }
    return;
  }
  const db = await openIdb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, "readwrite");
    tx.objectStore(IDB_STORE).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function updateStoredDocumentMeta(
  docId: string,
  patch: Partial<Pick<DocumentMeta, "title" | "tags" | "collectionId">>,
): Promise<StoredDocumentBundle | null> {
  const existing = await loadDocumentBundle(docId);
  if (!existing) return null;
  const updated: StoredDocumentBundle = {
    ...existing,
    meta: {
      ...existing.meta,
      ...patch,
      updatedAt: new Date().toISOString(),
    },
  };
  await saveDocumentBundle(updated);
  return { ...updated, pdfBytes: undefined };
}

export function base64ToUint8Array(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function subscribeToIncomingClips(
  onHtmlClip: (payload: ClipPayload) => void,
  onPdfClip: (payload: IncomingPdfClip) => void,
  onClipStatus?: (status: ClipStatusEvent) => void,
  onBlockClip?: (payload: BlockClipPayload) => void,
): () => void {
  if (isTauriRuntime()) {
    let unlistenHtml: (() => void) | null = null;
    let unlistenPdf: (() => void) | null = null;
    let unlistenStatus: (() => void) | null = null;
    let unlistenBlocks: (() => void) | null = null;
    let disposed = false;

    import("@tauri-apps/api/event")
      .then(async ({ listen }) => {
        if (disposed) return;
        unlistenHtml = await listen<string>("marginalia://clip-html", (ev) => {
          try {
            onHtmlClip(JSON.parse(ev.payload) as ClipPayload);
          } catch {
            // Ignore malformed clip
          }
        });
        unlistenPdf = await listen<string>("marginalia://clip-pdf", (ev) => {
          try {
            onPdfClip(JSON.parse(ev.payload) as IncomingPdfClip);
          } catch {
            // Ignore malformed clip
          }
        });
        unlistenStatus = await listen<string>("marginalia://clip-status", (ev) => {
          try {
            onClipStatus?.(JSON.parse(ev.payload) as ClipStatusEvent);
          } catch {
            // Ignore malformed status
          }
        });
        unlistenBlocks = await listen<string>("marginalia://clip-blocks", (ev) => {
          try {
            onBlockClip?.(JSON.parse(ev.payload) as BlockClipPayload);
          } catch {
            // Ignore malformed block clip
          }
        });
      })
      .catch(() => {
        // Ignore if event plugin unavailable
      });

    return () => {
      disposed = true;
      unlistenHtml?.();
      unlistenPdf?.();
      unlistenStatus?.();
      unlistenBlocks?.();
    };
  }

  if (typeof EventSource === "undefined") return () => {};
  const es = new EventSource("/api/clip/events");

  es.addEventListener("clip-html", (ev) => {
    try {
      const payload = JSON.parse((ev as MessageEvent<string>).data) as ClipPayload;
      onHtmlClip(payload);
    } catch {
      // Ignore malformed payload
    }
  });

  es.addEventListener("clip-pdf", (ev) => {
    try {
      const payload = JSON.parse((ev as MessageEvent<string>).data) as IncomingPdfClip;
      onPdfClip(payload);
    } catch {
      // Ignore malformed payload
    }
  });

  es.addEventListener("clip-status", (ev) => {
    try {
      const payload = JSON.parse((ev as MessageEvent<string>).data) as ClipStatusEvent;
      onClipStatus?.(payload);
    } catch {
      // Ignore malformed status
    }
  });

  es.addEventListener("clip-blocks", (ev) => {
    try {
      const payload = JSON.parse((ev as MessageEvent<string>).data) as BlockClipPayload;
      onBlockClip?.(payload);
    } catch {
      // Ignore malformed block clip payload
    }
  });

  return () => {
    es.close();
  };
}
