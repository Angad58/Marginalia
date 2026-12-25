import { captureCurrentPage, type CaptureOptions } from "./capture";
import { extractBlockDocument } from "./irExtractor";

const OVERLAY_ID = "marginalia-clip-progress-pill";

function showPageClipOverlay(label: string, state: "working" | "done" | "error" = "working"): void {
  let pill = document.getElementById(OVERLAY_ID);
  if (!pill) {
    pill = document.createElement("div");
    pill.id = OVERLAY_ID;
    pill.setAttribute("data-mg-overlay", "1");
    Object.assign(pill.style, {
      position: "fixed",
      right: "20px",
      bottom: "20px",
      zIndex: "2147483647",
      display: "flex",
      alignItems: "center",
      gap: "10px",
      padding: "10px 14px",
      borderRadius: "12px",
      background: "#1c2228",
      color: "#fffdf8",
      fontFamily: '"Segoe UI Variable", "Segoe UI", system-ui, sans-serif',
      fontSize: "12.5px",
      fontWeight: "600",
      boxShadow: "0 10px 28px rgba(0,0,0,0.32), 0 0 0 1px rgba(255,255,255,0.12)",
      pointerEvents: "none",
      transition: "opacity 180ms ease, transform 180ms ease",
      opacity: "0",
      transform: "translateY(8px) scale(0.96)",
    });

    const styleEl = document.createElement("style");
    styleEl.setAttribute("data-mg-overlay", "1");
    styleEl.textContent = `@keyframes mgSpin { to { transform: rotate(360deg); } }`;
    pill.appendChild(styleEl);

    const icon = document.createElement("span");
    icon.className = "mg-pill-dot";
    Object.assign(icon.style, {
      width: "14px",
      height: "14px",
      borderRadius: "50%",
      border: "2px solid rgba(255,255,255,0.28)",
      borderTopColor: "#fa9442",
      animation: "mgSpin 0.7s linear infinite",
      flexShrink: "0",
    });
    pill.appendChild(icon);

    const text = document.createElement("span");
    text.className = "mg-pill-text";
    pill.appendChild(text);

    document.documentElement.appendChild(pill);
    requestAnimationFrame(() => {
      if (pill) {
        pill.style.opacity = "1";
        pill.style.transform = "translateY(0) scale(1)";
      }
    });
  }

  const textEl = pill.querySelector<HTMLElement>(".mg-pill-text");
  const dotEl = pill.querySelector<HTMLElement>(".mg-pill-dot");
  if (textEl) textEl.textContent = label;
  if (dotEl) {
    if (state === "done") {
      dotEl.style.animation = "none";
      dotEl.style.border = "none";
      dotEl.style.background = "#3d9970";
    } else if (state === "error") {
      dotEl.style.animation = "none";
      dotEl.style.border = "none";
      dotEl.style.background = "#d9534f";
    } else {
      dotEl.style.background = "transparent";
      dotEl.style.border = "2px solid rgba(255,255,255,0.28)";
      dotEl.style.borderTopColor = "#fa9442";
      dotEl.style.animation = "mgSpin 0.7s linear infinite";
    }
  }
}

function hidePageClipOverlay(delayMs = 1100): void {
  window.setTimeout(() => {
    const pill = document.getElementById(OVERLAY_ID);
    if (!pill) return;
    pill.style.opacity = "0";
    pill.style.transform = "translateY(6px) scale(0.96)";
    window.setTimeout(() => pill.remove(), 220);
  }, delayMs);
}

const winWithGuard = window as Window & { __marginaliaContentInstalled?: boolean };

if (!winWithGuard.__marginaliaContentInstalled) {
  winWithGuard.__marginaliaContentInstalled = true;

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === "MARGINALIA_OVERLAY_STATUS") {
      if (message.state === "done" || message.state === "error") {
        showPageClipOverlay(message.label || "Sent to Marginalia", message.state);
        hidePageClipOverlay(message.state === "done" ? 1200 : 2200);
      } else {
        showPageClipOverlay(message.label || "Marginalia · Working…", "working");
      }
      sendResponse({ ok: true });
      return false;
    }

    if (message?.type === "MARGINALIA_CAPTURE_IR") {
      showPageClipOverlay("Marginalia · Capturing article structure…", "working");

      extractBlockDocument(document, window)
        .then((blockDoc) => {
          showPageClipOverlay("Marginalia · Fetching images & sending…", "working");
          sendResponse({
            ok: true,
            payload: {
              title: blockDoc.title,
              sourceUrl: blockDoc.sourceUrl,
              blockDoc,
            },
          });
        })
        .catch((err) => {
          showPageClipOverlay("Marginalia · Capture failed", "error");
          hidePageClipOverlay(2000);
          sendResponse({
            ok: false,
            error: err instanceof Error ? err.message : "Failed capturing tab",
          });
        });
      return true;
    }

    if (message?.type === "MARGINALIA_CAPTURE") {
      const options: CaptureOptions = {
        captureMode: message.captureMode === "clean-paper" ? "clean-paper" : "exact",
        stripClutter: Boolean(message.stripClutter),
        expandDropdowns: message.expandDropdowns !== false,
      };

      showPageClipOverlay("Marginalia · Focusing active section…", "working");

      captureCurrentPage(options)
        .then((payload) => {
          showPageClipOverlay("Marginalia · Sending to studio…", "working");
          sendResponse({ ok: true, payload });
        })
        .catch((err) => {
          showPageClipOverlay("Marginalia · Capture failed", "error");
          hidePageClipOverlay(2000);
          sendResponse({
            ok: false,
            error: err instanceof Error ? err.message : "Failed capturing tab",
          });
        });
      return true;
    }

    return false;
  });
}
