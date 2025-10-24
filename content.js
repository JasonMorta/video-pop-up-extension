/* eslint-disable */

/**
 * Smart YouTube Modal Launcher (MV3 content script)
 * -------------------------------------------------
 * WHAT THIS DOES
 * - Scans the page for <iframe> elements and tries to extract a YouTube video ID.
 * - On YouTube pages (watch/shorts/share links), adds a left-center label that opens a modal player.
 * - For each iframe found (excluding the extension’s own modal iframe), adds a top-left label that opens
 *   a modal using that iframe’s YouTube video ID.
 * - Provides a sleek, resizable (by +50px steps) modal with dark translucent backdrop and close button.
 *
 * IMPORTANT:
 * - We use a Shadow DOM for all extension UI to avoid page CSS conflicts.
 * - We never wrap iframes (to avoid layout breaking), but we may set parent position:relative if needed
 *   to anchor the small top-left badge; this is minimal and safe in typical layouts.
 *
 * TAGS / QUICK NAV:
 * [TAG: Boot]               — Bootstrapping + Shadow DOM setup
 * [TAG: Style]              — Styles scoped to shadow root
 * [TAG: Utils]              — Helpers (ID parsing, label creation, etc.)
 * [TAG: Modal]              — Modal creation, open/close, resizing logic
 * [TAG: ScanIframes]        — Scan page iframes and attach badges
 * [TAG: YouTubePageLabel]   — Add left-center label on YouTube watch pages
 * [TAG: Init]               — Initialize everything
 */

//=================== [TAG: Boot] Shadow Root & UI Host ===================//
const EXT_NS = 'SYM'; // short namespace for logs and attributes

// Create a root mount with shadow DOM so our CSS doesn’t collide with the page
const mount = document.createElement('div');
mount.setAttribute('data-sym-root', '1');
const shadow = mount.attachShadow({ mode: 'open' });
document.documentElement.appendChild(mount);

//=================== [TAG: Style] Scoped CSS in Shadow ===================//
const style = document.createElement('style');
style.textContent = `
  /* Base layout */
  .sym-ui { all: initial; font-family: system-ui, -apple-system, Segoe UI, Roboto, Ubuntu, Cantarell, 'Helvetica Neue', Arial, 'Noto Sans', 'Apple Color Emoji', 'Segoe UI Emoji'; }

  /* Small badges (labels) */
  .sym-badge {
    position: absolute;
    top: 6px;
    left: 6px;
    padding: 6px 10px;
    background: rgba(0,0,0,0.75);
    color: #fff;
    font-size: 12px;
    border-radius: 999px;
    cursor: pointer;
    user-select: none;
    z-index: 2147483646; /* below modal overlay (which uses 2147483647) */
    transition: transform 120ms ease, box-shadow 120ms ease, background 120ms ease;
    display: inline-flex; align-items: center; gap: 6px;
  }
  .sym-badge:hover {
    transform: translateY(-1px);
    box-shadow: 0 6px 16px rgba(0,0,0,0.25);
    background: rgba(0,0,0,0.85);
  }
  .sym-badge svg { width: 14px; height: 14px; display: block; }

  /* Left-center page badge (YouTube pages) */
  .sym-page-badge {
    position: fixed;
    left: 10px;
    top: 50%;
    transform: translateY(-50%);
    padding: 10px 14px;
    font-size: 13px;
    border-radius: 999px;
    background: #111;
    color: white;
    z-index: 2147483646;
    cursor: pointer;
  }
  .sym-page-badge:hover { background: #000; }

  /* Modal overlay */
  .sym-overlay {
    position: fixed;
    inset: 0;
    background: rgba(15, 15, 20, 0.85);
    z-index: 2147483647;
    display: none; /* toggled on open */
  }
  .sym-overlay.sym-open { display: block; }

  /* Modal frame wrapper */
  .sym-modal {
    position: fixed;
    left: 50%;
    top: 50%;
    transform: translate(-50%,-50%);
    background: #0e0e12;
    border-radius: 16px;
    overflow: hidden;
    box-shadow: 0 30px 80px rgba(0,0,0,0.5);
    border: 1px solid rgba(255,255,255,0.08);
  }

  /* Video iframe */
  .sym-iframe {
    display: block;
    width: 640px;   /* default */
    height: 360px;  /* default */
    border: none;
    background: #000;
  }

  /* Controls row */
  .sym-controls {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 10px 12px;
    background: linear-gradient(180deg, rgba(255,255,255,0.02), rgba(255,255,255,0.0));
    border-top: 1px solid rgba(255,255,255,0.08);
  }
  .sym-button {
    padding: 8px 12px;
    border-radius: 10px;
    background: #1f1f26;
    color: #fff;
    font-size: 13px;
    cursor: pointer;
    border: 1px solid rgba(255,255,255,0.08);
    transition: transform 120ms ease, background 120ms ease, box-shadow 120ms ease;
  }
  .sym-button:hover {
    transform: translateY(-1px);
    box-shadow: 0 8px 22px rgba(0,0,0,0.35);
    background: #272733;
  }
  .sym-button.secondary { background: #2c2c36; }
  .sym-spacer { flex: 1; opacity: 0.7; font-size: 12px; color: #ddd; }

  /* Utility hide */
  .sym-hide { display: none !important; }
`;
shadow.appendChild(style);

