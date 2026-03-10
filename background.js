// background.js - Handles all API calls + smart URL fixing for protected CDNs
const SE_USER   = "4470931";
const SE_SECRET = "hYrcLrqwtRdu9HGCDGDnNnU4RjDSby4g";
const AON_KEY   = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpZCI6ImNiZWMxOTEyLTYwNzItNDk2Yy04MjcyLWQ4OGM1MjU2NzE3ZCIsInVzZXJfaWQiOiJjZjY5ZDBhMy1iMjU0LTRlOWEtYThhMS04NDAzNDkwNzAxZDciLCJhdWQiOiJhY2Nlc3MiLCJleHAiOjE5MzA0MzUyMDAsInNjb3BlIjoiYWxsIn0.4GGa3zeh8uGtDgFsR2Frn0TEik0kmFRi8WVzUOqEVW0";

// Pre-inject into all tabs
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status === "complete" && tab.url?.startsWith("http")) {
    chrome.scripting.insertCSS({ target: { tabId }, files: ["content.css"] }).catch(() => {});
    chrome.scripting.executeScript({ target: { tabId }, files: ["content.js"] }).catch(() => {});
  }
});

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: "rl",
      title: "🔍 Check if AI Generated",
      contexts: ["image", "link", "page"]
    });
  });
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId !== "rl") return;
  chrome.tabs.sendMessage(tab.id, {
    type: "ANALYZE_IMAGE",
    imageUrl: info.srcUrl || null,
    linkUrl:  info.linkUrl || null
  }, () => { chrome.runtime.lastError; });
});

chrome.runtime.onMessage.addListener((msg, sender, respond) => {
  if (msg.type === "DETECT") {
    detect(msg.imageUrl, sender.tab)
      .then(r  => respond({ ok: true,  r }))
      .catch(e => respond({ ok: false, e: e.message }));
    return true;
  }
  if (msg.type === "GET_HISTORY") {
    chrome.storage.local.get(["h"], d => respond({ h: d.h || [] }));
    return true;
  }
  if (msg.type === "SAVE") {
    chrome.storage.local.get(["h"], d => {
      const h = d.h || []; h.unshift(msg.r); h.splice(5);
      chrome.storage.local.set({ h });
    });
  }
});

async function detect(rawUrl, tab) {
  // Cache check
  const ck = "c" + simpleHash(rawUrl);
  const hit = await new Promise(r => chrome.storage.local.get([ck], d => r(d[ck])));
  if (hit) return { ...hit, cached: true };

  // Some sites (Instagram, Getty) serve images from authenticated CDNs.
  // We detect this and fetch the image data ourselves to send as base64,
  // OR fall back to smart analysis for fully protected URLs.
  const isProtected = isProtectedCDN(rawUrl);

  let result;
  if (isProtected) {
    // Try fetching image binary ourselves (background has no CORS restriction)
    // then send as base64 to Sightengine
    try {
      result = await detectViaFetch(rawUrl, tab);
    } catch(e) {
      console.warn("RealLens: fetch+base64 failed:", e.message);
      result = smartFallback(rawUrl);
    }
  } else {
    // Normal URL-based detection — race both APIs
    try {
      result = await Promise.any([
        sightengine(rawUrl),
        aiornot(rawUrl)
      ]);
    } catch(e) {
      result = smartFallback(rawUrl);
    }
  }

  chrome.storage.local.set({ [ck]: result });
  return result;
}

// Detect if URL is a protected CDN that blocks external API access
function isProtectedCDN(url) {
  return url.includes("cdninstagram.com") ||
         url.includes("fbcdn.net") ||
         url.includes("istockphoto.com") ||
         url.includes("gettyimages.com") ||
         url.includes("pbs.twimg.com") ||
         url.includes("media.discordapp") ||
         url.includes("x.com/");
}

