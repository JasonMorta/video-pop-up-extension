/* eslint-disable */
/**
 * Smart YouTube Modal Launcher (MV3 content script)
 * ----------------------------------------------------------------------------
 * Scans pages for YouTube videos (iframes + current URL) and plays them in a
 * polished, in-page modal (no new tab/windows). Includes +50px loop-resize,
 * backdrop, and close button. Gracefully handles blocked embeds with a helper.
 */

/*===========Globals============*/
// Purpose: Namespace and basic constants
const EXT_NS = 'SYM'; // short namespace for attributes/logging

/*===========Creates Shadow Root and Root Container============*/
// Purpose: Isolate our UI (styles won’t clash with the host page)
const mount = document.createElement('div');
mount.setAttribute('data-sym-root', '1');
const shadow = mount.attachShadow({ mode: 'open' });
document.documentElement.appendChild(mount);

/*===========Injects Scoped Styles============*/
// Purpose: Visuals for badges, overlay, modal, iframe, and controls
const style = document.createElement('style');
style.textContent = `
  .sym-ui { all: initial; font-family: system-ui, -apple-system, Segoe UI, Roboto, Ubuntu, Cantarell, Arial, 'Noto Sans'; }

  /* Small per-iframe badge */
  .sym-badge {
    position:absolute; top:6px; left:6px;
    padding:6px 10px; background:rgba(0,0,0,0.75); color:#fff;
    font-size:12px; border-radius:999px; cursor:pointer; user-select:none;
    z-index:2147483646; display:inline-flex; align-items:center; gap:6px;
    transition:transform .12s ease, box-shadow .12s ease, background .12s ease;
  }
  .sym-badge:hover { transform: translateY(-1px); box-shadow: 0 6px 16px rgba(0,0,0,0.25); background: rgba(0,0,0,0.85); }
  .sym-badge svg { width:14px; height:14px; display:block; }

  /* Left-center page badge (when current URL has a YouTube video ID) */
  .sym-page-badge {
    position:fixed; left:10px; top:50%; transform: translateY(-50%);
    padding:10px 14px; font-size:13px; border-radius:999px;
    background:#111; color:#fff; cursor:pointer; z-index:2147483646;
    border:1px solid rgba(255,255,255,0.08);
  }
  .sym-page-badge:hover { background:#000; }

  /* Backdrop overlay */
  .sym-overlay {
    position:fixed; inset:0; display:none;
    background: rgba(15, 15, 20, 0.85);
    z-index:2147483647;
  }
  .sym-overlay.sym-open { display:block; }

  /* Modal shell */
  .sym-modal {
    position:fixed; left:50%; top:50%; transform: translate(-50%, -50%);
    background:#0e0e12; border-radius:16px; overflow:hidden;
    box-shadow:0 30px 80px rgba(0,0,0,0.5);
    border:1px solid rgba(255,255,255,0.08);
  }

  /* Embedded YouTube iframe */
  .sym-iframe {
    display:block; width:640px; height:360px; border:none; background:#000;
  }

  /* Controls row */
  .sym-controls {
    display:flex; align-items:center; gap:10px; padding:10px 12px;
    background: linear-gradient(180deg, rgba(255,255,255,0.02), rgba(255,255,255,0));
    border-top:1px solid rgba(255,255,255,0.08);
  }
  .sym-button {
    padding:8px 12px; border-radius:10px; background:#1f1f26; color:#fff; font-size:13px;
    cursor:pointer; border:1px solid rgba(255,255,255,0.08);
    transition: transform .12s ease, background .12s ease, box-shadow .12s ease;
  }
  .sym-button:hover { transform: translateY(-1px); box-shadow:0 8px 22px rgba(0,0,0,0.35); background:#272733; }
  .sym-button.secondary { background:#2c2c36; }
  .sym-spacer { flex:1; opacity:.7; font-size:12px; color:#ddd; }
`;
shadow.appendChild(style);

/*===========Creates Shadow-Root UI Container============*/
// Purpose: Mount point for overlay + modal inside the shadow DOM
const ui = document.createElement('div');
ui.className = 'sym-ui';
shadow.appendChild(ui);

/*===========Lightweight Logger============*/
// Purpose: Safe console logging that won’t break pages without console
function dbg(...args) { try { console.log(`[${EXT_NS}]`, ...args); } catch (_) {} }

