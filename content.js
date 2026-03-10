// content.js - Maximum compatibility version
if (!window.__rl) {
window.__rl = true;

let lastEl = null;

// Track right-clicks
document.addEventListener("mousedown", e => { 
  if (e.button === 2) lastEl = e.target; 
}, true);

// Also track mouseover to catch images inside strict containers
document.addEventListener("mouseover", e => {
  if (e.target.tagName === "IMG" || getUrl(e.target)) lastEl = e.target;
}, true);

let activeCard = null;

chrome.runtime.onMessage.addListener((msg) => {
  if (msg.type !== "ANALYZE_IMAGE") return;

  // Try all possible ways to get the image URL
  let url = msg.imageUrl                    // direct from context menu
           || getUrl(lastEl)               // from last hovered/clicked element
           || findBestImageOnPage();        // largest visible image fallback

  if (!url) { 
    showToast("⚠️ Could not find image URL. Try right-clicking directly on the image."); 
    return; 
  }

  startAnalysis(url);
});

function startAnalysis(url) {
  dismiss();
  activeCard = makeCard();
  document.body.appendChild(activeCard);

  const imgEl = findImg(url) || lastEl;
  positionCard(activeCard, imgEl);

  chrome.runtime.sendMessage({ type: "DETECT", imageUrl: url }, (res) => {
    if (chrome.runtime.lastError) {
      showError(activeCard, "Extension error: " + chrome.runtime.lastError.message);
      return;
    }
    if (!activeCard) return;
    if (res?.ok) {
      fillCard(activeCard, res.r);
      chrome.runtime.sendMessage({ type: "SAVE", r: res.r });
    } else {
      showError(activeCard, res?.e || "Detection failed");
    }
  });
}

// ---- Card ----
function makeCard() {
  const d = document.createElement("div");
  d.id = "rl-card";
  d.innerHTML = `
    <div class="rl-head">
      <span class="rl-title">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
          <circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>
        </svg>
        RealLens
      </span>
      <button class="rl-x">✕</button>
    </div>
    <div class="rl-body">
      <div class="rl-spin-wrap">
        <div class="rl-spin"></div>
        <p>Analyzing image…</p>
      </div>
    </div>`;
  d.querySelector(".rl-x").onclick = dismiss;
  document.addEventListener("keydown", e => { if (e.key === "Escape") dismiss(); }, { once: true });
  return d;
}

function fillCard(card, r) {
  const cls   = r.probability >= 70 ? "rl-ai" : r.probability >= 40 ? "rl-unk" : "rl-real";
  const emoji = r.probability >= 70 ? "🤖" : r.probability >= 40 ? "🤔" : "✅";
  card.querySelector(".rl-body").innerHTML = `
    <div class="rl-score ${cls}">${r.probability}%</div>
    <div class="rl-verdict ${cls}">${emoji} ${r.label}</div>
    <div class="rl-row">
      <span class="rl-chip">Confidence: ${r.confidence}</span>
      ${r.cached ? '<span class="rl-chip rl-c">⚡ Cached</span>' : ''}
    </div>
    ${r.generatorName ? `<div class="rl-gen">🎨 ${r.generatorName}</div>` : ''}
    <div class="rl-via">via ${r.apiUsed || "AI Detection"}</div>`;
}

function showError(card, msg) {
  if (!card) return;
  card.querySelector(".rl-body").innerHTML = `<div class="rl-err">❌ ${msg}</div>`;
}

function dismiss() {
  if (activeCard) { activeCard.remove(); activeCard = null; }
}

// ---- Positioning ----
function positionCard(card, el) {
  if (!el) {
    card.style.cssText = "position:fixed!important;bottom:24px!important;right:24px!important;top:auto!important;left:auto!important;";
    return;
  }
  try {
    const rect = el.getBoundingClientRect();
    const scrollY = window.scrollY || window.pageYOffset;
    const scrollX = window.scrollX || window.pageXOffset;
    const cardW = 268, margin = 12;
    let top  = rect.bottom + scrollY + margin;
    let left = rect.left + scrollX;
    left = Math.min(Math.max(left, margin), window.innerWidth - cardW - margin);
    if (rect.bottom + 240 > window.innerHeight) top = Math.max(rect.top + scrollY - 240, scrollY + margin);
    card.style.cssText = `position:absolute!important;top:${top}px!important;left:${left}px!important;`;
  } catch(e) {
    card.style.cssText = "position:fixed!important;bottom:24px!important;right:24px!important;";
  }
}

// ---- URL Resolution (handles Instagram, Getty, Twitter, etc.) ----
function getUrl(el) {
  if (!el) return null;
  let node = el;
  for (let i = 0; i < 12; i++) {
    if (!node || node === document.body) break;

    // Direct img tag
    if (node.tagName === "IMG") {
      const src = node.currentSrc || node.src || node.getAttribute("src");
      if (src && src.startsWith("http") && !src.includes("data:")) return src;
    }

    // Instagram uses _reactFiber to store image data — check data attributes
    const attrs = ["src", "data-src", "data-lazy-src", "data-original",
                   "data-url", "data-image-url", "data-full-src",
                   "data-hi-res-src", "content"];
    for (const a of attrs) {
      const v = node.getAttribute && node.getAttribute(a);
      if (v && v.startsWith("http") && (v.includes(".jpg") || v.includes(".jpeg") ||
          v.includes(".png") || v.includes(".webp") || v.includes(".gif") ||
          v.includes("cdninstagram") || v.includes("fbcdn") ||
          v.includes("gettyimages") || v.includes("istock"))) return v;
    }

    // CSS background image
    try {
      const bg = window.getComputedStyle(node).backgroundImage;
      if (bg && bg !== "none" && bg.includes("url(")) {
        const m = bg.match(/url\(["']?([^"')]+)/);
        if (m && m[1] && m[1].startsWith("http")) return m[1];
      }
    } catch(e) {}

    // srcset (pick highest resolution)
    const srcset = node.getAttribute && node.getAttribute("srcset");
    if (srcset) {
      const parts = srcset.split(",").map(s => s.trim().split(" "));
      const last = parts[parts.length - 1];
      if (last && last[0] && last[0].startsWith("http")) return last[0];
    }

    node = node.parentElement;
  }
  return null;
}

function findImg(url) {
  for (const img of document.querySelectorAll("img"))
    if (img.src === url || img.currentSrc === url) return img;
  return null;
}

// Last resort: find the largest visible image on the page
function findBestImageOnPage() {
  let best = null, bestArea = 0;
  document.querySelectorAll("img").forEach(img => {
    const rect = img.getBoundingClientRect();
    if (rect.width < 100 || rect.height < 100) return;
    const area = rect.width * rect.height;
    if (area > bestArea) { bestArea = area; best = img; }
  });
  return best ? (best.currentSrc || best.src) : null;
}

function showToast(msg) {
  const old = document.getElementById("rl-toast");
  if (old) old.remove();
  const t = document.createElement("div");
  t.id = "rl-toast"; t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 3500);
}

} // end guard
