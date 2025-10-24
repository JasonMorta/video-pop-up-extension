/* eslint-disable */

/**
 * Smart YouTube Modal Launcher (MV3 content script)
 * ============================================================================
 * - On YouTube pages: do NOT scan iframes; add a left-center label using the URL's video ID.
 * - On non-YouTube pages: scan iframes via IntersectionObserver as you scroll (single pass),
 *   attach a Play badge to each discovered iframe, and stop when you hit the bottom.
 * - Router: youtube.com => popup window; elsewhere => in-page modal.
 * - Modal has dark backdrop, close button, and +50px loop-resize.
 */

/*===========Globals============*/
const EXT_NS = 'SYM';
const IS_YOUTUBE_PAGE = /:\/\/(www\.)?youtube\.com/.test(location.href);

/*===========Shadow Root + Scoped Styles============*/
const mount = document.createElement('div');
mount.setAttribute('data-sym-root', '1');
const shadow = mount.attachShadow({ mode: 'open' });
document.documentElement.appendChild(mount);

const style = document.createElement('style');
style.textContent = `
  .sym-ui { all: initial; font-family: system-ui, -apple-system, Segoe UI, Roboto, Ubuntu, Cantarell, Arial, "Noto Sans"; }

  .sym-badge {
    position: absolute; top: 6px; left: 6px;
    padding: 6px 10px; background: rgba(0,0,0,0.75); color: #fff;
    font-size: 12px; border-radius: 999px; cursor: pointer; user-select: none;
    z-index: 2147483646; transition: transform .12s ease, box-shadow .12s ease, background .12s ease;
    display: inline-flex; align-items: center; gap: 6px;
  }
  .sym-badge:hover { transform: translateY(-1px); box-shadow: 0 6px 16px rgba(0,0,0,0.25); background: rgba(0,0,0,0.85); }
  .sym-badge svg { width: 14px; height: 14px; display: block; }

  .sym-page-badge {
    position: fixed; left: 10px; top: 50%; transform: translateY(-50%);
    padding: 10px 14px; font-size: 13px; border-radius: 999px;
    background: #111; color: #fff; cursor: pointer; z-index: 2147483646;
    border: 1px solid rgba(255,255,255,0.08);
  }
  .sym-page-badge:hover { background: #000; }

  .sym-overlay {
    position: fixed; inset: 0;
    background: rgba(15, 15, 20, 0.85);
    z-index: 2147483647;
    display: none;
  }
  .sym-overlay.sym-open { display: block; }

  .sym-modal {
    position: fixed; left: 50%; top: 50%; transform: translate(-50%, -50%);
    background: #0e0e12; border-radius: 16px; overflow: hidden;
    box-shadow: 0 30px 80px rgba(0,0,0,0.5);
    border: 1px solid rgba(255,255,255,0.08);
  }

  .sym-iframe {
    display: block; width: 640px; height: 360px; border: none; background: #000;
  }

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

const ui = document.createElement('div');
ui.className = 'sym-ui';
shadow.appendChild(ui);

/*===========Lightweight Logger============*/
function dbg(...args) { try { console.log(`[${EXT_NS}]`, ...args); } catch {} }

//===========Add these new helpers============//

//===========Find YouTube ID on anchor============//
// Purpose: extract video id from <a> elements (href or data-outbound-url)
function resolveFromAnchor(a) {
  const href = a.getAttribute('href') || a.getAttribute('data-outbound-url') || '';
  const id = getYouTubeIdFromUrl(href);
  return id ? { videoId: id } : null;
}

//===========Attach a "Play" badge to a generic element============//
// Purpose: works for both iframes and anchors; positions badge on the nearest container
function attachBadgeToElement(el, res) {
  if (!res) return;
  if (el.dataset && el.dataset.symBadged) return;

  // pick a container that is positioned (el itself for iframe; parent/closest figure for links)
  let container = el;
  // for links, prefer a visible parent thumbnail container if present
  if (el.tagName === 'A') {
    container = el.closest('figure, .media, ._2_tDEnGMLxpM6uOa2kaDB3, ._3Oa0THmZ3f5iZXAQ0hBJ0k, ._2c1ElNxHftd8W_nZtcG9zf') || el;
  }
  const parent = ensureParentPositioned(container);
  if (!parent) return;

  const badge = document.createElement('div');
  badge.className = 'sym-badge';
  badge.title = 'Play this in a modal';
  badge.appendChild(playIcon());
  const label = document.createElement('span'); label.textContent = 'Play'; badge.appendChild(label);

  badge.addEventListener('click', (e) => {
    e.preventDefault(); e.stopPropagation();
    playVideoRes(res);
  });

  parent.appendChild(badge);
  el.dataset.symBadged = '1';
}




//===========Guards & Utils to prevent recursive loops============//
// Purpose: stop mutual recursion explosions on pages with self-referential URLs
const SYM_MAX_PARSE_DEPTH = 2;                   // hard stop on nested parsing
const SYM_SEEN_STRINGS = new Set();              // prevent re-processing same payload
const YT_URL_HINT = /(youtube|youtu\.be)/i;      // only chase URLs that look like YouTube
const YT_ID_RE = /(?:v=|\/embed\/|\/shorts\/)([A-Za-z0-9_\-]{8,})/;
const YT_YOUTU_BE_RE = /youtu\.be\/([A-Za-z0-9_\-]{8,})/;

function symTryDecodeOnce(s) { if (!s) return s; try { return decodeURIComponent(s); } catch { return s; } }

//===========Extract YouTube ID from any string (safe, bounded)============//
// Purpose: regex-first, then look for YouTube-like URLs only; bounded by depth and seen-set
function tryExtractIdFromArbitraryString(input, depth = 0) {
  if (!input) return null;
  if (depth > SYM_MAX_PARSE_DEPTH) return null;

  // De-dupe by content + depth (cap size to keep Set small)
  const key = (input.length > 2048 ? input.slice(0, 2048) : input) + '|' + depth;
  if (SYM_SEEN_STRINGS.has(key)) return null;
  SYM_SEEN_STRINGS.add(key);

  // 1) Direct ID patterns
  let m = input.match(YT_ID_RE);
  if (m) return m[1];

  // 2) youtu.be short links
  m = input.match(YT_YOUTU_BE_RE);
  if (m) return m[1];

  // 3) Scan for URL-like substrings, but only ones that look like YouTube
  const urlLike = input.match(/https?:\/\/[^\s"'<>]+/g);
  if (!urlLike) return null;

  // Limit how many to inspect to avoid O(N) blowups
  let inspected = 0;
  for (const u of urlLike) {
    if (!YT_URL_HINT.test(u)) continue; // skip non-YouTube-looking links
    const id = getYouTubeIdFromUrl(u, depth + 1);
    if (id) return id;
    inspected += 1;
    if (inspected >= 10) break; // hard cap
  }

  return null;
}

//===========Parse many URL shapes safely (safe, bounded)============//
// Purpose: support watch/embed/shorts/youtu.be; only follow nested params that look like YouTube
function getYouTubeIdFromUrl(urlString, depth = 0) {
  if (!urlString) return null;
  if (depth > SYM_MAX_PARSE_DEPTH) return null;

  const key = (urlString.length > 2048 ? urlString.slice(0, 2048) : urlString) + '|' + depth + '|URL';
  if (SYM_SEEN_STRINGS.has(key)) return null;
  SYM_SEEN_STRINGS.add(key);

  try {
    const url = new URL(urlString, location.href);
    const host = url.hostname.toLowerCase();

    // youtu.be/<id>
    if (host === 'youtu.be' || host.endsWith('.youtu.be')) {
      const id = url.pathname.split('/')[1];
      if (id && id.length >= 8) return id;
    }

    // *.youtube.com or *.youtube-nocookie.com
    if (host.endsWith('youtube.com') || host.endsWith('youtube-nocookie.com')) {
      // /watch?v=ID
      if (url.pathname === '/watch') {
        const id = url.searchParams.get('v');
        if (id && id.length >= 8) return id;
      }
      // /embed/ID or /shorts/ID
      const m = url.pathname.match(/\/(?:embed|shorts)\/([A-Za-z0-9_\-]{8,})/);
      if (m) return m[1];

      // Follow only params that look like they contain YouTube-ish content
      let inspected = 0;
      for (const [, v] of url.searchParams.entries()) {
        const maybe = symTryDecodeOnce(v);
        if (!YT_URL_HINT.test(maybe)) continue; // skip non-YouTube-looking param values
        const nestedId = tryExtractIdFromArbitraryString(maybe, depth + 1);
        if (nestedId) return nestedId;
        inspected += 1;
        if (inspected >= 10) break; // hard cap
      }
    } else {
      // Non-YouTube host: still check params, but only those that look like YouTube
      let inspected = 0;
      for (const [, v] of url.searchParams.entries()) {
        const maybe = symTryDecodeOnce(v);
        if (!YT_URL_HINT.test(maybe)) continue;
        const nestedId = tryExtractIdFromArbitraryString(maybe, depth + 1);
        if (nestedId) return nestedId;
        inspected += 1;
        if (inspected >= 10) break;
      }
    }
  } catch {
    // fall through
  }

  // Final attempt: regex/URL-scan the raw string (bounded)
  return tryExtractIdFromArbitraryString(urlString, depth + 1);
}


/*===========Modal UI============*/
let overlay, modal, iframe, controlsRow, btnResize, btnClose, sizeLabel;
let modalWidth = 640, modalHeight = 360;

function markAsExtensionIframe(iframe){ iframe.setAttribute(`data-${EXT_NS.toLowerCase()}-modal-iframe`, '1'); }

function createModalUi(){
  overlay = document.createElement('div'); overlay.className = 'sym-overlay';
  modal   = document.createElement('div'); modal.className   = 'sym-modal';

  iframe = document.createElement('iframe');
  iframe.className = 'sym-iframe';
  iframe.setAttribute('allow','accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share');
  iframe.setAttribute('referrerpolicy','origin');
  iframe.setAttribute('allowfullscreen','true');
  markAsExtensionIframe(iframe);

  controlsRow = document.createElement('div'); controlsRow.className = 'sym-controls';
  btnResize = document.createElement('button'); btnResize.className = 'sym-button'; btnResize.textContent = '+ 50px';
  sizeLabel = document.createElement('div'); sizeLabel.className = 'sym-spacer'; sizeLabel.textContent = `${modalWidth} x ${modalHeight}`;
  btnClose  = document.createElement('button'); btnClose.className = 'sym-button secondary'; btnClose.textContent = 'Close';

  controlsRow.appendChild(btnResize); controlsRow.appendChild(sizeLabel); controlsRow.appendChild(btnClose);
  modal.appendChild(iframe); modal.appendChild(controlsRow);
  overlay.appendChild(modal); ui.appendChild(overlay);

  overlay.addEventListener('click', e => { if(e.target === overlay) closeModal(); });
  btnClose.addEventListener('click', closeModal);

  btnResize.addEventListener('click', () => {
    const maxW = Math.floor(window.innerWidth * 0.95);
    const maxH = Math.floor(window.innerHeight * 0.85);
    modalWidth += 50; modalHeight = Math.round(modalWidth * 9 / 16);
    if(modalWidth > maxW || modalHeight > maxH){ modalWidth = 320; modalHeight = 180; }
    applyModalSize();
  });

  window.addEventListener('resize', () => {
    const maxW = Math.floor(window.innerWidth * 0.95);
    const maxH = Math.floor(window.innerHeight * 0.85);
    modalWidth = Math.min(modalWidth, maxW);
    modalHeight = Math.min(modalHeight, maxH);
    applyModalSize();
  });

  document.addEventListener('keydown', e => { if(overlay.classList.contains('sym-open') && e.key === 'Escape') closeModal(); });

  applyModalSize();
}

function applyModalSize(){
  if(!iframe) return;
  iframe.style.width = `${modalWidth}px`;
  iframe.style.height = `${modalHeight}px`;
  sizeLabel.textContent = `${modalWidth} x ${modalHeight}`;
}

function openModalWithUrl(url){
  if(!overlay) createModalUi();
  iframe.src = url;
  overlay.classList.add('sym-open');
}

function openModalWithVideoId(videoId){ openModalWithUrl(buildEmbedUrl(videoId)); }

function closeModal(){
  overlay.classList.remove('sym-open');
  iframe.src = 'about:blank';
}

/*===========Router (YouTube => popup, others => modal)============*/
function playVideoRes(res){
  const finalUrl = res.videoId ? buildEmbedUrl(res.videoId) : res.srcUrl;
  if(IS_YOUTUBE_PAGE){
    const w=800,h=450,left=Math.max(0,(screen.width-w)/2),top=Math.max(0,(screen.height-h)/2);
    window.open(finalUrl, '_blank', `width=${w},height=${h},left=${left},top=${top},noopener,noreferrer`);
    return;
  }
  openModalWithUrl(finalUrl);
}

/*===========Badge/Icon helpers============*/
function playIcon(){
  const svg = document.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.setAttribute('viewBox','0 0 24 24');
  svg.innerHTML = `<path fill="currentColor" d="M8 5v14l11-7z"/>`;
  return svg;
}
function ensureParentPositioned(el){
  const p = el.parentElement; if(!p) return null;
  if(getComputedStyle(p).position === 'static') p.style.position = 'relative';
  return p;
}

/*===========Resolve iframe => { videoId? , srcUrl? }============*/
function resolveFromIframe(iframeEl){
  const attrs = ['src','data-src','data-lazy-src','data-embed-src','data-video','data-iframe','data-href'];

  for(const a of attrs){
    const v = iframeEl.getAttribute(a);
    if(!v) continue;
    const id = getYouTubeIdFromUrl(v);
    if(id) return { videoId: id };
    if(/^https?:\/\//i.test(v)) return { srcUrl: v };
  }

  const srcdoc = iframeEl.getAttribute('srcdoc');
  if(srcdoc){
    const id = tryExtractIdFromArbitraryString(srcdoc);
    if(id) return { videoId: id };
    const urls = srcdoc.match(/https?:\/\/[^\s"'<>]+/g);
    if(urls && urls.length) return { srcUrl: urls[0] };
  }

  const parent = iframeEl.parentElement;
  if(parent){
    for(const a of attrs){
      const v = parent.getAttribute?.(a);
      if(!v) continue;
      const id = getYouTubeIdFromUrl(v);
      if(id) return { videoId: id };
      if(/^https?:\/\//i.test(v)) return { srcUrl: v };
    }
    const html = parent.outerHTML || parent.innerHTML || '';
    const id2 = tryExtractIdFromArbitraryString(html);
    if(id2) return { videoId: id2 };
    const urls = html.match(/https?:\/\/[^\s"'<>]+/g);
    if(urls && urls.length) return { srcUrl: urls[0] };
  }

  return null;
}

/*===========Attach a Play badge to a given iframe============*/
const processedIframes = new WeakSet();
function attachBadgeToIframe(iframeEl, res){
  if(!res) return;
  if(processedIframes.has(iframeEl)) return;
  if(iframeEl.matches(`iframe[data-${EXT_NS.toLowerCase()}-modal-iframe]`)) return;

  const parent = ensureParentPositioned(iframeEl);
  if(!parent) return;

  const badge = document.createElement('div');
  badge.className = 'sym-badge';
  badge.title = 'Play this in a modal';
  badge.appendChild(playIcon());
  const label = document.createElement('span'); label.textContent = 'Play'; badge.appendChild(label);

  badge.addEventListener('click', (e) => {
    e.preventDefault(); e.stopPropagation();
    playVideoRes(res); // router decides popup vs modal
  });

  parent.appendChild(badge);
  processedIframes.add(iframeEl);
}

/*===========Left-center label (YouTube pages only)============*/
function addLeftCenterLabelIfUrlHasYouTubeId(){
  const id = getYouTubeIdFromUrl(location.href);
  if(!id) return;
  const badge = document.createElement('div');
  badge.className = 'sym-page-badge';
  badge.textContent = 'Play current video';
  badge.addEventListener('click', () => playVideoRes({ videoId: id }));
  ui.appendChild(badge);
}

//===========IntersectionObserver pass for non-YouTube pages (iframes + YouTube anchors)============//
// Observes relevant elements as you scroll; attaches badges when they enter the viewport.
// Runs once per page; stops when you reach the bottom.
let ioStarted = false;
let ioFinished = false;
let io, mo;

function startObserverOnce() {
  if (ioStarted || IS_YOUTUBE_PAGE) return;
  ioStarted = true;

  io = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      const el = entry.target;
      io.unobserve(el);

      let res = null;
      if (el.tagName === 'IFRAME') {
        res = resolveFromIframe(el);
        if (res) attachBadgeToElement(el, res);
      } else if (el.tagName === 'A') {
        res = resolveFromAnchor(el);
        if (res) attachBadgeToElement(el, res);
      }
    }
  }, { root: null, rootMargin: '200px 0px 200px 0px', threshold: 0.01 });

  // Observe all current targets: iframes + YouTube-looking anchors (but not our modal iframe)
  observeCurrentTargets();

  // As you scroll, once you reach the bottom, we stop observing forever
  const onScroll = () => {
    if (ioFinished) return;
    const atBottom = (window.innerHeight + window.scrollY) >= (document.documentElement.scrollHeight - 2);
    if (atBottom) {
      io.disconnect(); ioFinished = true;
      window.removeEventListener('scroll', onScroll, { passive: true });
      if (mo) mo.disconnect();
    }
  };
  window.addEventListener('scroll', onScroll, { passive: true });

  // Lightly observe new nodes added before bottom is reached
  mo = new MutationObserver((muts) => {
    if (ioFinished) { mo.disconnect(); return; }
    for (const m of muts) {
      for (const n of m.addedNodes || []) {
        if (n.nodeType !== 1) continue;
        if (n.tagName === 'IFRAME') {
          if (!n.matches(`iframe[data-${EXT_NS.toLowerCase()}-modal-iframe]`)) io.observe(n);
        } else {
          // look for descendants: iframes + YouTube anchors
          n.querySelectorAll?.(targetsSelector()).forEach(t => {
            if (t.tagName === 'IFRAME' && t.matches(`iframe[data-${EXT_NS.toLowerCase()}-modal-iframe]`)) return;
            io.observe(t);
          });
        }
      }
    }
  });
  mo.observe(document.documentElement, { childList: true, subtree: true });
}

//===========Helper: what we observe============//
function targetsSelector() {
  // YouTube-looking anchors include href or data-outbound-url with youtube/youtu.be
  const ytA =
    `a[href*="youtube.com/watch"],a[href*="youtu.be/"],a[data-outbound-url*="youtube.com/watch"],a[data-outbound-url*="youtu.be/"]`;
  const ifr = `iframe:not([data-${EXT_NS.toLowerCase()}-modal-iframe])`;
  return `${ifr},${ytA}`;
}

function observeCurrentTargets() {
  document.querySelectorAll(targetsSelector()).forEach(el => io.observe(el));
}


/*===========Init============*/
function init() {
  if (IS_YOUTUBE_PAGE) {
    addLeftCenterLabelIfUrlHasYouTubeId(); // we know the id from the URL; no iframe scanning here
  } else {
    startObserverOnce();                    // single-pass observer for iframes + YouTube anchors
  }
}
init();
