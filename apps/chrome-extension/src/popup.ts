const statusBadge = document.getElementById("status-badge") as HTMLSpanElement;
const clipBtn = document.getElementById("clip-btn") as HTMLButtonElement;
const autoPaginateBox = document.getElementById("auto-paginate") as HTMLInputElement;
const expandDropdownsBox = document.getElementById("expand-dropdowns") as HTMLInputElement;
const stripClutterBox = document.getElementById("strip-clutter") as HTMLInputElement;
const feedbackMsg = document.getElementById("feedback-msg") as HTMLParagraphElement;

function getSelectedMode(): "exact" | "clean-paper" {
  const checked = document.querySelector<HTMLInputElement>("input[name='captureMode']:checked");
  return checked?.value === "clean-paper" ? "clean-paper" : "exact";
}

function setFeedback(text: string, kind: "neutral" | "ok" | "error" = "neutral") {
  feedbackMsg.textContent = text;
  feedbackMsg.className = `feedback-msg ${kind === "ok" ? "feedback-msg--ok" : kind === "error" ? "feedback-msg--error" : ""}`;
}

chrome.runtime.sendMessage({ type: "CHECK_BRIDGE" }, (res) => {
  if (res?.connected) {
    statusBadge.textContent = "Ready";
    statusBadge.className = "status-badge status-badge--ready";
  } else {
    statusBadge.textContent = "App Offline";
    statusBadge.className = "status-badge status-badge--offline";
    setFeedback("Open Marginalia first so clips land straight on your reading desk.", "neutral");
  }
});

clipBtn.addEventListener("click", () => {
  clipBtn.disabled = true;
  clipBtn.classList.add("clip-btn--loading");
  clipBtn.textContent = "Capturing active section…";
  setFeedback("Handshaking with Marginalia…", "neutral");

  chrome.runtime.sendMessage(
    {
      type: "CLIP_ACTIVE_TAB",
      captureMode: getSelectedMode(),
      autoPaginate: autoPaginateBox.checked,
      stripClutter: stripClutterBox.checked,
      expandDropdowns: expandDropdownsBox.checked,
    },
    (res) => {
      clipBtn.disabled = false;
      clipBtn.classList.remove("clip-btn--loading");
      clipBtn.textContent = "Clip to Marginalia";

      if (res?.ok) {
        setFeedback(`Delivered “${res.title}” to Marginalia.`, "ok");
      } else {
        setFeedback(res?.error || "Could not clip this tab.", "error");
      }
    },
  );
});
