import type { BlockAsset, BlockClipPayload, MarginaliaBlockDocument } from "@marginalia/shared";

const BRIDGE_BASES = ["http://127.0.0.1:47821", "http://127.0.0.1:1420"];
const ASSET_CONCURRENCY = 6;
const ASSET_TIMEOUT_MS = 4000;
const ASSET_MAX_BYTES = 4 * 1024 * 1024;
const TOTAL_INLINED_MAX_BYTES = 24 * 1024 * 1024;

async function findActiveBridge(): Promise<string | null> {
  for (const base of BRIDGE_BASES) {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 900);
      const res = await fetch(`${base}/api/health`, { signal: ctrl.signal });
      clearTimeout(timer);
      if (res.ok) return base;
    } catch {
      // Try next bridge port
    }
  }
  return null;
}

function looksLikePdfTab(tab: chrome.tabs.Tab): boolean {
  const url = (tab.url ?? "").toLowerCase();
  return /\.pdf(\?|#|$)/.test(url);
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export async function fetchAssetBatch(
  assets: Record<string, BlockAsset>,
): Promise<Record<string, BlockAsset>> {
  const nextAssets: Record<string, BlockAsset> = {};
  for (const [id, asset] of Object.entries(assets)) {
    nextAssets[id] = { ...asset };
  }

  // Group asset IDs by unique HTTP(S) URL so duplicate URLs are fetched once
  const idsByUrl = new Map<string, string[]>();
  for (const [id, asset] of Object.entries(nextAssets)) {
    if (asset.dataUrl) continue;
    const url = asset.originalUrl;
    if (!/^https?:\/\//i.test(url)) continue;
    const list = idsByUrl.get(url);
    if (list) list.push(id);
    else idsByUrl.set(url, [id]);
  }

  const urls = Array.from(idsByUrl.keys());
  if (urls.length === 0) return nextAssets;

  let cursor = 0;
  let totalInlinedBytes = 0;

  async function worker(): Promise<void> {
    while (cursor < urls.length) {
      const idx = cursor++;
      const url = urls[idx]!;
      if (totalInlinedBytes >= TOTAL_INLINED_MAX_BYTES) continue;

      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), ASSET_TIMEOUT_MS);
      try {
        const res = await fetch(url, {
          credentials: "include",
          signal: ctrl.signal,
        });
        if (!res.ok) continue;

        const contentLenHeader = res.headers.get("content-length");
        if (contentLenHeader) {
          const declared = parseInt(contentLenHeader, 10);
          if (Number.isFinite(declared) && declared > ASSET_MAX_BYTES) continue;
        }

        const buf = await res.arrayBuffer();
        if (buf.byteLength === 0 || buf.byteLength > ASSET_MAX_BYTES) continue;
        if (totalInlinedBytes + buf.byteLength > TOTAL_INLINED_MAX_BYTES) continue;

        const headerMime = res.headers.get("content-type")?.split(";")[0]?.trim();
        if (
          headerMime &&
          !headerMime.toLowerCase().startsWith("image/") &&
          headerMime.toLowerCase() !== "application/octet-stream"
        ) {
          continue;
        }
        const fallbackMime = nextAssets[idsByUrl.get(url)![0]!]?.mimeType || "image/png";
        const mimeType =
          headerMime && headerMime.toLowerCase().startsWith("image/")
            ? headerMime.toLowerCase()
            : fallbackMime;
        const dataUrl = `data:${mimeType};base64,${arrayBufferToBase64(buf)}`;
        totalInlinedBytes += buf.byteLength;

        for (const id of idsByUrl.get(url)!) {
          const target = nextAssets[id];
          if (target) {
            target.mimeType = mimeType;
            target.dataUrl = dataUrl;
          }
        }
      } catch {
        // Graceful fallback: retain originalUrl without dataUrl
      } finally {
        clearTimeout(timer);
      }
    }
  }

  const workerCount = Math.min(ASSET_CONCURRENCY, urls.length);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  return nextAssets;
}

async function postClipStatus(
  bridge: string,
  phase: "extracting" | "sending" | "complete" | "error",
  title: string,
): Promise<void> {
  try {
    await fetch(`${bridge}/api/clip/status`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ phase, title, at: Date.now() }),
    });
  } catch {
    // Non-fatal status telemetry
  }
}

