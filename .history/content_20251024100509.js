/* eslint-disable */
/**
 * Smart YouTube Launcher (MV3 content script)
 * -------------------------------------------------------------------------
 * Scans pages for YouTube videos (iframes + current URL)
 * and opens them directly in a new browser tab when clicked.
 */

/*===========Globals============*/
const EXT_NS = 'SYM';

/*===========Creates Shadow Root and Root Container============*/
const mount = document.createElement('div');
mount.setAttribute('data-sym-root', '1');
const shadow = mount.attachShadow({ mode: 'open' });
document.documentElement.appendChild(mount);

/*===========Injects Scoped Styles============*/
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
  .sym-badge:hover { transform:translateY(-1px); box-shadow:0 6px 16px rgba(0,0,0,0.25); background:rgba(0,0,0,0.85); }
  .sym-badge svg { width:14px; height:14px; display:block; }

  /* Left-center page badge */
  .sym-page-badge {
    position:fixed; left:10px; top:50%; transform:translateY(-50%);
    padding:10px 14px; font-size:13px; border-radius:999px;
    background:#111; color:#fff; cursor:pointer; z-index:2147483646;
    border:1px solid rgba(255,255,255,0.08);
  }
  .sym-page-badge:hover { background:#000; }
`;
shadow.appendChild(style);

/*===========Creates Shadow-Root UI Container============*/
const ui = document.createElement('div');
ui.className = 'sym-ui';
shadow.appendChild(ui);

/*===========Utility: Console Logger============*/
function dbg(...args) { try { console.log(`[${EXT_NS}]`, ...args); } catch (_) {} }

/*===========Utility: Parse YouTube Video ID============*/
function getYouTubeIdFromUrl(urlString) {
  try {
    const url = new URL(urlString, location.href);

    // youtu.be/<id>
    if (/^(www\.)?youtu\.be$/.test(url.hostname)) {
      const id = url.pathname.split('/')[1];
      return id && id.length >= 8 ? id : null;
    }

    // youtube.com/watch?v=ID
    if (/youtube\.com$/.test(url.hostname)) {
      if (url.pathname === '/watch') {
        const id = url.searchParams.get('v');
        return id && id.length >= 8 ? id : null;
      }

      // /embed/ID or /shorts/ID
      const embedMatch = url.pathname.match(/\/(?:embed|shorts)\/([A-Za-z0-9_\-]{8,})/);
      if (embedMatch) return embedMatch[1];
    }

    // fallback regex
    const loose = (urlString || '').match(/(?:v=|\/embed\/|\/shorts\/)([A-Za-z0-9_\-]{8,})/);
    return loose ? loose[1] : null;
  } catch {
    return null;
  }
}

/*===========Utility: Opens YouTube Video in a New Tab============*/
function openVideoInNewTab(videoId) {
  const watchUrl = `https://www.youtube.com/watch?v=${videoId}`;
  window.open(watchUrl, '_blank', 'noopener,noreferrer');
}

/*===========Creates a Tiny Play Icon============*/
function playIcon() {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.innerHTML = `<path fill="currentColor" d="M8 5v14l11-7z"/>`;
  return svg;
}

/*===========Ensures Parent is Positioned============*/
function ensureParentPositioned(el) {
  const parent = el.parentElement;
  if (!parent) return null;
  const computed = window.getComputedStyle(parent);
  if (computed.position === 'static') parent.style.position = 'relative';
  return parent;
}

/*===========Attaches "Play" Badge to a YouTube Iframe============*/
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
    openVideoInNewTab(videoId);
  });

  parent.appendChild(badge);
}

/*===========Scans Page for YouTube Iframes============*/
function scanAndLabelIframes() {
  const iframes = Array.from(document.querySelectorAll('iframe'));
  for (const f of iframes) {
    const raw = f.getAttribute('src') || f.getAttribute('data-src') || '';
    const id = getYouTubeIdFromUrl(raw);
    if (!id) continue;
    attachBadgeToIframe(f, id);
  }
}

/*===========Adds Left-Center Badge if Page URL Has YouTube ID============*/
function addLeftCenterLabelIfUrlHasYouTubeId() {
  const id = getYouTubeIdFromUrl(location.href);
  if (!id) return;

  const badge = document.createElement('div');
  badge.className = 'sym-page-badge';
  badge.textContent = 'Open current video';
  badge.addEventListener('click', () => openVideoInNewTab(id));
  ui.appendChild(badge);
}

/*===========Initializes Extension============*/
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
