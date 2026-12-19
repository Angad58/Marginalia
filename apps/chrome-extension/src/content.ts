import { captureCurrentPage, type CaptureOptions } from "./capture";

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === "MARGINALIA_CAPTURE") {
    const options: CaptureOptions = {
      captureMode: message.captureMode === "clean-paper" ? "clean-paper" : "exact",
      stripClutter: Boolean(message.stripClutter),
      expandDropdowns: message.expandDropdowns !== false,
    };

    captureCurrentPage(options)
      .then((payload) => sendResponse({ ok: true, payload }))
      .catch((err) =>
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : "Failed capturing tab",
        }),
      );
    return true;
  }
  return false;
});
