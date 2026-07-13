/**
 * background.js — service worker для Telegram Folders Sidebar.
 *
 * Обязанности:
 * 1. Инжектирует content scripts при загрузке Telegram Web K.
 * 2. Перевставляет при обновлении расширения.
 * 3. Обрабатывает сообщения от popup (открытие popup.html).
 */

// Инжектируем при навигации на Telegram
chrome.webNavigation.onCompleted.addListener(
  (details) => {
    if (details.frameId !== 0) return;
    if (!details.url.includes("web.telegram.org")) return;
    if (details.transitionType === "auto_subframe") return;
    injectScripts(details.tabId);
  },
  { url: [{ urlMatches: "https://web.telegram.org/*" }] }
);

// При обновлении расширения — перевставить на всех вкладках Telegram
chrome.runtime.onInstalled.addListener(async () => {
  try {
    const tabs = await chrome.tabs.query({ url: "https://web.telegram.org/*" });
    for (const tab of tabs) {
      if (tab.id) await injectScripts(tab.id);
    }
  } catch (e) {
    console.warn("[TG-Folders] onInstalled injection error:", e);
  }
});

// При старте service worker — проверить открытые вкладки
chrome.runtime.onStartup.addListener(async () => {
  try {
    const tabs = await chrome.tabs.query({ url: "https://web.telegram.org/*" });
    for (const tab of tabs) {
      if (tab.id) await injectScripts(tab.id);
    }
  } catch (e) {}
});

async function injectScripts(tabId) {
  try {
    // Проверяем инъекцию через флаг в isolated world (content script world)
    const [check] = await chrome.scripting
      .executeScript({
        target: { tabId },
        func: () => !!window.__tgFoldersV2,
        world: "ISOLATED",
      })
      .catch(() => [null]);

    if (check && check.result) return; // уже инжектировано

    // CSS
    await chrome.scripting.insertCSS({
      target: { tabId },
      files: ["folder-sidebar.css"],
    });

    // JS по порядку
    for (const file of ["tg-db-client.js", "chat-scanner.js", "content.js"]) {
      await chrome.scripting.executeScript({
        target: { tabId },
        files: [file],
      });
    }

    console.log("[TG-Folders] Injected into tab", tabId);
  } catch (e) {
    console.warn("[TG-Folders] Injection failed for tab", tabId, ":", e.message);
  }
}