// Root UI container in shadow
const ui = document.createElement('div');
ui.className = 'sym-ui';
shadow.appendChild(ui);

//=================== [TAG: Utils] Helper Functions ===================//

/** Create an inline SVG play icon for badges */
function playIcon() {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.innerHTML = `<path fill="currentColor" d="M8 5v14l11-7z"/>`;
  return svg;
}

/** Try to extract a YouTube video ID from any URL (watch/embed/shorts/youtu.be) */
function getYouTubeIdFromUrl(urlString) {
  try {
    const url = new URL(urlString, location.href);

    // youtu.be/<id>
    if (/^(www\.)?youtu\.be$/.test(url.hostname)) {
      const id = url.pathname.split('/')[1];
      return id && id.length >= 8 ? id : null;
    }

    // youtube.com
    if (/youtube\.com$/.test(url.hostname)) {
      // watch?v=ID
      if (url.pathname === '/watch') {
        const id = url.searchParams.get('v');
        return id && id.length >= 8 ? id : null;
      }
      // /embed/ID
      const embedMatch = url.pathname.match(/\/embed\/([A-Za-z0-9_\-]{8,})/);
      if (embedMatch) return embedMatch[1];

      // /shorts/ID
      const shortsMatch = url.pathname.match(/\/shorts\/([A-Za-z0-9_\-]{8,})/);
      if (shortsMatch) return shortsMatch[1];
    }

    // Some pages use src like //www.youtube.com/embed/ID (protocol-relative)
    const protocolRelEmbed = urlString.match(/\/\/(?:www\.)?youtube\.com\/embed\/([A-Za-z0-9_\-]{8,})/);
    if (protocolRelEmbed) return protocolRelEmbed[1];

    return null;
  } catch {
    return null;
  }
}

/** Build a YouTube embed URL given a video ID */
function buildEmbedUrl(videoId) {
  // autoplay + modestbranding + rel=0 for cleaner experience
  return `https://www.youtube.com/embed/${videoId}?autoplay=1&rel=0&modestbranding=1`;
}

/** Safely mark our own modal iframe so scans exclude it */
function markAsExtensionIframe(iframe) {
  iframe.setAttribute(`data-${EXT_NS.toLowerCase()}-modal-iframe`, '1');
}

/** Ensure an element’s parent can anchor an absolutely-positioned badge */
function ensureParentPositioned(el) {
  const parent = el.parentElement;
  if (!parent) return null;
  const computed = window.getComputedStyle(parent);
  if (computed.position === 'static') {
    parent.style.position = 'relative';
  }
  return parent;
}

/** Conservative log helper */
function dbg(...args) {
  try { console.log(`[${EXT_NS}]`, ...args); } catch (_) {}
}

//=================== [TAG: Modal] Modal + Controls ===================//

let overlay, modal, iframe, controlsRow, btnResize, btnClose, sizeLabel;
let modalWidth = 640;
let modalHeight = 360;

