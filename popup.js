// ============================================================
// popup.js — Popup panel logic
// Loads scan history from storage and renders it
// ============================================================

document.addEventListener("DOMContentLoaded", () => {
  loadHistory();

  // Clear history button
  document.getElementById("clear-btn").addEventListener("click", clearHistory);
});

// ---- Load and render history ----
function loadHistory() {
  chrome.runtime.sendMessage({ type: "GET_HISTORY" }, (response) => {
    const history = response?.history || [];
    renderHistory(history);
  });
}

function renderHistory(history) {
  const list      = document.getElementById("scan-list");
  const emptyState = document.getElementById("empty-state");

  // Remove old dynamic items (keep the empty-state li)
  list.querySelectorAll(".scan-item").forEach(el => el.remove());

  if (history.length === 0) {
    emptyState.style.display = "flex";
    return;
  }

  emptyState.style.display = "none";

  history.forEach(result => {
    const item = buildScanItem(result);
    list.appendChild(item);
  });
}

/** Build a single scan result list item */
function buildScanItem(result) {
  const { imageUrl, probability, label, confidence, timestamp } = result;

  // Determine colour class
  let colorClass = "color-yellow";
  if (label === "Likely AI Generated") colorClass = "color-red";
  if (label === "Likely Real")         colorClass = "color-green";

  // Human-readable time ago
  const timeAgo = formatTimeAgo(timestamp);

  // Create list item
  const li = document.createElement("li");
  li.className = "scan-item";

  // Try to show a thumbnail; fall back to emoji placeholder
  const thumbHtml = imageUrl
    ? `<img class="scan-thumb" src="${escapeAttr(imageUrl)}"
           alt="Scanned image" loading="lazy"
           onerror="this.replaceWith(makePlaceholder())">`
    : `<div class="scan-thumb-placeholder">🖼️</div>`;

  li.innerHTML = `
    ${thumbHtml}
    <div class="scan-info">
      <div class="scan-label ${colorClass}">${escapeHtml(label)}</div>
      <div class="scan-meta">Confidence: ${escapeHtml(confidence)} · ${timeAgo}</div>
    </div>
    <div class="scan-pct ${colorClass}">${probability}%</div>
  `;

  return li;
}

/** Replace broken image with emoji placeholder */
// Exposed on window so the onerror inline attribute can access it
window.makePlaceholder = function() {
  const div = document.createElement("div");
  div.className = "scan-thumb-placeholder";
  div.textContent = "🖼️";
  return div;
};

// ---- Clear history ----
function clearHistory() {
  chrome.storage.local.remove(["scanHistory"], () => {
    renderHistory([]);
  });
}

// ---- Utility functions ----

/** Convert a timestamp to a human-friendly "X ago" string */
function formatTimeAgo(timestamp) {
  const diff = Date.now() - timestamp;
  const s = Math.floor(diff / 1000);
  if (s < 60)  return "just now";
  const m = Math.floor(s / 60);
  if (m < 60)  return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24)  return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

/** Escape HTML special characters to prevent XSS */
function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Escape for use in HTML attribute values */
function escapeAttr(str) {
  return String(str).replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
