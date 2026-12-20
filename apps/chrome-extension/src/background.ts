const BRIDGE_BASES = ["http://127.0.0.1:47821", "http://127.0.0.1:1420"];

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
          const title = (tab.title || tab.url.split("/").pop() || "Clipped PDF").replace(/\.pdf$/i, "");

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

      // Live DOM webpage capture (inherits Chrome logins, cookies, ad blocker, and custom fonts)
      try {
        await postClipStatus(bridge, "extracting", tab.title || "Active Tab");

        await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          files: ["content.js"],
        });

        const captured = await chrome.tabs.sendMessage(tab.id, {
          type: "MARGINALIA_CAPTURE",
          captureMode: msg.captureMode,
          stripClutter: msg.stripClutter,
          expandDropdowns: msg.expandDropdowns !== false,
        });

        if (!captured?.ok || !captured.payload) {
          await postClipStatus(bridge, "error", tab.title || "Capture failed");
          sendResponse({ ok: false, error: captured?.error || "Failed capturing page content." });
          return;
        }

        await postClipStatus(bridge, "sending", captured.payload.title || tab.title || "Article");

        const enrichedPayload = {
          ...captured.payload,
          autoPaginate: Boolean(msg.autoPaginate),
        };

        const postRes = await fetch(`${bridge}/api/clip/html`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(enrichedPayload),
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
            error: "Bridge reached, but no open Marginalia window received the clip. Open Marginalia and retry.",
          });
          return;
        }

        await postClipStatus(bridge, "complete", enrichedPayload.title);
        notifyTabOverlay(tab.id, `Sent “${enrichedPayload.title}” ✓`, "done");
        sendResponse({ ok: true, kind: "web", title: enrichedPayload.title });
      } catch (err) {
        await postClipStatus(bridge, "error", tab.title || "Error");
        notifyTabOverlay(tab.id, "Failed sending to Marginalia", "error");
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : "Failed sending clip to Marginalia",
        });
      }
    })();

    return true;
  }

  return false;
});