function createModalUi() {
  // Overlay
  overlay = document.createElement('div');
  overlay.className = 'sym-overlay';

  // Modal wrapper
  modal = document.createElement('div');
  modal.className = 'sym-modal';

  // Video iframe
  iframe = document.createElement('iframe');
  iframe.className = 'sym-iframe';
  iframe.setAttribute('allow', 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share');
  iframe.setAttribute('referrerpolicy', 'origin');
  iframe.setAttribute('allowfullscreen', 'true');
  markAsExtensionIframe(iframe);

  // Controls
  controlsRow = document.createElement('div');
  controlsRow.className = 'sym-controls';

  btnResize = document.createElement('button');
  btnResize.className = 'sym-button';
  btnResize.textContent = '+ 50px';

  sizeLabel = document.createElement('div');
  sizeLabel.className = 'sym-spacer';
  sizeLabel.textContent = `${modalWidth} x ${modalHeight}`;

  btnClose = document.createElement('button');
  btnClose.className = 'sym-button secondary';
  btnClose.textContent = 'Close';

  controlsRow.appendChild(btnResize);
  controlsRow.appendChild(sizeLabel);
  controlsRow.appendChild(btnClose);

  modal.appendChild(iframe);
  modal.appendChild(controlsRow);
  overlay.appendChild(modal);
  ui.appendChild(overlay);

  // Close handlers
  overlay.addEventListener('click', (e) => {
    // Only close when backdrop is clicked, not the modal content
    if (e.target === overlay) closeModal();
  });
  btnClose.addEventListener('click', closeModal);

  // Resize step handler
  btnResize.addEventListener('click', () => {
    // Increase by 50px, loop back when exceeding viewport width constraint
    const maxW = Math.floor(window.innerWidth * 0.95);
    const maxH = Math.floor(window.innerHeight * 0.85);

    modalWidth += 50;
    modalHeight = Math.round(modalWidth * (9 / 16)); // maintain 16:9 aspect by default

    if (modalWidth > maxW || modalHeight > maxH) {
      modalWidth = 320;
      modalHeight = 180;
    }
    applyModalSize();
  });

  // Keep modal centered + clamp to window on resize
  window.addEventListener('resize', () => {
    const maxW = Math.floor(window.innerWidth * 0.95);
    const maxH = Math.floor(window.innerHeight * 0.85);
    modalWidth = Math.min(modalWidth, maxW);
    modalHeight = Math.min(modalHeight, maxH);
    applyModalSize();
  });

  applyModalSize();
}

function applyModalSize() {
  iframe.style.width = `${modalWidth}px`;
  iframe.style.height = `${modalHeight}px`;
  sizeLabel.textContent = `${modalWidth} x ${modalHeight}`;
}

function openModalWithVideoId(videoId) {
  if (!overlay) createModalUi();
  const url = buildEmbedUrl(videoId);
  iframe.src = url;
  overlay.classList.add('sym-open');
}

function closeModal() {
  if (!overlay) return;
  overlay.classList.remove('sym-open');
  iframe.src = 'about:blank';
}

//=================== [TAG: ScanIframes] Iframe Scanner + Badges ===================//

function attachBadgeToIframe(iframeEl, videoId) {
  const parent = ensureParentPositioned(iframeEl);
  if (!parent) return;

  const badge = document.createElement('div');
  badge.className = 'sym-badge';
  badge.title = 'Play this video in modal';
  badge.innerHTML = '';
  badge.appendChild(playIcon());
  const txt = document.createElement('span');
  txt.textContent = 'Play';
  badge.appendChild(txt);

  // Badge click opens modal
  badge.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (videoId) openModalWithVideoId(videoId);
  });

  // Mount badge into shadow root but visually on top of the parent by using absolute inside the parent (shadow can’t place inside parent).
  // So we append a lightweight anchor element into the page DOM itself to hold position.
  // Safer approach: append the badge into shadow, then “teleport” it into the page using an overlay? This is overkill.
  // Simpler: append badge directly into page DOM (NOT shadow) to keep it anchored; style is still fine (we used minimal CSS footprint).
  // To preserve isolation, we’ll clone a minimal inline style for the badge here.

  // --- Inline copy with minimal style (so it looks the same even outside shadow) ---
  const liveBadge = badge.cloneNode(true);
  liveBadge.style.position = 'absolute';
  liveBadge.style.top = '6px';
  liveBadge.style.left = '6px';
  liveBadge.style.padding = '6px 10px';
  liveBadge.style.background = 'rgba(0,0,0,0.75)';
  liveBadge.style.color = '#fff';
  liveBadge.style.fontSize = '12px';
  liveBadge.style.borderRadius = '999px';
  liveBadge.style.cursor = 'pointer';
  liveBadge.style.userSelect = 'none';
  liveBadge.style.zIndex = '2147483646';

  // Rebind click for the cloned badge
  liveBadge.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    openModalWithVideoId(videoId);
  });

  parent.appendChild(liveBadge);
}

function scanAndLabelIframes() {
  // Exclude our modal iframe
  const selector = `iframe:not([data-${EXT_NS.toLowerCase()}-modal-iframe])`;
  const iframes = Array.from(document.querySelectorAll(selector));

  for (const f of iframes) {
    // Some iframes are lazy-loaded: use src, data-src, srcdoc fallback
    const raw = f.getAttribute('src') || f.getAttribute('data-src') || '';
    const id = getYouTubeIdFromUrl(raw);
    if (!id) continue;

    // Attach small “Play” badge at the top-left of this iframe
    attachBadgeToIframe(f, id);
  }
}

//=================== [TAG: YouTubePageLabel] Current Page (YouTube) ===================//

function addLeftCenterLabelIfYouTubePage() {
  const currentUrl = location.href;
  const videoId = getYouTubeIdFromUrl(currentUrl);
  if (!videoId) return;

  const badge = document.createElement('div');
  badge.className = 'sym-page-badge';
  badge.textContent = 'Play current video';
  badge.addEventListener('click', () => openModalWithVideoId(videoId));
  ui.appendChild(badge);
}

//=================== [TAG: Init] ===================//

function init() {
  try {
    addLeftCenterLabelIfYouTubePage();
    scanAndLabelIframes();

    // Observe DOM for dynamically added iframes (e.g., SPA sites)
    const mo = new MutationObserver((mutations) => {
      let foundNewIframe = false;
      for (const m of mutations) {
        for (const node of m.addedNodes || []) {
          if (node.nodeType === 1) {
            if (node.tagName === 'IFRAME') foundNewIframe = true;
            if (node.querySelector && node.querySelector('iframe')) foundNewIframe = true;
          }
        }
      }
      if (foundNewIframe) {
        // Re-scan newly added iframes
        scanAndLabelIframes();
      }
    });
    mo.observe(document.documentElement, { childList: true, subtree: true });
  } catch (e) {
    dbg('init-error', e);
  }
}

init();
