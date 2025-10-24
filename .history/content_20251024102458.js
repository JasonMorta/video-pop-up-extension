/* eslint-disable */

/**
 * Smart YouTube Modal Launcher (MV3 content script)
 * ============================================================================
 * WHAT THIS FILE DOES
 * - Scans the page for iframes and detects YouTube video IDs.
 * - Adds a left-center label on pages whose URL contains a YouTube video ID.
 * - Adds a small "Play" badge to each detected YouTube iframe (excluding our modal).
 * - Provides a sleek modal player with dark backdrop, close button, and +50px loop-resize.
 * - Uses a router: call playVideoById(videoId). On youtube.com => popup window; elsewhere => modal.
 *
 * IMPORTANT
 * - YouTube pages block self-embedded players (results in Error 15). The router avoids that by using a popup on youtube.com.
 * - Shadow DOM is used for our UI container; per-iframe badges are injected into the page DOM for exact positioning.
 */

/*=============================================================================
= Globals
=============================================================================*/
const EXT_NS = 'SYM'; // short namespace for attributes/logging

/*===========Creates Shadow Root and Root Container for UI (keeps styles isolated)============*/
const mount = document.createElement('div');
mount.setAttribute('data-sym-root', '1');
const shadow = mount.attachShadow({ mode: 'open' });
document.documentElement.appendChild(mount);

/*===========Injects Scoped Styles for Modal, Backdrop, Buttons, and Page Badge============*/
const style = document.createElement('style');
style.textContent = `
  .sym-ui { all: initial; font-family: system-ui, -apple-system, Segoe UI, Roboto, Ubuntu, Cantarell, Arial, 'Noto Sans'; }

  /* Small per-iframe badge */
  .sym-badge {
    position: absolute; top: 6px; left: 6px;
    padding: 6px 10px; background: rgba(0,0,0,0.75); color: #fff;
    font-size: 12px; border-radius: 999px; cursor: pointer; user-select: none;
    z-index: 2147483646; transition: transform .12s ease, box-shadow .12s ease, background .12s ease;
    display: inline-flex; align-items: center; gap: 6px;
  }
  .sym-badge:hover { transform: translateY(-1px); box-shadow: 0 6px 16px rgba(0,0,0,0.25); background: rgba(0,0,0,0.85); }
  .sym-badge svg { width: 14px; height: 14px; display: block; }

  /* Left-center page badge (for any page URL containing a YouTube video ID) */
  .sym-page-badge {
    position: fixed; left: 10px; top: 50%; transform: translateY(-50%);
    padding: 10px 14px; font-size: 13px; border-radius: 999px;
    background: #111; color: #fff; cursor: pointer; z-index: 2147483646;
    border: 1px solid rgba(255,255,255,0.08);
  }
  .sym-page-badge:hover { background: #000; }

  /* Backdrop overlay for the modal */
  .sym-overlay {
    position: fixed; inset: 0;
    background: rgba(15, 15, 20, 0.85);
    z-index: 2147483647;
    display: none;
  }
  .sym-overlay.sym-open { display: block; }

  /* Modal shell */
  .sym-modal {
    position: fixed; left: 50%; top: 50%; transform: translate(-50%, -50%);
    background: #0e0e12; border-radius: 16px; overflow: hidden;
    box-shadow: 0 30px 80px rgba(0,0,0,0.5);
    border: 1px solid rgba(255,255,255,0.08);
  }

  /* Embedded video iframe within modal */
  .sym-iframe {
    display: block; width: 640px; height: 360px; border: none; background: #000;
  }

  /* Controls row at the bottom of the modal */
  .sym-controls {
    display: flex; align-items: center; gap: 10px;
    padding: 10px 12px;
    background: linear-gradient(180deg, rgba(255,255,255,0.02), rgba(255,255,255,0));
    border-top: 1px solid rgba(255,255,255,0.08);
  }
  .sym-button {
    padding: 8px 12px; border-radius: 10px; background: #1f1f26; color: #fff; font-size: 13px;
    cursor: pointer; border: 1px solid rgba(255,255,255,0.08);
    transition: transform .12s ease, background .12s ease, box-shadow .12s ease;
  }
  .sym-button:hover { transform: translateY(-1px); box-shadow: 0 8px 22px rgba(0,0,0,0.35); background: #272733; }
  .sym-button.secondary { background: #2c2c36; }
  .sym-spacer { flex: 1; opacity: .7; font-size: 12px; color: #ddd; }
`;
shadow.appendChild(style);

/*===========Creates a Shadow-Root UI Container============*/
const ui = document.createElement('div');
ui.className = 'sym-ui';
shadow.appendChild(ui);

