/**
 * chat-scanner.js — извлечение чатов из DOM Telegram Web K.
 *
 * Telegram Web K использует хешированные CSS-классы (напр. _ListItem_176w2_16,
 * _List_176w2_1, _ListItemName_176w2_31). Поэтому селекторы строятся по
 * устойчивым частям имён, а не по точным классам. Стабильный ключ чата
 * (chat_key) берётся из data-peer-id (он висит на аватаре внутри строки).
 *
 * Экспортируется как window.TGChatScanner для content.js (общий isolated world).
 */
(function () {
  "use strict";

  // Контейнер списка чатов — ul.chatlist.virtual-chatlist
  const LIST_SELECTOR = "ul.chatlist.virtual-chatlist";

  // Строка чата — .chatlist-chat (тег <a> или <archive-dialog>)
  const ITEM_SELECTOR = ".chatlist-chat";

  // Заголовок чата.
  const TITLE_SELECTOR = ".peer-title";

  function findChatList() {
    const ul = document.querySelector(LIST_SELECTOR);
    if (ul && ul.children.length > 0) return ul;
    const container = document.getElementById("chatlist-container");
    if (container) {
      const cl = container.querySelector("ul.chatlist, .virtual-chatlist");
      if (cl && cl.children.length > 0) return cl;
    }
    return null;
  }

  function findItems(list) {
    return [...list.querySelectorAll(ITEM_SELECTOR)];
  }

  // Стабильный ключ: data-peer-id (на аватаре внутри строки) → заголовок.
  function computeChatKey(el) {
    const pidEl = el.querySelector("[data-peer-id]") || el;
    const pid = el.getAttribute("data-peer-id") || (pidEl && pidEl.getAttribute("data-peer-id"));
    if (pid) return "peer_" + pid;
    const a = el.querySelector('a[href]');
    if (a && a.getAttribute("href")) {
      const h = a.getAttribute("href").split("?")[0].split("#")[0];
      if (h) return "href_" + h;
    }
    const t = (extractTitle(el) || "").trim().slice(0, 60);
    if (t) return "title_" + t;
    return "el_" + Math.random().toString(36).slice(2, 10);
  }

  // Тип чата: data-peer отсутствует в Web K, поэтому эвристика по классам иконок.
  function detectType(el) {
    const has = (s) => !!el.querySelector(`[class*="${s}"]`);
    if (has("channel")) return "channel";
    if (has("supergroup") || has("group")) return "group";
    if (has("bot")) return "bot";
    return "unknown";
  }

  function extractTitle(el) {
    const t = el.querySelector(TITLE_SELECTOR);
    return t && t.textContent.trim() ? t.textContent.trim() : "";
  }

  function detectUnread(el) {
    if (/unread/i.test(el.className)) return true;
    const badge = el.querySelector('[class*="badge"]');
    if (badge && badge.textContent.trim()) return true;
    const title = el.querySelector(TITLE_SELECTOR);
    if (title && /bold|700/i.test(title.style.fontWeight || "")) return true;
    return false;
  }

  function detectMuted(el) {
    if (/muted/i.test(el.className)) return true;
    return !!el.querySelector('[class*="muted"]');
  }

  function detectFavorite(el) {
    const t = (extractTitle(el) || "").toLowerCase();
    return t.includes("избранное") || t.includes("saved messages");
  }

  /**
   * Сканирует список чатов и возвращает массив:
   * { el, chatKey, title, type, isUnread, isMuted, isFavorite }
   */
  function scanChats(list) {
    const items = findItems(list);
    const result = [];
    items.forEach((el) => {
      const title = extractTitle(el);
      if (!title) return; // пропускаем служебные/пустые строки
      result.push({
        el,
        chatKey: computeChatKey(el),
        title,
        type: detectType(el),
        isUnread: detectUnread(el),
        isMuted: detectMuted(el),
        isFavorite: detectFavorite(el),
      });
    });
    return result;
  }

  window.TGChatScanner = { findChatList, findItems, scanChats, computeChatKey, extractTitle };
})();
