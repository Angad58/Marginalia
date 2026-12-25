const statusBadge = document.getElementById("status-badge") as HTMLSpanElement;
const clipBtn = document.getElementById("clip-btn") as HTMLButtonElement;
const autoPaginateBox = document.getElementById("auto-paginate") as HTMLInputElement;
const feedbackMsg = document.getElementById("feedback-msg") as HTMLParagraphElement;

function setFeedback(text: string, kind: "neutral" | "ok" | "error" = "neutral") {
  feedbackMsg.textContent = text;
  feedbackMsg.className = `feedback-msg ${
    kind === "ok" ? "feedback-msg--ok" : kind === "error" ? "feedback-msg--error" : ""
  }`;
}

chrome.runtime.sendMessage({ type: "CHECK_BRIDGE" }, (res) => {
  if (res?.connected) {
    statusBadge.textContent = "Ready";
    statusBadge.className = "status-badge status-badge--ready";
  } else {
    statusBadge.textContent = "App Offline";
    statusBadge.className = "status-badge status-badge--offline";
    setFeedback("Open Marginalia first so captures land straight on your reading desk.", "neutral");
  }
});

clipBtn.addEventListener("click", () => {
  clipBtn.disabled = true;
  clipBtn.classList.add("clip-btn--loading");
  clipBtn.textContent = "Capturing article…";
  setFeedback("Extracting clean document structure…", "neutral");

  chrome.runtime.sendMessage(
    {
      type: "CLIP_ACTIVE_TAB",
      autoPaginate: autoPaginateBox.checked,
    },
    (res) => {
      clipBtn.disabled = false;
      clipBtn.classList.remove("clip-btn--loading");
      clipBtn.textContent = "Capture to Marginalia";

      if (res?.ok) {
        setFeedback(`Delivered “${res.title}” to Marginalia.`, "ok");
      } else {
        setFeedback(res?.error || "Could not capture this tab.", "error");
      }
    },
  );
});
