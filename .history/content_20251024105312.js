/* eslint-disable */

/**
 * Content script
 * ----------------------------------------------------------------------------
 * - Keeps your previous helpers to detect YouTube IDs/URLs.
 * - Captures the element you right-clicked and resolves a playable URL/ID.
 * - On message from background, returns { videoId? , srcUrl? }.
 * - We do NOT change YouTube-page behavior here (background filters those).
 */

/*===========Globals============*/
const EXT_NS = "SYM";
let SYM_lastContextEl = null; // element user right-clicked

/*===========Right-click capture============*/
// Purpose: remember the element under the context menu
document.addEventListener("contextmenu", (e) => {
  SYM_lastContextEl = e.target;
}, true);

/*===========Safe decode============*/
function tryDecodeOnce(s) { if (!s) return s; try { return decodeURIComponent(s); } catch { return s; } }

/*===========Regex helpers============*/
const YT_ID_RE = /(?:v=|\/embed\/|\/shorts\/)([A-Za-z0-9_\-]{8,})/;
const YT_YOUTU_BE_RE = /youtu\.be\/([A-Za-z0-9_\-]{8,})/;
const YT_URL_HINT = /(youtube|youtu\.be)/i;

/*===========Extract ID from arbitrary string============*/
function tryExtractIdFromArbitraryString(input) {
  if (!input) return null;
  let m = input.match(YT_ID_RE); if (m) return m[1];
  m = input.match(YT_YOUTU_BE_RE); if (m) return m[1];
  const urls = input.match(/https?:\/\/[^\s"'<>]+/g);
  if (urls) {
    for (const u of urls) {
      const id = getYouTubeIdFromUrl(u);
      if (id) return id;
    }
  }
  return null;
}

/*===========Extract ID from URL============*/
function getYouTubeIdFromUrl(urlString) {
  if (!urlString) return null;
  try {
    const url = new URL(urlString, location.href);
    const host = url.hostname.toLowerCase();

    if (host === "youtu.be" || host.endsWith(".youtu.be")) {
      const id = url.pathname.split("/")[1];
      if (id && id.length >= 8) return id;
    }

    if (host.endsWith("youtube.com") || host.endsWith("youtube-nocookie.com")) {
      if (url.pathname === "/watch") {
        const id = url.searchParams.get("v");
        if (id && id.length >= 8) return id;
      }
      const m = url.pathname.match(/\/(?:embed|shorts)\/([A-Za-z0-9_\-]{8,})/);
      if (m) return m[1];

      for (const [, v] of url.searchParams.entries()) {
        const nested = tryExtractIdFromArbitraryString(tryDecodeOnce(v));
        if (nested) return nested;
      }
    }

    // Non-YouTube host: scan params for nested YouTube links
    for (const [, v] of url.searchParams.entries()) {
      const nested = tryExtractIdFromArbitraryString(tryDecodeOnce(v));
      if (nested) return nested;
    }
  } catch {}
  return tryExtractIdFromArbitraryString(urlString);
}

/*===========Resolve from an iframe============*/
function resolveFromIframe(iframeEl) {
  const attrs = ["src", "data-src", "data-lazy-src", "data-embed-src", "data-video", "data-iframe", "data-href"];
  for (const a of attrs) {
    const v = iframeEl.getAttribute(a);
    if (!v) continue;
    const id = getYouTubeIdFromUrl(v);
    if (id) return { videoId: id };
    if (/^https?:\/\//i.test(v)) return { srcUrl: v };
  }
  const srcdoc = iframeEl.getAttribute("srcdoc");
  if (srcdoc) {
    const id = tryExtractIdFromArbitraryString(srcdoc);
    if (id) return { videoId: id };
    const urls = srcdoc.match(/https?:\/\/[^\s"'<>]+/g);
    if (urls && urls.length) return { srcUrl: urls[0] };
  }
  return null;
}

/*===========Resolve from a <video> or <source>============*/
function resolveFromVideoEl(el) {
  // Try <source> children first
  const sources = el.tagName === "VIDEO" ? Array.from(el.querySelectorAll("source")) : [];
  for (const s of sources) {
    const src = s.getAttribute("src");
    if (src && /^https?:\/\//i.test(src)) return { srcUrl: src };
  }
  // Fallback to video.src or currentSrc
  const direct = el.currentSrc || el.src;
  if (direct && /^https?:\/\//i.test(direct)) return { srcUrl: direct };
  return null;
}

/*===========Resolve from an anchor (YouTube links)============*/
function resolveFromAnchor(a) {
  const href = a.getAttribute("href") || a.getAttribute("data-outbound-url") || "";
  const id = getYouTubeIdFromUrl(href);
  return id ? { videoId: id } : null;
}

/*===========Find best candidate starting from a node============*/
function resolveFromNode(node) {
  if (!node || node.nodeType !== 1) return null;

  // Walk up a few ancestors to catch wrappers
  const chain = [];
  let cur = node;
  for (let i = 0; i < 4 && cur; i++, cur = cur.parentElement) chain.push(cur);

  for (const el of chain) {
    if (el.tagName === "IFRAME") {
      const r = resolveFromIframe(el);
      if (r) return r;
    }
    if (el.tagName === "VIDEO" || el.tagName === "SOURCE") {
      const r = resolveFromVideoEl(el.tagName === "SOURCE" ? el.parentElement : el);
      if (r) return r;
    }
    if (el.tagName === "A") {
      const r = resolveFromAnchor(el);
      if (r) return r;
    }
    // Look for descendants too (common for thumbnails wrapping anchors)
    const a = el.querySelector?.('a[href*="youtube.com/watch"], a[href*="youtu.be/"], a[data-outbound-url*="youtube.com/watch"], a[data-outbound-url*="youtu.be/"]');
    if (a) {
      const r = resolveFromAnchor(a);
      if (r) return r;
    }
    const ifr = el.querySelector?.("iframe");
    if (ifr) {
      const r = resolveFromIframe(ifr);
      if (r) return r;
    }
    const vid = el.querySelector?.("video, source");
    if (vid) {
      const r = resolveFromVideoEl(vid.tagName === "SOURCE" ? vid.parentElement : vid);
      if (r) return r;
    }
  }
  return null;
}

/*===========Message handler (background asks for the right-clicked target)============*/
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type !== "SYM_RESOLVE_CONTEXT_TARGET") return;

  // Prefer the element user right-clicked; else fall back to page-level best guess
  let res = resolveFromNode(SYM_lastContextEl);

  if (!res) {
    // Page-level fallback: look for first reasonable candidate
    const a = document.querySelector('a[href*="youtube.com/watch"], a[href*="youtu.be/"], a[data-outbound-url*="youtube.com/watch"], a[data-outbound-url*="youtu.be/"]');
    if (a) res = resolveFromAnchor(a);
  }
  if (!res) {
    const ifr = document.querySelector("iframe");
    if (ifr) res = resolveFromIframe(ifr);
  }
  if (!res) {
    const v = document.querySelector("video, source");
    if (v) res = resolveFromVideoEl(v.tagName === "SOURCE" ? v.parentElement : v);
  }

  sendResponse(res || null);
  // keep channel open? no async here, so return false
  return false;
});
