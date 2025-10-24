/* eslint-disable */
/**
 * Smart YouTube Modal Launcher
 * --------------------------------------------------------------------------
 * Scans the page for YouTube iframes and creates clickable labels to play them
 * in a polished pop-up modal on the same page.
 * - Supports embedded iframes and YouTube page URLs.
 * - Modal includes a dark backdrop, close button, and +50px looping resize.
 * - All UI is styled via Shadow DOM for isolation.
 */

/*===========Globals============*/
const EXT_NS = 'SYM'; // short namespace for logging

/*===========Creates Shadow Root and Root Container============*/
const mount = document.createElement('div');
mount.setAttribute('data-sym-root', '1');
const shadow = mount.attachShadow({ mode: 'open' });
document.documentElement.appendChild(mount);

/*===========Injects Scoped Styles============*/
const style = document.createElement('style');
style.textContent = `
  .sym-ui { all: initial; font-family: system-ui, -apple-system, Segoe UI, Roboto, Ubuntu, Cantarell, Arial, 'Noto Sans'; }

  /* Small play badge */
  .sym-badge {
    position:absolute;top:6px;left:6px;padding:6px 10px;
    background:rgba(0,0,0,0.75);color:#fff;font-size:12px;border-radius:999px;
    cursor:pointer;user-select:none;z-index:2147483646;
    display:inline-flex;align-items:center;gap:6px;
    transition:transform .12s ease,box-shadow .12s ease,background .12s ease;
  }
  .sym-badge:hover{transform:translateY(-1px);box-shadow:0 6px 16px rgba(0,0,0,0.25);background:rgba(0,0,0,0.85);}
  .sym-badge svg{width:14px;height:14px;display:block;}

  /* Left-center page badge (YouTube URLs) */
  .sym-page-badge{
    position:fixed;left:10px;top:50%;transform:translateY(-50%);
    padding:10px 14px;font-size:13px;border-radius:999px;
    background:#111;color:#fff;cursor:pointer;z-index:2147483646;
    border:1px solid rgba(255,255,255,0.08);
  }
  .sym-page-badge:hover{background:#000;}

  /* Modal overlay */
  .sym-overlay{
    position:fixed;inset:0;display:none;background:rgba(15,15,20,0.85);z-index:2147483647;
  }
  .sym-overlay.sym-open{display:block;}

  /* Modal container */
  .sym-modal{
    position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);
    background:#0e0e12;border-radius:16px;overflow:hidden;
    box-shadow:0 30px 80px rgba(0,0,0,0.5);
    border:1px solid rgba(255,255,255,0.08);
  }

  /* Embedded iframe */
  .sym-iframe{
    display:block;width:640px;height:360px;border:none;background:#000;
  }

  /* Controls at bottom */
  .sym-controls{
    display:flex;align-items:center;gap:10px;padding:10px 12px;
    background:linear-gradient(180deg,rgba(255,255,255,0.02),rgba(255,255,255,0));
    border-top:1px solid rgba(255,255,255,0.08);
  }
  .sym-button{
    padding:8px 12px;border-radius:10px;background:#1f1f26;color:#fff;font-size:13px;
    cursor:pointer;border:1px solid rgba(255,255,255,0.08);
    transition:transform .12s ease,background .12s ease,box-shadow .12s ease;
  }
  .sym-button:hover{transform:translateY(-1px);box-shadow:0 8px 22px rgba(0,0,0,0.35);background:#272733;}
  .sym-button.secondary{background:#2c2c36;}
  .sym-spacer{flex:1;opacity:.7;font-size:12px;color:#ddd;}
`;
shadow.appendChild(style);

/*===========Creates Shadow-Root UI Container============*/
const ui = document.createElement('div');
ui.className = 'sym-ui';
shadow.appendChild(ui);

/*===========Helper Functions============*/

// Returns a YouTube video ID from various URL forms
function getYouTubeIdFromUrl(urlString) {
  try {
    const url = new URL(urlString, location.href);
    if (/^(www\.)?youtu\.be$/.test(url.hostname)) {
      const id = url.pathname.split('/')[1];
      return id && id.length >= 8 ? id : null;
    }
    if (/youtube\.com$/.test(url.hostname)) {
      if (url.pathname === '/watch') {
        const id = url.searchParams.get('v');
        return id && id.length >= 8 ? id : null;
      }
      const match = url.pathname.match(/\/(?:embed|shorts)\/([A-Za-z0-9_\-]{8,})/);
      if (match) return match[1];
    }
    const loose = (urlString || '').match(/(?:v=|\/embed\/|\/shorts\/)([A-Za-z0-9_\-]{8,})/);
    return loose ? loose[1] : null;
  } catch {
    return null;
  }
}

// Build embed URL
function buildEmbedUrl(videoId) {
  const origin = encodeURIComponent(location.origin);
  return `https://www.youtube-nocookie.com/embed/${videoId}?autoplay=1&rel=0&modestbranding=1&enablejsapi=1&origin=${origin}&playsinline=1`;
}

// Creates a small SVG play icon
function playIcon() {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.innerHTML = `<path fill="currentColor" d="M8 5v14l11-7z"/>`;
  return svg;
}

/*===========Creates Modal and Handles Video Playback============*/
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
  iframe.setAttribute(`data-${EXT_NS.toLowerCase()}-modal-iframe`, '1');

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
    modalHeight = Math.round(modalWidth * (9 / 16));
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
    if (overlay.classList.contains('sym-open') && e.key === 'Escape') closeModal();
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
  console.log( ` Video SRC: ${buildEmbedUrl(videoId)}` );
  iframe.src = buildEmbedUrl(videoId);
  overlay.classList.add('sym-open');
}

function closeModal() {
  overlay.classList.remove('sym-open');
  iframe.src = 'about:blank';
}

/*===========Ensures Parent is Positioned============*/
function ensureParentPositioned(el) {
  const parent = el.parentElement;
  if (!parent) return null;
  const computed = window.getComputedStyle(parent);
  if (computed.position === 'static') parent.style.position = 'relative';
  return parent;
}

/*===========Attaches "Play" Badge to an Iframe============*/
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
    openModalWithVideoId(videoId);
  });

  parent.appendChild(badge);
}

/*===========Scans Page for YouTube Iframes============*/
function scanAndLabelIframes() {
  const iframes = Array.from(document.querySelectorAll('iframe:not([data-sym-modal-iframe])'));
  for (const f of iframes) {
    const raw = f.getAttribute('src') || f.getAttribute('data-src') || '';
    const id = getYouTubeIdFromUrl(raw);
    if (!id) continue;
    attachBadgeToIframe(f, id);
  }
}

/*===========Adds Left-Center Badge if URL Has YouTube ID============*/
function addLeftCenterLabelIfUrlHasYouTubeId() {
  const id = getYouTubeIdFromUrl(location.href);
  if (!id) return;

  const badge = document.createElement('div');
  badge.className = 'sym-page-badge';
  badge.textContent = 'Play current video';
  badge.addEventListener('click', () => {
    console.log( `Opening modal for YouTube video ID from URL: ${id}` );
    openModalWithVideoId(id)});
  ui.appendChild(badge);
}

/*===========Initializes the Extension============*/
function init() {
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
}

init();
