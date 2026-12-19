import { captureCurrentPage, type CaptureOptions } from "./capture";

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === "MARGINALIA_CAPTURE") {
    try {
      const options: CaptureOptions = {
        captureMode: message.captureMode === "clean-paper" ? "clean-paper" : "exact",
        stripClutter: Boolean(message.stripClutter),
      };
      const payload = captureCurrentPage(options);
      sendResponse({ ok: true, payload });
    } catch (err) {
      sendResponse({
        ok: false,
        error: err instanceof Error ? err.message : "Failed capturing tab",
      });
    }
    return true;
  }
  return false;
});
