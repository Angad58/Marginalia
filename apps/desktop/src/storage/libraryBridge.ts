import type {
  DocumentMeta,
  InkStroke,
  MarginCallout,
  PageFrame,
  StickyNote,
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
  viewState?: ViewState;
  pdfBytes?: Uint8Array;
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
      viewStateJson: bundle.viewState ? JSON.stringify(bundle.viewState, null, 2) : null,
      deviceId,
      pdfBytes: bundle.pdfBytes ? Array.from(bundle.pdfBytes) : null,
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
        viewStateJson?: string | null;
        pdfBytes?: number[] | null;
      }>("load_document_bundle", { libraryDir, docId, deviceId });

      return {
        meta: JSON.parse(raw.metaJson) as DocumentMeta,
        frames: raw.framesJson ? (JSON.parse(raw.framesJson) as PageFrame[]) : [],
        strokes: raw.strokesJson ? (JSON.parse(raw.strokesJson) as InkStroke[]) : [],
        highlights: raw.highlightsJson ? (JSON.parse(raw.highlightsJson) as TextHighlight[]) : [],
        callouts: raw.calloutsJson ? (JSON.parse(raw.calloutsJson) as MarginCallout[]) : [],
        stickies: raw.stickiesJson ? (JSON.parse(raw.stickiesJson) as StickyNote[]) : [],
        viewState: raw.viewStateJson ? (JSON.parse(raw.viewStateJson) as ViewState) : undefined,
        pdfBytes: raw.pdfBytes ? new Uint8Array(raw.pdfBytes) : undefined,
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
