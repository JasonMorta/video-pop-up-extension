/*===========Create context menu============*/
// Purpose: add a single right-click item globally
chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({
    id: "SYM_PLAY_IN_IFRAME",
    title: "Play in iframe",
    contexts: ["all"]
  });
});

/*===========Handle context menu click============*/
// Purpose: on non-YouTube tabs, ask content script for best URL/ID at right-click target; open popup window
chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId !== "SYM_PLAY_IN_IFRAME" || !tab || !tab.id) return;

  try {
    const urlObj = new URL(tab.url || "about:blank");
    const isYouTubePage = /(^|\.)youtube\.com$/i.test(urlObj.hostname);
    if (isYouTubePage) {
      // Leave YouTube URLs logic as-is (no special context-menu handling here)
      return;
    }

    // Ask the content script on that tab to resolve what the user right-clicked
    const res = await chrome.tabs.sendMessage(tab.id, { type: "SYM_RESOLVE_CONTEXT_TARGET" });

    if (!res || (!res.videoId && !res.srcUrl)) {
      // If nothing specific under cursor, try page-level best guess (content script handles it)
      return;
    }

    const finalUrl = res.videoId
      ? `https://www.youtube-nocookie.com/embed/${encodeURIComponent(res.videoId)}?autoplay=1&rel=0&modestbranding=1&playsinline=1`
      : res.srcUrl;

    // Open player window that contains the iframe
    const playerUrl = chrome.runtime.getURL("player.html") + `?src=${encodeURIComponent(finalUrl)}`;
    const w = 800, h = 450;
    await chrome.windows.create({
      url: playerUrl,
      type: "popup",
      width: w,
      height: h
    });
  } catch (e) {
    console.warn("[SYM] context error:", e);
  }
});
