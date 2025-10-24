/* eslint-disable */
/**
 * Smart YouTube Modal Launcher (opens modal in new window)
 * --------------------------------------------------------------------------
 * Scans for YouTube iframes or URLs and opens a new popup window
 * containing the modal player (iframe + controls).
 */

/*===========Globals============*/
const EXT_NS = 'SYM';

/*===========Helper: Extract YouTube Video ID============*/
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

/*===========Helper: Build Embed URL============*/
function buildEmbedUrl(videoId) {
  const origin = encodeURIComponent(location.origin);
  return `https://www.youtube-nocookie.com/embed/${videoId}?autoplay=1&rel=0&modestbranding=1&enablejsapi=1&origin=${origin}&playsinline=1`;
}

/*===========Helper: Open Modal in New Window============*/
function openModalWindow(videoId) {
  const width = 760;
  const height = 480;
  const left = (screen.width - width) / 2;
  const top = (screen.height - height) / 2;

  // open a centered popup
  const win = window.open(
    '',
    `${EXT_NS}-popup`,
    `width=${width},height=${height},left=${left},top=${top},resizable=yes,scrollbars=no,status=no`
  );

  if (!win) {
    alert('Please allow pop-ups for this site.');
    return;
  }

  const doc = win.document;
  doc.title = 'YouTube Modal Player';

  // basic HTML structure
  doc.body.style.cssText = `
    margin:0;
    background:rgba(15,15,20,0.9);
    display:flex;
    flex-direction:column;
    align-items:center;
    justify-content:center;
    color:white;
    font-family:system-ui,-apple-system,Segoe UI,Roboto,Ubuntu,Cantarell,Arial,Noto Sans;
  `;

  const iframe = doc.createElement('iframe');
  iframe.src = buildEmbedUrl(videoId);
  iframe.allow = 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share';
  iframe.allowFullscreen = true;
  iframe.style.cssText = 'width:640px;height:360px;border:none;border-radius:12px;background:#000;box-shadow:0 0 30px rgba(0,0,0,0.4);';
  doc.body.appendChild(iframe);

  // controls
  const controls = doc.createElement('div');
  controls.style.cssText = `
    display:flex;
    gap:10px;
    margin-top:12px;
  `;

  const resizeBtn = doc.createElement('button');
  resizeBtn.textContent = '+ 50px';
  resizeBtn.style.cssText = `
    padding:8px 14px;
    background:#1f1f26;
    border:none;
    border-radius:8px;
    color:#fff;
    cursor:pointer;
  `;

  const closeBtn = doc.createElement('button');
  closeBtn.textContent = 'Close';
  closeBtn.style.cssText = `
    padding:8px 14px;
    background:#2c2c36;
    border:none;
    border-radius:8px;
    color:#fff;
    cursor:pointer;
  `;

  controls.appendChild(resizeBtn);
  controls.appendChild(closeBtn);
  doc.body.appendChild(controls);

  // resize logic
  let modalWidth = 640;
  let modalHeight = 360;
  resizeBtn.onclick = () => {
    const maxW = Math.floor(win.innerWidth * 0.95);
    modalWidth += 50;
    modalHeight = Math.round(modalWidth * (9 / 16));
    if (modalWidth > maxW) {
      modalWidth = 320;
      modalHeight = 180;
    }
    iframe.style.width = `${modalWidth}px`;
    iframe.style.height = `${modalHeight}px`;
  };

  // close logic
  closeBtn.onclick = () => win.close();

  // ESC key
  doc.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') win.close();
  });
}

/*===========Attach “Play current video” Label============*/
function addLeftCenterLabelIfUrlHasYouTubeId() {
  const id = getYouTubeIdFromUrl(location.href);
  if (!id) return;

  const badge = document.createElement('div');
  badge.textContent = 'Play current video';
  badge.style.cssText = `
    position:fixed;
    left:10px;
    top:50%;
    transform:translateY(-50%);
    padding:10px 14px;
    background:#111;
    color:#fff;
    border-radius:999px;
    cursor:pointer;
    font-size:13px;
    z-index:2147483646;
    border:1px solid rgba(255,255,255,0.08);
  `;

  badge.addEventListener('click', () => openModalWindow(id));
  document.body.appendChild(badge);
}

/*===========Attach “Play” Badge to Embedded Iframes============*/
function attachBadgeToIframe(iframeEl, videoId) {
  const parent = iframeEl.parentElement;
  if (!parent) return;
  const style = window.getComputedStyle(parent);
  if (style.position === 'static') parent.style.position = 'relative';

  const badge = document.createElement('div');
  badge.textContent = 'Play';
  badge.style.cssText = `
    position:absolute;
    top:6px;left:6px;
    background:rgba(0,0,0,0.75);
    color:#fff;
    padding:6px 10px;
    border-radius:999px;
    font-size:12px;
    cursor:pointer;
    z-index:2147483646;
  `;
  badge.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    openModalWindow(videoId);
  });
  parent.appendChild(badge);
}

/*===========Scan for Iframes============*/
function scanAndLabelIframes() {
  const iframes = Array.from(document.querySelectorAll('iframe'));
  for (const f of iframes) {
    const src = f.getAttribute('src') || f.getAttribute('data-src') || '';
    const id = getYouTubeIdFromUrl(src);
    if (!id) continue;
    attachBadgeToIframe(f, id);
  }
}

/*===========Initialize============*/
function init() {
  addLeftCenterLabelIfUrlHasYouTubeId();
  scanAndLabelIframes();

  const mo = new MutationObserver((mutations) => {
    for (const m of mutations) {
      for (const node of m.addedNodes || []) {
        if (node.nodeType === 1 && (node.tagName === 'IFRAME' || node.querySelector?.('iframe'))) {
          scanAndLabelIframes();
        }
      }
    }
  });
  mo.observe(document.documentElement, { childList: true, subtree: true });
}

init();