function notifyTabOverlay(tabId: number, label: string, state: "working" | "done" | "error") {
  try {
    void chrome.tabs.sendMessage(tabId, { type: "MARGINALIA_OVERLAY_STATUS", label, state });
  } catch {
    // Ignore if content script not ready
  }
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === "CHECK_BRIDGE") {
    findActiveBridge().then((base) => sendResponse({ connected: Boolean(base), base }));
    return true;
  }

  if (msg?.type === "CLIP_ACTIVE_TAB") {
    (async () => {
      const bridge = await findActiveBridge();
      if (!bridge) {
        sendResponse({
          ok: false,
          error: "Marginalia isn't running yet. Open Marginalia on Windows and try again.",
        });
        return;
      }

      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab?.id || !tab.url) {
        sendResponse({ ok: false, error: "No active Chrome tab found." });
        return;
      }

      if (tab.url.startsWith("chrome://") || tab.url.startsWith("edge://")) {
        sendResponse({ ok: false, error: "Browser internal pages cannot be clipped." });
        return;
      }

      // Smart Chrome PDF handoff (captures PDF directly using Chrome's logged-in session)
      if (looksLikePdfTab(tab)) {
        try {
          const pdfRes = await fetch(tab.url, { credentials: "include" });
          if (!pdfRes.ok) throw new Error(`HTTP ${pdfRes.status}`);
          const buf = await pdfRes.arrayBuffer();
          const title = (tab.title || tab.url.split("/").pop() || "Clipped PDF").replace(
            /\.pdf$/i,
            "",
          );

          const postRes = await fetch(`${bridge}/api/clip/pdf`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              title,
              sourceUrl: tab.url,
              pdfBase64: arrayBufferToBase64(buf),
            }),
          });
          if (!postRes.ok) throw new Error(`Bridge returned ${postRes.status}`);
          sendResponse({ ok: true, kind: "pdf", title });
          return;
        } catch (err) {
          sendResponse({
            ok: false,
            error: `Could not capture PDF: ${err instanceof Error ? err.message : String(err)}`,
          });
          return;
        }
      }

      // Live DOM Document IR capture (inherits Chrome logins, cookies, and dynamic SPA state)
      try {
        await postClipStatus(bridge, "extracting", tab.title || "Active Tab");

        await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          files: ["content.js"],
        });

        const captured = (await chrome.tabs.sendMessage(tab.id, {
          type: "MARGINALIA_CAPTURE_IR",
        })) as {
          ok?: boolean;
          error?: string;
          payload?: {
            title: string;
            sourceUrl: string;
            blockDoc: MarginaliaBlockDocument;
          };
        };

        if (!captured?.ok || !captured.payload?.blockDoc) {
          await postClipStatus(bridge, "error", tab.title || "Capture failed");
          sendResponse({ ok: false, error: captured?.error || "Failed capturing page content." });
          return;
        }

        const blockDoc = captured.payload.blockDoc;
        await postClipStatus(bridge, "sending", blockDoc.title || tab.title || "Article");

        const inlinedAssets = await fetchAssetBatch(blockDoc.assets);
        const enrichedDoc: MarginaliaBlockDocument = {
          ...blockDoc,
          assets: inlinedAssets,
        };

        const payload: BlockClipPayload = {
          title: enrichedDoc.title || tab.title || "Captured Article",
          sourceUrl: enrichedDoc.sourceUrl || tab.url,
          autoPaginate: msg.autoPaginate !== false,
          blockDoc: enrichedDoc,
        };

        const postRes = await fetch(`${bridge}/api/clip/blocks`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        if (!postRes.ok) {
          throw new Error(`Marginalia bridge returned HTTP ${postRes.status}`);
        }
        const ack = (await postRes.json().catch(() => ({ ok: true }))) as {
          ok?: boolean;
          deliveredToClients?: number;
        };
        if (ack.ok === false || ack.deliveredToClients === 0) {
          notifyTabOverlay(tab.id, "Marginalia tab not open — open app first", "error");
          sendResponse({
            ok: false,
            error:
              "Bridge reached, but no open Marginalia window received the capture. Open Marginalia and retry.",
          });
          return;
        }

        await postClipStatus(bridge, "complete", payload.title);
        notifyTabOverlay(tab.id, `Sent “${payload.title}” ✓`, "done");
        sendResponse({ ok: true, kind: "block-ir", title: payload.title });
      } catch (err) {
        await postClipStatus(bridge, "error", tab.title || "Error");
        notifyTabOverlay(tab.id, "Failed sending to Marginalia", "error");
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : "Failed sending capture to Marginalia",
        });
      }
    })();

    return true;
  }

  return false;
});