/*===========Lightweight Logger (won’t break pages without console)============*/
function dbg(...args) { try { console.log(`[${EXT_NS}]`, ...args); } catch (_) {} }

/*===========Utility: Returns YouTube Video ID from many URL shapes============*/
function getYouTubeIdFromUrl(urlString) {
  try {
    const url = new URL(urlString, location.href);

    // youtu.be/<id>
    if (/^(www\.)?youtu\.be$/.test(url.hostname)) {
      const id = url.pathname.split('/')[1];
      return id && id.length >= 8 ? id : null;
    }

    // *.youtube.com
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

    // Fallback: protocol-relative embed in a string
    const protocolRelEmbed = urlString.match(/\/\/(?:www\.)?youtube\.com\/embed\/([A-Za-z0-9_\-]{8,})/);
    if (protocolRelEmbed) return protocolRelEmbed[1];

    return null;
  } catch {
    // If urlString wasn’t a valid URL, try a very loose match
    const loose = (urlString || '').match(/(?:v=|\/embed\/|\/shorts\/)([A-Za-z0-9_\-]{8,})/);
    return loose ? loose[1] : null;
  }
}

/*===========Utility: Builds a Clean Embed URL with JS API + Origin============*/
function buildEmbedUrl(videoId) {
  const origin = encodeURIComponent(location.origin);
  // nocookie can help with consent setups; it doesn’t bypass owner/region restrictions.
  return `https://www.youtube-nocookie.com/embed/${videoId}?autoplay=1&rel=0&modestbranding=1&enablejsapi=1&origin=${origin}&playsinline=1`;
}

/*===========Utility: Marks Our Own Modal Iframe So Scans Skip It============*/
function markAsExtensionIframe(iframe) {
  iframe.setAttribute(`data-${EXT_NS.toLowerCase()}-modal-iframe`, '1');
}

/*===========Utility: Ensures an Element’s Parent Is Positioned for Badge Placement============*/
function ensureParentPositioned(el) {
  const parent = el.parentElement;
  if (!parent) return null;
  const computed = window.getComputedStyle(parent);
  if (computed.position === 'static') parent.style.position = 'relative';
  return parent;
}

/*===========Creates Modal and Handles Video Playback============*/
// Explanation: Builds the overlay, modal, iframe and control buttons (+50px resize, close).
let overlay, modal, iframe, controlsRow, btnResize, btnClose, sizeLabel;
let modalWidth = 640;
let modalHeight = 360;