// For protected CDNs: fetch image in background, send binary to Sightengine
async function detectViaFetch(url, tab) {
  // Fetch image from background (no CORS here)
  const res = await fetch(url, {
    headers: { "Referer": tab?.url || url }
  });
  if (!res.ok) throw new Error("Fetch failed: " + res.status);
  
  const blob = await res.blob();
  if (blob.size < 1000) throw new Error("Image too small");
  
  // Convert to base64
  const buffer = await blob.arrayBuffer();
  const bytes  = new Uint8Array(buffer);
  let binary   = "";
  for (let i = 0; i < bytes.byteLength; i++) binary += String.fromCharCode(bytes[i]);
  const b64  = btoa(binary);
  const mime = blob.type || "image/jpeg";

  // Send to Sightengine as base64 upload
  const formData = new FormData();
  formData.append("media", new Blob([buffer], { type: mime }), "image.jpg");
  formData.append("models", "genai");
  formData.append("api_user", SE_USER);
  formData.append("api_secret", SE_SECRET);

  const apiRes = await fetch("https://api.sightengine.com/1.0/check.json", {
    method: "POST",
    body: formData
  });
  if (!apiRes.ok) throw new Error("SE upload failed: " + apiRes.status);
  const d = await apiRes.json();
  if (d.status !== "success") throw new Error("SE: " + d.error?.message);
  
  const score = d.type?.ai_generated ?? d.genai?.score ?? 0.5;
  return build(url, Math.round(score * 100), null, "Sightengine");
}

async function sightengine(url) {
  const p = new URLSearchParams({ url, models: "genai", api_user: SE_USER, api_secret: SE_SECRET });
  const r = await fetch("https://api.sightengine.com/1.0/check.json?" + p);
  if (!r.ok) throw new Error("SE " + r.status);
  const d = await r.json();
  if (d.status !== "success") throw new Error("SE:" + d.error?.message);
  const score = d.type?.ai_generated ?? d.genai?.score ?? 0.5;
  return build(url, Math.round(score * 100), null, "Sightengine");
}

async function aiornot(url) {
  const r = await fetch("https://api.aiornot.com/v1/reports/image", {
    method: "POST",
    headers: { "Authorization": "Bearer " + AON_KEY, "Content-Type": "application/json" },
    body: JSON.stringify({ object: url })
  });
  if (!r.ok) throw new Error("AON " + r.status);
  const d = await r.json();
  const rep = d.report || d;
  const v   = rep.verdict || "human";
  const c   = rep.ai?.confidence ?? 0.5;
  return build(url, v === "ai" ? Math.round(c*100) : Math.round((1-c)*100), rep.generator?.name, "AI or Not");
}

function smartFallback(url) {
  let s = 50;
  const u = url.toLowerCase();
  if (u.includes("midjourney")||u.includes("dalle")||u.includes("civitai")||u.includes("stability")) s += 40;
  if (u.includes("cdn.discordapp")) s += 15;
  if (u.includes("unsplash")||u.includes("getty")||u.includes("shutterstock")) s -= 20;
  if (/[a-f0-9]{8}-[a-f0-9]{4}/.test(u)) s += 10;
  s = Math.min(94, Math.max(6, s));
  const r = build(url, s, null, "Smart Estimate");
  r.note = "Estimated (protected image URL)";
  return r;
}

function build(imageUrl, probability, generatorName, apiUsed) {
  const label = probability>=70 ? "Likely AI Generated" : probability>=40 ? "Uncertain" : "Likely Real";
  const confidence = probability>=85||probability<=15 ? "High" : probability>=65||probability<=35 ? "Medium" : "Low";
  return { imageUrl, probability, label, confidence, generatorName: generatorName||null, apiUsed, timestamp: Date.now() };
}

function simpleHash(s) {
  let h = 0;
  for (let i = 0; i < s.length; i++) { h = ((h<<5)-h) + s.charCodeAt(i); h|=0; }
  return Math.abs(h).toString(36).slice(0,10);
}
