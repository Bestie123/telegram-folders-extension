/**
 * tg-db-client.js — клиент хранилища для расширения "Telegram Folders Sidebar".
 *
 * Работает с выделенными таблицами БД (префикс tg_) на локальном сервере
 * local-extension-db (http://127.0.0.1:8765), НЕ затрагивая чужие данные.
 * При недоступности сервера — прозрачный fallback на chrome.storage.local.
 *
 * Использование:
 *   const store = new TGStore();
 *   await store.init();
 *   const folders = await store.listFolders();
 */

// Используем var чтобы избежать ошибки повторного объявления при повторной инъекции
var TG_DB_URL = TG_DB_URL || "http://127.0.0.1:8765";

/** Низкоуровневый клиент к REST API сервера (таблицы tg_*). */
class TGFoldersDB {
  static async isAvailable() {
    try {
      const r = await fetch(`${TG_DB_URL}/health`, { signal: AbortSignal.timeout(1000) });
      return r.ok;
    } catch {
      return false;
    }
  }

  async listFolders() {
    const r = await fetch(`${TG_DB_URL}/tg/folders`);
    if (!r.ok) throw new Error("listFolders " + r.status);
    return r.json();
  }

  async createFolder(f) {
    const r = await fetch(`${TG_DB_URL}/tg/folders`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(f),
    });
    if (!r.ok) throw new Error("createFolder " + r.status);
    return r.json();
  }

  async updateFolder(ext_id, patch) {
    const r = await fetch(`${TG_DB_URL}/tg/folders`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ext_id, ...patch }),
    });
    if (!r.ok) throw new Error("updateFolder " + r.status);
    return r.json();
  }

  async deleteFolder(ext_id) {
    const r = await fetch(`${TG_DB_URL}/tg/folders?ext_id=${encodeURIComponent(ext_id)}`, {
      method: "DELETE",
    });
    if (!r.ok) throw new Error("deleteFolder " + r.status);
    return r.json();
  }

  async getChatCache() {
    const r = await fetch(`${TG_DB_URL}/tg/chat-cache`);
    if (!r.ok) throw new Error("getChatCache " + r.status);
    return r.json();
  }

  async upsertChats(chats) {
    const r = await fetch(`${TG_DB_URL}/tg/chat-cache`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chats }),
    });
    if (!r.ok) throw new Error("upsertChats " + r.status);
    return r.json();
  }

  async getSettings(key) {
    const url = key
      ? `${TG_DB_URL}/tg/settings?key=${encodeURIComponent(key)}`
      : `${TG_DB_URL}/tg/settings`;
    const r = await fetch(url);
    if (!r.ok) throw new Error("getSettings " + r.status);
    const d = await r.json();
    return key ? d.value : d;
  }

  async setSetting(key, value) {
    const r = await fetch(`${TG_DB_URL}/tg/settings`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ key, value }),
    });
    if (!r.ok) throw new Error("setSetting " + r.status);
    return r.json();
  }
}

/**
 * TGStore — унифицированное хранилище с fallback на chrome.storage.local.
 * Использует сервер при наличии, иначе локальное хранилище расширения,
 * чтобы панель и popup продолжали работать офлайн.
 */
class TGStore {
  constructor() {
    this.useLocal = false;
    this._db = new TGFoldersDB();
  }

  async init() {
    this.useLocal = !(await TGFoldersDB.isAvailable());
    if (this.useLocal) console.warn("[TG] Сервер БД недоступен — chrome.storage.local");
    return this;
  }

  // --- Папки ---
  async listFolders() {
    if (this.useLocal) {
      const r = await chrome.storage.local.get("tg_folders");
      return r.tg_folders || [];
    }
    return this._db.listFolders();
  }

  async saveFolder(folder) {
    if (this.useLocal) {
      const all = (await chrome.storage.local.get("tg_folders")).tg_folders || [];
      let rec = all.find((f) => f.ext_id === folder.ext_id);
      if (rec) rec = { ...rec, ...folder };
      else {
        rec = { ext_id: folder.ext_id || "f_" + Date.now().toString(36), ...folder };
        all.push(rec);
      }
      await chrome.storage.local.set({ tg_folders: all });
      return rec;
    }
    return folder.ext_id
      ? this._db.updateFolder(folder.ext_id, folder)
      : this._db.createFolder(folder);
  }

  async deleteFolder(ext_id) {
    if (this.useLocal) {
      const all = (await chrome.storage.local.get("tg_folders")).tg_folders || [];
      await chrome.storage.local.set({ tg_folders: all.filter((f) => f.ext_id !== ext_id) });
      return { ok: true };
    }
    return this._db.deleteFolder(ext_id);
  }

  // --- Кэш чатов ---
  async getChatCache() {
    if (this.useLocal) {
      const r = await chrome.storage.local.get("tg_chats");
      return r.tg_chats || [];
    }
    return this._db.getChatCache();
  }

  async upsertChats(chats) {
    if (this.useLocal) {
      const all = (await chrome.storage.local.get("tg_chats")).tg_chats || [];
      const map = new Map(all.map((c) => [c.chat_key, c]));
      chats.forEach((c) => map.set(c.chat_key, { ...(map.get(c.chat_key) || {}), ...c }));
      const merged = [...map.values()];
      await chrome.storage.local.set({ tg_chats: merged });
      return { ok: true, count: merged.length };
    }
    return this._db.upsertChats(chats);
  }

  // --- Настройки ---
  async getSettings(key) {
    if (this.useLocal) {
      const r = await chrome.storage.local.get("tg_settings");
      const s = r.tg_settings || {};
      return key === undefined ? s : (s[key] ?? null);
    }
    return this._db.getSettings(key);
  }

  async setSetting(key, value) {
    if (this.useLocal) {
      const r = await chrome.storage.local.get("tg_settings");
      const s = r.tg_settings || {};
      s[key] = value;
      await chrome.storage.local.set({ tg_settings: s });
      return { ok: true };
    }
    return this._db.setSetting(key, value);
  }
}

if (typeof module !== "undefined") module.exports = { TGFoldersDB, TGStore };
if (typeof window !== "undefined") {
  window.TGFoldersDB = TGFoldersDB;
  window.TGStore = TGStore;
}