function createModalUi() {
  overlay = document.createElement('div');
  overlay.className = 'sym-overlay';

  modal = document.createElement('div');
  modal.className = 'sym-modal';

  iframe = document.createElement('iframe');
  iframe.className = 'sym-iframe';
  iframe.setAttribute('allow', 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share');
  iframe.setAttribute('referrerpolicy', 'origin');
  iframe.setAttribute('allowfullscreen', 'true');
  markAsExtensionIframe(iframe);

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

  // Close when backdrop clicked (not when clicking inside modal)
  overlay.addEventListener('click', (e) => { if (e.target === overlay) closeModal(); });
  btnClose.addEventListener('click', closeModal);

  // Resize button: +50px each click; loop to small when hitting viewport max
  btnResize.addEventListener('click', () => {
    const maxW = Math.floor(window.innerWidth * 0.95);
    const maxH = Math.floor(window.innerHeight * 0.85);

    modalWidth += 50;
    modalHeight = Math.round(modalWidth * (9 / 16)); // keep 16:9

    if (modalWidth > maxW || modalHeight > maxH) {
      modalWidth = 320;
      modalHeight = 180;
    }
    applyModalSize();
  });

  // Keep modal sized to viewport
  window.addEventListener('resize', () => {
    const maxW = Math.floor(window.innerWidth * 0.95);
    const maxH = Math.floor(window.innerHeight * 0.85);
    modalWidth = Math.min(modalWidth, maxW);
    modalHeight = Math.min(modalHeight, maxH);
    applyModalSize();
  });

  // Escape to close
  document.addEventListener('keydown', (e) => {
    if (overlay && overlay.classList.contains('sym-open') && e.key === 'Escape') closeModal();
  });

  applyModalSize();
}

function applyModalSize() {
  if (!iframe) return;
  iframe.style.width = `${modalWidth}px`;
  iframe.style.height = `${modalHeight}px`;
  if (sizeLabel) sizeLabel.textContent = `${modalWidth} x ${modalHeight}`;
}

function openModalWithVideoId(videoId) {
  if (!overlay) createModalUi();
  iframe.src = buildEmbedUrl(videoId);
  overlay.classList.add('sym-open');

  // Fallback helper UI if the player refuses to load (not common off-youtube.com)
  const timer = setTimeout(() => {
    if (!iframe.dataset.symShownFallback) {
      iframe.dataset.symShownFallback = '1';
      const msg = document.createElement('div');
      msg.style.cssText = 'position:absolute;inset:auto 12px 52px 12px;padding:10px 12px;border-radius:10px;background:#1f1f26;color:#fff;font-size:13px;border:1px solid rgba(255,255,255,0.1);';
      msg.innerHTML = `
        This video may be blocked from embedding here.<br/>
        <a href="https://www.youtube.com/watch?v=${videoId}" target="_blank" rel="noopener" style="display:inline-block;margin-top:6px;padding:6px 10px;background:#2c2c36;border-radius:8px;color:#fff;text-decoration:none;">Open on YouTube</a>
      `;
      modal.appendChild(msg);
    }
  }, 1500);

  iframe.addEventListener('load', () => clearTimeout(timer), { once: true });
}

function closeModal() {
  if (!overlay) return;
  overlay.classList.remove('sym-open');
  iframe.src = 'about:blank';
}

/*===========Router: Decides Between Modal (non-YouTube) or Popup (YouTube pages)============*/
// Explanation: Always call playVideoById(videoId) from badges or page label.
function playVideoById(videoId) {
  const isYouTube = /:\/\/(www\.)?youtube\.com/.test(location.href);
  if (isYouTube) {
    // Avoid Error 15 by using a popup window on youtube.com
    const popupUrl = `https://www.youtube.com/embed/${videoId}?autoplay=1&rel=0&modestbranding=1`;
    window.open(popupUrl, '_blank', 'width=800,height=450,noopener,noreferrer');
    return;
  }
  openModalWithVideoId(videoId);
}

/*===========Creates a Tiny Play Icon (SVG) for Badges============*/
function playIcon() {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.innerHTML = `<path fill="currentColor" d="M8 5v14l11-7z"/>`;
  return svg;
}

/*===========Attaches a "Play" Badge to an Iframe (top-left)============*/
// Explanation: Ensures parent is positioned; clicking the badge plays that iframe’s video ID.
function attachBadgeToIframe(iframeEl, videoId) {
  const parent = ensureParentPositioned(iframeEl);
  if (!parent) return;

  // Build badge element (in page DOM for precise positioning)
  const badge = document.createElement('div');
  badge.className = 'sym-badge';
  badge.title = 'Play this video in modal';
  badge.appendChild(playIcon());
  const label = document.createElement('span');
  label.textContent = 'Play';
  badge.appendChild(label);

  badge.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    playVideoById(videoId);
  });

  parent.appendChild(badge);
}

/*===========Scans the Page for YouTube Iframes and Labels Them============*/
function scanAndLabelIframes() {
  const selector = `iframe:not([data-${EXT_NS.toLowerCase()}-modal-iframe])`;
  const iframes = Array.from(document.querySelectorAll(selector));
  for (const f of iframes) {
    const raw = f.getAttribute('src') || f.getAttribute('data-src') || '';
    const id = getYouTubeIdFromUrl(raw);
    if (!id) continue;
    attachBadgeToIframe(f, id);
  }
}

/*===========Adds a Left-Center Badge if the Current Page URL Has a YouTube Video ID============*/
// Explanation: Works on any site. On youtube.com it will open a popup; elsewhere it opens our modal.
function addLeftCenterLabelIfUrlHasYouTubeId() {
  const id = getYouTubeIdFromUrl(location.href);
  if (!id) return;

  const badge = document.createElement('div');
  badge.className = 'sym-page-badge';
  badge.textContent = 'Play current video';
  badge.addEventListener('click', () => playVideoById(id));
  ui.appendChild(badge);
}

/*===========Initializes the Extension: labels, scanning, and dynamic iframe detection============*/
function init() {
  try {
    addLeftCenterLabelIfUrlHasYouTubeId();
    scanAndLabelIframes();

    // Watch for dynamically added iframes (SPA pages, lazy loads)
    const mo = new MutationObserver((mutations) => {
      let found = false;
      for (const m of mutations) {
        for (const node of m.addedNodes || []) {
          if (node.nodeType !== 1) continue;
          if (node.tagName === 'IFRAME') found = true;
          else if (node.querySelector && node.querySelector('iframe')) found = true;
        }
      }
      if (found) scanAndLabelIframes();
    });
    mo.observe(document.documentElement, { childList: true, subtree: true });
  } catch (err) {
    dbg('init-error', err);
  }
}

init();
