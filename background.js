//===========Create context menu============//
// Adds one global item; we’ll validate target on click.
chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({
    id: "SYM_PLAY_IFRAME",
    title: "Play in iframe",
    contexts: ["all"]
  });
});

//===========Handle context menu click============//
// On non-YouTube pages: ask the content script what was right-clicked.
// If it is an iframe, open a popup window with our player.html.
chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId !== "SYM_PLAY_IFRAME" || !tab?.id) return;

  try {
    const tabUrl = tab.url || "about:blank";
    const isYouTubePage = /(^|\.)youtube\.com/i.test(new URL(tabUrl).hostname);
    if (isYouTubePage) {
      // Leave YouTube logic as-is (your page label / popup embed flow).
      return;
    }

    // Ask the content script what element was right-clicked
    const res = await chrome.tabs.sendMessage(tab.id, { type: "SYM_RESOLVE_IFRAME_CONTEXT" });

    if (!res || !res.srcUrl) {
      // Not an iframe (or no usable URL) → do nothing
      return;
    }

    // Build player URL and open popup window
    const playerUrl = chrome.runtime.getURL("player.html") + `?src=${encodeURIComponent(res.srcUrl)}`;
    const w = 800, h = 450;
    await chrome.windows.create({
      url: playerUrl,
      type: "popup",
      width: w,
      height: h
    });
  } catch (err) {
    console.warn("[SYM] context click failed:", err);
  }
});