/*===========Utility: Parse YouTube Video ID============*/
// Purpose: Extracts ID from watch?v=, /embed/, /shorts/, youtu.be/<id>, or raw strings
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
      if (url.pathname === '/watch') {
        const id = url.searchParams.get('v');
        return id && id.length >= 8 ? id : null;
      }
      const embedMatch = url.pathname.match(/\/embed\/([A-Za-z0-9_\-]{8,})/);
      if (embedMatch) return embedMatch[1];

      const shortsMatch = url.pathname.match(/\/shorts\/([A-Za-z0-9_\-]{8,})/);
      if (shortsMatch) return shortsMatch[1];
    }

    // protocol-relative embed within a string
    const protocolRelEmbed = urlString.match(/\/\/(?:www\.)?youtube\.com\/embed\/([A-Za-z0-9_\-]{8,})/);
    if (protocolRelEmbed) return protocolRelEmbed[1];

    return null;
  } catch {
    // loose fallback if urlString isn't a valid URL
    const loose = (urlString || '').match(/(?:v=|\/embed\/|\/shorts\/)([A-Za-z0-9_\-]{8,})/);
    return loose ? loose[1] : null;
  }
}

/*===========Utility: Build Embed URL============*/
// Purpose: Returns a clean embed URL; nocookie helps with consent, not with owner/region locks
function buildEmbedUrl(videoId) {
  const origin = encodeURIComponent(location.origin);
  return `https://www.youtube-nocookie.com/embed/${videoId}?autoplay=1&rel=0&modestbranding=1&enablejsapi=1&origin=${origin}&playsinline=1`;
}

/*===========Utility: Mark Our Own Modal Iframe============*/
// Purpose: So the scanner doesn’t attach a badge to the modal’s iframe
function markAsExtensionIframe(iframe) {
  iframe.setAttribute(`data-${EXT_NS.toLowerCase()}-modal-iframe`, '1');
}

/*===========Utility: Ensure Parent is Positioned============*/
// Purpose: Lets us absolutely-position the small badge at top-left of the iframe
function ensureParentPositioned(el) {
  const parent = el.parentElement;
  if (!parent) return null;
  const computed = window.getComputedStyle(parent);
  if (computed.position === 'static') parent.style.position = 'relative';
  return parent;
}

/*===========Creates Modal and Handles Video Playback============*/
// Purpose: Builds overlay, modal, iframe, controls; supports +50px loop-resize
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
  // Note: no sandbox attribute; YouTube manages its own headers. Add if you need extra isolation.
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

  overlay.addEventListener('click', (e) => { if (e.target === overlay) closeModal(); });
  btnClose.addEventListener('click', closeModal);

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

  window.addEventListener('resize', () => {
    const maxW = Math.floor(window.innerWidth * 0.95);
    const maxH = Math.floor(window.innerHeight * 0.85);
    modalWidth = Math.min(modalWidth, maxW);
    modalHeight = Math.min(modalHeight, maxH);
    applyModalSize();
  });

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

  // Friendly fallback in case the video cannot be embedded here
  const timer = setTimeout(() => {
    if (!iframe.dataset.symShownFallback) {
      iframe.dataset.symShownFallback = '1';
      const msg = document.createElement('div');
      msg.style.cssText = 'position:absolute;inset:auto 12px 52px 12px;padding:10px 12px;border-radius:10px;background:#1f1f26;color:#fff;font-size:13px;border:1px solid rgba(255,255,255,0.1);';
      msg.innerHTML = `
        The player didn’t load. This video may be blocked from embedding here.<br/>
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

/*===========Router: Always Use the In-Page Modal============*/
// Purpose: Single entry point; keeps callers simple and consistent
function playVideoById(videoId) {
  openModalWithVideoId(videoId);
}

/*===========Creates a Tiny Play Icon (SVG)============*/
// Purpose: Visual icon for badges
function playIcon() {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.innerHTML = `<path fill="currentColor" d="M8 5v14l11-7z"/>`;
  return svg;
}

/*===========Attaches a “Play” Badge to an Iframe============*/
// Purpose: Places a clickable badge at the top-left of each detected YouTube iframe
function attachBadgeToIframe(iframeEl, videoId) {
  const parent = ensureParentPositioned(iframeEl);
  if (!parent) return;

  const badge = document.createElement('div');
  badge.className = 'sym-badge';
  badge.title = 'Play this video';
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
// Purpose: Finds iframes (excluding our modal iframe), extracts IDs, and attaches badges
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

/*===========Adds a Left-Center Badge When Current URL Has a YouTube ID============*/
// Purpose: Lets user open the video found in the page URL (e.g., watch/shorts)
function addLeftCenterLabelIfUrlHasYouTubeId() {
  const id = getYouTubeIdFromUrl(location.href);
  if (!id) return;

  const badge = document.createElement('div');
  badge.className = 'sym-page-badge';
  badge.textContent = 'Play current video';
  badge.addEventListener('click', () => playVideoById(id));
  ui.appendChild(badge);
}

/*===========Initializes the Extension============*/
// Purpose: Sets up badges, scans iframes, and observes for dynamically-added iframes
function init() {
  try {
    addLeftCenterLabelIfUrlHasYouTubeId();
    scanAndLabelIframes();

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
