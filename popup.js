/**
 * popup.js — управление папками расширения.
 * Modern Telegram-style UI for folder management.
 */
(function () {
  "use strict";

  let store = null;
  let folders = [];
  let chats = [];
  let editingExtId = null;

  const PRESETS = [
    { name: "Непрочитанные", icon: "🔴", filters: { unreadOnly: true } },
    { name: "Заглушённые", icon: "🔕", filters: { mutedOnly: true } },
    { name: "Избранное", icon: "⭐", filters: { favoritesOnly: true } },
    { name: "Группы", icon: "👥", filters: { types: ["group"] } },
    { name: "Каналы", icon: "📢", filters: { types: ["channel"] } },
    { name: "Личные чаты", icon: "👤", filters: { types: ["private"] } },
    { name: "Боты", icon: "🤖", filters: { types: ["bot"] } },
    { name: "Работа", icon: "💼", filters: { keywords: ["работа", "work", "проект"] } },
    { name: "Важное", icon: "❗", filters: { keywords: ["важн", "important"] } },
    { name: "Новости", icon: "📰", filters: { keywords: ["новост", "news"] } },
  ];

  // --- Theme ---
  async function initTheme() {
    // Check saved preference from chrome.storage (shared with content script)
    const saved = await chrome.storage.local.get("theme");
    const savedTheme = saved.theme;
    
    if (savedTheme === "dark" || savedTheme === "light") {
      setTheme(savedTheme);
    } else if (window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches) {
      setTheme("dark");
    } else {
      setTheme("light");
    }
  }

  function setTheme(theme) {
    if (theme === "dark") {
      document.documentElement.classList.add("dark");
    } else {
      document.documentElement.classList.remove("dark");
    }
    // Save to chrome.storage (shared with content script)
    chrome.storage.local.set({ theme });
  }

  function toggleTheme() {
    const isDark = document.documentElement.classList.contains("dark");
    setTheme(isDark ? "light" : "dark");
  }

  async function main() {
    // Detect if opened in new tab via URL parameter
    const params = new URLSearchParams(window.location.search);
    const isInTab = params.get("tab") === "1";
    
    if (isInTab) {
      document.body.classList.add("tab-mode");
    }

    store = await new TGStore().init();
    initTheme();
    await refresh();
    bindEvents();
  }

  async function refresh() {
    const [f, c, s] = await Promise.all([
      store.listFolders().catch(() => []),
      store.getChatCache().catch(() => []),
      store.getSettings().catch(() => ({})),
    ]);
    folders = f || [];
    chats = c || [];
    document.getElementById("onlyMine").checked = !!(s && s.onlyMine);
    document.getElementById("folderCount").textContent = folders.length ? `(${folders.length})` : "";
    renderFolderList();
    renderChatSelects();
  }

  // --- Quick Create ---
  async function quickCreate() {
    const name = document.getElementById("qName").value.trim();
    if (!name) {
      document.getElementById("qName").focus();
      return;
    }
    const kwRaw = document.getElementById("qKeywords").value.trim();
    const filters = {};
    if (kwRaw) {
      filters.keywords = kwRaw.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
    }
    await store.saveFolder({
      name,
      source: "custom",
      icon: "📁",
      filters,
      include_chats: [],
      exclude_chats: [],
      enabled: true,
    });
    document.getElementById("qName").value = "";
    document.getElementById("qKeywords").value = "";
    await refresh();
  }

  // --- Folder List ---
  function renderFolderList() {
    const box = document.getElementById("folderList");
    box.innerHTML = "";
    if (!folders.length) {
      box.innerHTML = '<div class="pp-empty">Папок пока нет. Создайте первую выше или добавьте стандартные.</div>';
      return;
    }
    folders.slice().sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0)).forEach((f) => {
      const row = document.createElement("div");
      row.className = "pp-folder-item";
      const tagClass = f.source === "telegram" ? "telegram" : "custom";
      const tagText = f.source === "telegram" ? "Telegram" : "Моя";
      row.innerHTML = `
        <span class="pp-folder-icon">${f.icon || "📁"}</span>
        <div class="pp-folder-info">
          <div class="pp-folder-name">${escHtml(f.name)}</div>
          <div class="pp-folder-meta">${(f.include_chats || []).length} чатов включено</div>
        </div>
        <span class="pp-folder-tag ${tagClass}">${tagText}</span>
        <div class="pp-folder-actions">
          <button class="pp-folder-btn" data-edit="${f.ext_id}" title="Редактировать">✏️</button>
          <button class="pp-folder-btn delete" data-del="${f.ext_id}" title="Удалить">🗑️</button>
        </div>`;
      box.appendChild(row);
    });
  }

  function escHtml(s) {
    const div = document.createElement("div");
    div.textContent = s;
    return div.innerHTML;
  }

  // --- Chat Selector ---
  let filterIncludeChats = new Set();
  let filterExcludeChats = new Set();

  function renderChatSelects() {
    const includeList = document.getElementById("chatIncludeList");
    const excludeList = document.getElementById("chatExcludeList");
    if (!includeList || !excludeList) return;

    // Get filters
    const showAll = document.getElementById("cfAll")?.checked ?? true;
    const showGroup = document.getElementById("cfGroup")?.checked ?? false;
    const showChannel = document.getElementById("cfChannel")?.checked ?? false;
    const showBot = document.getElementById("cfBot")?.checked ?? false;
    const showPrivate = document.getElementById("cfPrivate")?.checked ?? false;
    const searchTerm = document.getElementById("chatSearch")?.value?.toLowerCase().trim() ?? "";

    includeList.innerHTML = "";
    excludeList.innerHTML = "";

    if (!chats.length) {
      const empty = document.createElement("div");
      empty.className = "pp-empty-chat";
      empty.textContent = "(нет чатов — откройте Telegram)";
      includeList.appendChild(empty);
      excludeList.appendChild(empty.cloneNode(true));
      return;
    }

    // Filter chats
    const filtered = chats.filter(c => {
      if (searchTerm && !c.title.toLowerCase().includes(searchTerm)) return false;
      const typeMatch = showAll ||
        (showGroup && c.type === "group") ||
        (showChannel && c.type === "channel") ||
        (showBot && c.type === "bot") ||
        (showPrivate && c.type === "private");
      return typeMatch;
    });

    if (filtered.length === 0) {
      const empty = document.createElement("div");
      empty.className = "pp-empty-chat";
      empty.textContent = "(нет подходящих чатов)";
      includeList.appendChild(empty);
      excludeList.appendChild(empty.cloneNode(true));
      return;
    }

    // Render chats in both lists with mutual exclusion
    filtered.forEach(c => {
      const isIncludeSelected = filterIncludeChats.has(c.chat_key);
      const isExcludeSelected = filterExcludeChats.has(c.chat_key);

      // Include list: checked if in include set, disabled if in exclude set
      const includeEl = createChatItem(c, isIncludeSelected, "include", isExcludeSelected);
      includeList.appendChild(includeEl);

      // Exclude list: checked if in exclude set, disabled if in include set
      const excludeEl = createChatItem(c, isExcludeSelected, "exclude", isIncludeSelected);
      excludeList.appendChild(excludeEl);
    });
  }

  function createChatItem(c, isChecked, listType, isDisabled) {
    const el = document.createElement("div");
    el.className = "pp-chat-item";
    if (isDisabled) el.classList.add("disabled");
    el.dataset.chatKey = c.chat_key;
    el.innerHTML = `
      <input type="checkbox" ${isChecked ? "checked" : ""} ${isDisabled ? "disabled" : ""} data-list="${listType}" data-chat-key="${c.chat_key}" />
      <span class="pp-chat-icon">${getTypeIcon(c.type)}</span>
      <span class="pp-chat-name">${escHtml(c.title)}</span>
    `;
    return el;
  }

  function getTypeIcon(type) {
    switch (type) {
      case "group": return "👥";
      case "channel": return "📢";
      case "bot": return "🤖";
      case "private": return "👤";
      default: return "💬";
    }
  }

  function readChatSelections() {
    filterIncludeChats = new Set();
    filterExcludeChats = new Set();

    const checkboxes = document.querySelectorAll(".pp-chat-item input[type='checkbox']");
    checkboxes.forEach(cb => {
      const chatKey = cb.dataset.chatKey;
      const listType = cb.dataset.list;
      if (cb.checked) {
        if (listType === "include") {
          filterIncludeChats.add(chatKey);
        } else {
          filterExcludeChats.add(chatKey);
        }
      }
    });
  }

  // --- Editor ---
  function openEditor(folder) {
    editingExtId = folder ? folder.ext_id : null;
    document.getElementById("editorTitle").textContent = folder ? "Редактировать папку" : "Новая папка";
    document.getElementById("fName").value = folder ? folder.name : "";
    document.getElementById("fIcon").value = folder ? folder.icon || "" : "";
    document.querySelector(`input[name="fSource"][value="${folder ? folder.source : "custom"}"]`).checked = true;
    const fl = folder ? folder.filters || {} : {};
    document.getElementById("flUnread").checked = !!fl.unreadOnly;
    document.getElementById("flMuted").checked = !!fl.mutedOnly;
    document.getElementById("flFav").checked = !!fl.favoritesOnly;
    document.getElementById("flKeywords").value = (fl.keywords || []).join(", ");
    document.querySelectorAll(".flType").forEach((cb) => {
      cb.checked = !!(fl.types && fl.types.includes(cb.value));
    });

    // Load selections from DB
    filterIncludeChats = new Set(folder ? (folder.include_chats || []) : []);
    filterExcludeChats = new Set(folder ? (folder.exclude_chats || []) : []);

    // Reset type filters
    document.getElementById("cfAll").checked = true;
    ["cfGroup", "cfChannel", "cfBot", "cfPrivate"].forEach(id => {
      document.getElementById(id).checked = false;
    });

    renderChatSelects();

    document.getElementById("deleteFolder").style.display = folder ? "" : "none";
    
    // Show editor (it covers everything with position:fixed)
    const editor = document.getElementById("editor");
    editor.classList.remove("hidden");
    // Trigger reflow for animation
    void editor.offsetWidth;
    editor.classList.add("visible");
  }

  function closeEditor() {
    const editor = document.getElementById("editor");
    editor.classList.remove("visible");
    setTimeout(() => {
      editor.classList.add("hidden");
    }, 300);
    editingExtId = null;
  }

  function readForm() {
    const types = Array.from(document.querySelectorAll(".flType")).filter((cb) => cb.checked).map((cb) => cb.value);
    const keywords = document.getElementById("flKeywords").value.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
    const filters = {};
    if (document.getElementById("flUnread").checked) filters.unreadOnly = true;
    if (document.getElementById("flMuted").checked) filters.mutedOnly = true;
    if (document.getElementById("flFav").checked) filters.favoritesOnly = true;
    if (types.length) filters.types = types;
    if (keywords.length) filters.keywords = keywords;
    return {
      name: document.getElementById("fName").value.trim() || "Без названия",
      icon: document.getElementById("fIcon").value.trim(),
      source: document.querySelector('input[name="fSource"]:checked').value,
      filters,
      include_chats: Array.from(filterIncludeChats),
      exclude_chats: Array.from(filterExcludeChats),
      enabled: true,
      ...(editingExtId ? { ext_id: editingExtId } : {}),
    };
  }

  async function addPresets() {
    const existing = new Set(folders.map((f) => f.name));
    let added = 0;
    for (let i = 0; i < PRESETS.length; i++) {
      const p = PRESETS[i];
      if (existing.has(p.name)) continue;
      await store.saveFolder({ name: p.name, icon: p.icon, source: "telegram", sort_order: i, filters: p.filters, include_chats: [], exclude_chats: [], enabled: true });
      added++;
    }
    await refresh();
    alert(added ? `Добавлено ${added} папок.` : "Все стандартные папки уже созданы.");
  }

  // --- Events ---
  function bindEvents() {
    // Open in new tab
    document.getElementById("openInTab").addEventListener("click", () => {
      const url = chrome.runtime.getURL("popup.html?tab=1");
      window.open(url, "_blank");
    });

    // Theme toggle
    document.getElementById("themeToggle").addEventListener("click", toggleTheme);

    // Quick create
    document.getElementById("qCreate").addEventListener("click", quickCreate);
    document.getElementById("qName").addEventListener("keydown", (e) => { if (e.key === "Enter") quickCreate(); });
    document.getElementById("qKeywords").addEventListener("keydown", (e) => { if (e.key === "Enter") quickCreate(); });

    // Presets
    document.getElementById("addPresets").addEventListener("click", addPresets);

    // Toggle onlyMine
    document.getElementById("onlyMine").addEventListener("change", async (e) => {
      await store.setSetting("onlyMine", e.target.checked).catch(() => {});
    });

    // Folder list: edit / delete
    document.getElementById("folderList").addEventListener("click", async (e) => {
      const editBtn = e.target.closest("[data-edit]");
      const delBtn = e.target.closest("[data-del]");
      if (editBtn) {
        const f = folders.find((x) => x.ext_id === editBtn.dataset.edit);
        if (f) openEditor(f);
      } else if (delBtn) {
        if (!confirm("Удалить папку?")) return;
        await store.deleteFolder(delBtn.dataset.del).catch(() => {});
        await refresh();
      }
    });

    // Editor back button
    document.getElementById("editorBack").addEventListener("click", closeEditor);

    // Editor: save / delete / cancel
    document.getElementById("saveFolder").addEventListener("click", async () => {
      const folder = readForm();
      await store.saveFolder(folder).catch((e) => alert("Ошибка: " + e.message));
      closeEditor();
      await refresh();
    });
    document.getElementById("deleteFolder").addEventListener("click", async () => {
      if (!editingExtId || !confirm("Удалить папку?")) return;
      await store.deleteFolder(editingExtId).catch(() => {});
      closeEditor();
      await refresh();
    });
    document.getElementById("cancelEdit").addEventListener("click", closeEditor);

    // Chat search
    document.getElementById("chatSearch").addEventListener("input", renderChatSelects);

    // Chat type filters
    document.getElementById("cfAll").addEventListener("change", () => {
      ["cfGroup", "cfChannel", "cfBot", "cfPrivate"].forEach(id => {
        document.getElementById(id).checked = false;
      });
      renderChatSelects();
    });

    ["cfGroup", "cfChannel", "cfBot", "cfPrivate"].forEach(id => {
      document.getElementById(id).addEventListener("change", () => {
        document.getElementById("cfAll").checked = false;
        renderChatSelects();
      });
    });

    // Chat selection - event delegation
    document.getElementById("chatIncludeList").addEventListener("change", (e) => {
      if (e.target.type === "checkbox") readChatSelections();
    });
    document.getElementById("chatExcludeList").addEventListener("change", (e) => {
      if (e.target.type === "checkbox") readChatSelections();
    });
  }

  main();
})();
