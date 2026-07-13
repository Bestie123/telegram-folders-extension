/**
 * content.js — боковая панель папок для Telegram Web K.
 *
 * ИСПРАВЛЕНИЯ v2:
 * - Event delegation через capture phase (isolated world safe)
 * - passesFolder: пустые фильтры НЕ матчат все чаты
 * - poll: перерисовка только при реальных изменениях
 * - mount: правильный поиск колонки чатов
 * - fallback: если sidebar уже есть — перевязываем события
 */
(function () {
  "use strict";

  // ===== GUARD: не инжектировать дважды =====
  if (window.__tgFoldersV2) return;
  window.__tgFoldersV2 = true;

  const SIDEBAR_ID = "tg-folders-sidebar";
  const POLL_MS = 5000;
  const CACHE_DEBOUNCE_MS = 3000;

  let store = null;
  let folders = [];
  let settings = {};
  let currentView = "all";
  let sidebarEl = null;
  let chatListEl = null;
  let cacheTimer = null;
  let pollTimer = null;
  let lastFoldersJSON = "";
  let lastSettingsJSON = "";
  let mounted = false;

  // ===== EVENT DELEGATION (работает изолированно) =====
  // Привязываем ОДИН раз, capture phase — перехватываем ДО Telegram
  document.addEventListener("click", handleClick, true);

  // Глобальные хуки (инициализируются после init)
  window.__tgFsSelectView = null;
  window.__tgFsAddFolder = null;
  window.__tgFsManage = null;
  window.__tgFsToggle = null;

  // ===== КОНТЕКСТНОЕ МЕНЮ ДЛЯ ЧАТОВ =====
  let ctxMenuEl = null;

  function handleClick(e) {
    const sb = document.getElementById(SIDEBAR_ID);
    const t = e.target;

    // Закрываем контекстное меню при любом клике
    if (ctxMenuEl && !ctxMenuEl.contains(t)) {
      ctxMenuEl.classList.remove("show");
      ctxMenuEl = null;
    }

    if (!sb) return;

    // Глазок (скрытие/показ папки)
    const eye = t.closest(".tg-fs-eye");
    if (eye && sb.contains(eye)) {
      e.preventDefault();
      e.stopPropagation();
      toggleFolderVisibility(eye.dataset.eyeFolder);
      return;
    }

    // Скрытая папка (восстановление при клике)
    const hiddenItem = t.closest(".tg-fs-hidden-item");
    if (hiddenItem && sb.contains(hiddenItem)) {
      e.preventDefault();
      e.stopPropagation();
      const view = hiddenItem.dataset.view;
      if (view && view.startsWith("hidden_")) {
        const folderId = view.replace("hidden_", "");
        toggleFolderVisibility(folderId);
      }
      return;
    }

    // Папка
    const item = t.closest(".tg-fs-item");
    if (item && sb.contains(item)) {
      e.preventDefault();
      e.stopPropagation();
      const view = item.dataset.view;
      if (view && typeof __tgFsSelectView === "function") __tgFsSelectView(view);
      return;
    }

    // + Новая папка
    if (t.closest(".tg-fs-add") && sb.contains(t)) {
      e.preventDefault();
      e.stopPropagation();
      if (typeof __tgFsAddFolder === "function") __tgFsAddFolder();
      return;
    }

    // Управление
    if (t.closest(".tg-fs-manage") && sb.contains(t)) {
      e.preventDefault();
      e.stopPropagation();
      if (typeof __tgFsManage === "function") __tgFsManage();
      return;
    }

    // Тоггл
    if (t.closest(".tg-fs-toggle") && sb.contains(t)) {
      e.preventDefault();
      if (typeof __tgFsToggle === "function") __tgFsToggle();
      return;
    }
  }

  // ===== СКРЫТИЕ/ПОКАЗ ПАПОК =====
  async function toggleFolderVisibility(extId) {
    const hidden = new Set(settings.hiddenFolderIds || []);
    if (hidden.has(extId)) {
      hidden.delete(extId);
    } else {
      hidden.add(extId);
    }
    settings.hiddenFolderIds = Array.from(hidden);
    try {
      await store.setSetting("hiddenFolderIds", settings.hiddenFolderIds);
    } catch (e) {}
    renderList();
    if (currentView === extId) {
      currentView = "all";
      applyFilter();
    }
  }

  // ===== КОНТЕКСТНОЕ МЕНЮ ДЛЯ ЧАТОВ (правый клик) =====
  window.__tgShowCtxMenu = null; // для отладки

  function showCtxMenu(chatEl, x, y) {
    try {
      closeCtxMenu();

      const chatKey = getKey(chatEl);
      const title = getTitle(chatEl);
      if (!chatKey) return;

      const menu = document.createElement("div");
      menu.className = "tg-fs-ctx";
      menu.style.left = Math.min(x, window.innerWidth - 240) + "px";
      menu.style.top = Math.min(y, window.innerHeight - 300) + "px";

    // Заголовок
    const titleEl = document.createElement("div");
    titleEl.className = "tg-fs-ctx-title";
    titleEl.textContent = title || chatKey;
    menu.appendChild(titleEl);

    menu.appendChild(document.createElement("hr")).className = "tg-fs-ctx-sep";

    // Все папки
    folders.forEach((f) => {
      if (f.enabled === false) return;
      const include = f.include_chats || [];
      const exclude = f.exclude_chats || [];
      const isIncluded = include.includes(chatKey);
      const isExcluded = exclude.includes(chatKey);

      const item = document.createElement("div");
      item.className = "tg-fs-ctx-item" + (isIncluded ? " active" : "");
      item.innerHTML =
        '<span class="tg-fs-ctx-check">' + (isIncluded ? "☑" : "☐") + "</span>" +
        '<span class="tg-fs-ctx-name">' + esc(f.icon || "📁") + " " + esc(f.name) + "</span>";

      item.addEventListener("click", async (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        await toggleChatInFolder(chatKey, f);
        showCtxMenu(chatEl, x, y); // Перерисовать меню
      });

      menu.appendChild(item);
    });

    menu.appendChild(document.createElement("hr")).className = "tg-fs-ctx-sep";

    // Закрыть
    const closeItem = document.createElement("div");
    closeItem.className = "tg-fs-ctx-item";
    closeItem.innerHTML = '<span class="tg-fs-ctx-check">✕</span><span class="tg-fs-ctx-name">Закрыть</span>';
    closeItem.addEventListener("click", (ev) => {
      ev.preventDefault();
      closeCtxMenu();
    });
    menu.appendChild(closeItem);

    document.body.appendChild(menu);
    ctxMenuEl = menu;
    setTimeout(() => menu.classList.add("show"), 10);
    } catch (e) {
      console.error("[TG-Folders] showCtxMenu error:", e);
    }
  }

  window.__tgShowCtxMenu = showCtxMenu;

  function closeCtxMenu() {
    if (ctxMenuEl) {
      ctxMenuEl.classList.remove("show");
      ctxMenuEl = null;
    }
  }

  async function toggleChatInFolder(chatKey, folder) {
    const include = folder.include_chats || [];
    const exclude = folder.exclude_chats || [];
    const idx = include.indexOf(chatKey);

    if (idx >= 0) {
      include.splice(idx, 1);
    } else {
      include.push(chatKey);
    }

    try {
      await store.saveFolder({
        ext_id: folder.ext_id,
        include_chats: include,
        exclude_chats: exclude,
      });
      folders = await store.listFolders().catch(() => folders);
      lastFoldersJSON = JSON.stringify(folders);
      applyFilter();
    } catch (e) {
      console.error("[TG-Folders] toggleChatInFolder error:", e);
    }
  }

  // ===== ОБЪЕДИНЁННОЕ МЕНЮ: Telegram + наши папки =====
  function setupContextMenu() {
    document.addEventListener("contextmenu", (e) => {
      const chatRow = e.target.closest(".chatlist-chat");
      if (!chatRow) return;
      // Ждём пока Telegram отрисует своё меню
      setTimeout(() => injectFoldersIntoTelegramMenu(chatRow), 150);
    }, true);
  }

  function injectFoldersIntoTelegramMenu(chatEl) {
    // Удаляем предыдущие наши элементы
    document.querySelectorAll(".tg-fs-ctx-injected").forEach(el => el.remove());
    document.querySelectorAll(".tg-fs-submenu").forEach(el => el.remove());

    // Данные чата
    const pidEl = chatEl.querySelector("[data-peer-id]") || chatEl;
    const pid = chatEl.getAttribute("data-peer-id") || (pidEl && pidEl.getAttribute("data-peer-id"));
    const titleEl = chatEl.querySelector(".peer-title");
    const title = titleEl ? titleEl.textContent.trim() : "";
    const chatKey = pid ? "peer_" + pid : "t_" + title.slice(0, 40);
    if (!chatKey) return;

    // Ищем контекстное меню Telegram
    let tgMenu = null;
    for (const el of document.querySelectorAll("div")) {
      if (el.classList.contains("tg-fs-ctx")) continue;
      const s = window.getComputedStyle(el);
      if (s.position !== "fixed") continue;
      if (el.offsetHeight < 50 || el.offsetWidth < 80) continue;
      const t = el.textContent || "";
      if (t.includes("Открыть") || t.includes("архив") || t.includes("Прочитан") || t.includes("Закреп")) {
        tgMenu = el;
        break;
      }
    }
    if (!tgMenu) return;

    // Разделитель
    const sep = document.createElement("div");
    sep.className = "tg-fs-ctx-injected";
    sep.style.cssText = "height:1px;background:#e6e6e6;margin:4px 0;";
    tgMenu.appendChild(sep);

    // Пункт "📁 Мои папки" со стрелкой
    const menuItem = document.createElement("div");
    menuItem.className = "tg-fs-ctx-injected";
    menuItem.style.cssText = "display:flex;align-items:center;gap:8px;padding:7px 14px;cursor:pointer;white-space:nowrap;transition:background 0.1s;position:relative;";
    menuItem.innerHTML = '<span style="font-size:14px;">📁</span><span style="flex:1;">Мои папки</span><span style="font-size:10px;color:#999;">▶</span>';
    menuItem.addEventListener("mouseenter", () => { menuItem.style.background = "#f1f1f1"; });
    menuItem.addEventListener("mouseleave", () => { menuItem.style.background = ""; });

    // Подменю с папками
    let submenu = null;

    menuItem.addEventListener("mouseenter", () => {
      // Удаляем старое подменю
      document.querySelectorAll(".tg-fs-submenu").forEach(el => el.remove());

      submenu = document.createElement("div");
      submenu.className = "tg-fs-submenu tg-fs-ctx-injected";
      submenu.style.cssText = "position:fixed;z-index:201;background:#fff;border:1px solid #e6e6e6;border-radius:8px;box-shadow:0 4px 24px rgba(0,0,0,0.18);padding:6px 0;min-width:200px;max-width:300px;";

      // Каждая папка
      folders.forEach((f) => {
        if (f.enabled === false) return;
        const include = f.include_chats || [];
        const isIncluded = include.includes(chatKey);

        const item = document.createElement("div");
        item.style.cssText = "display:flex;align-items:center;gap:8px;padding:7px 14px;cursor:pointer;white-space:nowrap;transition:background 0.1s;";
        item.innerHTML =
          '<span style="flex:0 0 18px;text-align:center;font-size:14px;">' + (isIncluded ? "☑" : "☐") + "</span>" +
          '<span style="flex:1 1 auto;overflow:hidden;text-overflow:ellipsis;">' + (f.icon || "📁") + " " + (f.name) + "</span>";

        item.addEventListener("mouseenter", () => { item.style.background = "#f1f1f1"; });
        item.addEventListener("mouseleave", () => { item.style.background = ""; });

        item.addEventListener("click", async (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          const inc = f.include_chats || [];
          const idx = inc.indexOf(chatKey);
          if (idx >= 0) inc.splice(idx, 1);
          else inc.push(chatKey);
          try {
            await store.saveFolder({ ext_id: f.ext_id, include_chats: inc, exclude_chats: f.exclude_chats || [] });
            folders = await store.listFolders().catch(() => folders);
            lastFoldersJSON = JSON.stringify(folders);
            applyFilter();
          } catch (err) {}
          // Закрываем всё
          tgMenu.style.display = "none";
          document.querySelectorAll(".tg-fs-submenu").forEach(el => el.remove());
        });

        submenu.appendChild(item);
      });

      // Позиция подменю — справа от родителя
      const menuRect = tgMenu.getBoundingClientRect();
      submenu.style.left = (menuRect.right + 4) + "px";
      submenu.style.top = menuRect.top + "px";

      // Если не влезает справа — mở слева
      if (menuRect.right + 220 > window.innerWidth) {
        submenu.style.left = (menuRect.left - 220) + "px";
      }

      document.body.appendChild(submenu);
    });

    menuItem.addEventListener("mouseleave", () => {
      // Небольшая задержка чтобы перейти в подменю
      setTimeout(() => {
        if (submenu && !submenu.matches(":hover")) {
          submenu.remove();
        }
      }, 200);
    });

    tgMenu.appendChild(menuItem);
  }

  // ===== ИНИЦИАЛИЗАЦИЯ =====
  async function init() {
    try {
      store = await new TGStore().init();
    } catch (e) {
      console.error("[TG-Folders] Store init failed:", e);
      return;
    }

    try {
      [folders, settings] = await Promise.all([
        store.listFolders().catch(() => []),
        store.getSettings().catch(() => ({})),
      ]);
    } catch (e) {
      console.warn("[TG-Folders] Data load error:", e);
    }

    lastFoldersJSON = JSON.stringify(folders);
    lastSettingsJSON = JSON.stringify(settings);

    // Привязываем реальные функции к хукам
    window.__tgFsSelectView = selectView;
    window.__tgFsAddFolder = addFolder;
    window.__tgFsManage = openManage;
    window.__tgFsToggle = toggleMine;

    // Следим за системной темой
    initThemeObserver();

    waitForChatList();
    pollTimer = setInterval(poll, POLL_MS);
    setupContextMenu();
  }

  // ===== ТЕМА =====
  async function initThemeObserver() {
    // Читаем сохранённую тему из chrome.storage
    const saved = await chrome.storage.local.get("theme");
    const savedTheme = saved.theme;
    
    function applyTheme(isDark) {
      if (isDark) {
        document.documentElement.classList.add("theme-dark");
      } else {
        document.documentElement.classList.remove("theme-dark");
      }
    }

    // Приоритет: сохранённая > системная
    if (savedTheme === "dark") {
      applyTheme(true);
    } else if (savedTheme === "light") {
      applyTheme(false);
    } else {
      // Используем системную тему
      const mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
      applyTheme(mediaQuery.matches);
      mediaQuery.addEventListener("change", (e) => {
        applyTheme(e.matches);
      });
    }

    // Слушаем изменения в chrome.storage (когда popup меняет тему)
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === "local" && changes.theme) {
        const newTheme = changes.theme.newValue;
        if (newTheme === "dark") {
          applyTheme(true);
        } else if (newTheme === "light") {
          applyTheme(false);
        } else {
          // Если тема удалена — используем системную
          const mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
          applyTheme(mediaQuery.matches);
        }
      }
    });
  }

  // ===== ПОИСК ЧАТОВ =====
  // Используем TGChatScanner.findChatList() для поиска ul.chatlist
  function waitForChatList() {
    const tryMount = () => {
      const found = (window.TGChatScanner && TGChatScanner.findChatList)
        ? TGChatScanner.findChatList()
        : findChatListFallback();
      if (!found) return false;
      chatListEl = found;
      if (!mounted) {
        mountSidebar();
        mounted = true;
      }
      applyFilter();
      startObserver();
      scheduleCache();
      return true;
    };

    if (tryMount()) return;

    // Ждём появления с retry
    let retries = 0;
    const interval = setInterval(() => {
      retries++;
      if (tryMount()) {
        clearInterval(interval);
      } else if (retries >= 30) {
        clearInterval(interval);
        showDiag("Чаты не найдены. Обновите страницу.");
      }
    }, 2000);
  }

  function findChatListFallback() {
    const ul = document.querySelector("ul.chatlist.virtual-chatlist");
    if (ul && ul.children.length > 0) return ul;
    const sample = document.querySelector(".chatlist-chat");
    if (sample) {
      let p = sample.parentElement;
      while (p && document.body.contains(p)) {
        if (p.tagName === "UL" && p.classList.contains("chatlist")) return p;
        p = p.parentElement;
      }
    }
    return null;
  }

  // ===== МОНТАЖ SIDEBAR =====
  function mountSidebar() {
    sidebarEl = createSidebarDOM();
    
    // Ищем правильный контейнер для вставки
    // Telegram Web K: #main-columns содержит sidebar-left и chat-col
    const mainColumns = document.getElementById("main-columns");
    const sidebarLeft = document.querySelector(".sidebar-left, [class*='sidebar-left']");
    
    if (mainColumns) {
      // Вставляем sidebar в начало main-columns перед sidebar-left
      mainColumns.insertBefore(sidebarEl, mainColumns.firstChild);
      // Добавляем класс для flex layout
      mainColumns.style.display = "flex";
      mainColumns.style.flexDirection = "row";
    } else if (sidebarLeft) {
      // Вставляем перед sidebar-left
      sidebarLeft.parentNode.insertBefore(sidebarEl, sidebarLeft);
    } else {
      // Fallback: вставляем в body
      document.body.appendChild(sidebarEl);
    }

    renderList();
  }

  function createSidebarDOM() {
    const root = document.createElement("div");
    root.id = SIDEBAR_ID;
    root.innerHTML = [
      '<div class="tg-fs-header">',
      '  <span class="tg-fs-title">Папки</span>',
      '  <button class="tg-fs-toggle" title="Только мои папки">★</button>',
      "</div>",
      '<div class="tg-fs-list"></div>',
      '<div class="tg-fs-diag" style="display:none"></div>',
      '<div class="tg-fs-footer">',
      '  <button class="tg-fs-add">+ Новая папка</button>',
      '  <button class="tg-fs-manage">⚙ Управление</button>',
      "</div>",
    ].join("\n");
    return root;
  }

  // ===== РЕНДЕР СПИСКА =====
  function renderList() {
    if (!sidebarEl) return;
    const box = sidebarEl.querySelector(".tg-fs-list");
    if (!box) return;

    const onlyMine = !!settings.onlyMine;
    const hiddenIds = new Set(settings.hiddenFolderIds || []);
    const frag = document.createDocumentFragment();

    // Все чаты
    frag.appendChild(makeItem("all", "💬", "Все чаты"));
    frag.appendChild(makeItem("all_auto_hide", "🙈", "Все чаты (авто)"));

    // Папки Telegram
    const tg = folders.filter((f) => f.source === "telegram" && f.enabled !== false);
    const my = folders.filter((f) => f.source !== "telegram" && f.enabled !== false);

    if (!onlyMine && tg.length) {
      frag.appendChild(makeGroup("Папки Telegram"));
      tg.forEach((f) => {
        const item = makeItem(f.ext_id, f.icon || "📁", f.name);
        if (hiddenIds.has(f.ext_id)) item.style.display = "none";
        frag.appendChild(item);
      });
    }
    if (my.length) {
      frag.appendChild(makeGroup("Мои папки"));
      my.forEach((f) => {
        const item = makeItem(f.ext_id, f.icon || "📁", f.name);
        if (hiddenIds.has(f.ext_id)) item.style.display = "none";
        frag.appendChild(item);
      });
    }

    // Без папки
    frag.appendChild(makeItem("none", "📭", "Без папки"));

    // Скрытые папки (восстановление)
    if (hiddenIds.size > 0) {
      frag.appendChild(makeGroup("Скрытые папки"));
      folders.forEach((f) => {
        if (!hiddenIds.has(f.ext_id)) return;
        const item = makeItem("hidden_" + f.ext_id, f.icon || "📁", f.name);
        item.classList.add("tg-fs-hidden-item");
        // Кнопка восстановления
        const restoreBtn = document.createElement("button");
        restoreBtn.className = "tg-fs-eye tg-fs-eye-restore";
        restoreBtn.title = "Показать папку";
        restoreBtn.textContent = "👁";
        restoreBtn.dataset.eyeFolder = f.ext_id;
        item.appendChild(restoreBtn);
        frag.appendChild(item);
      });
    }

    // Подсветка
    box.innerHTML = "";
    box.appendChild(frag);
    box.querySelectorAll(".tg-fs-item").forEach((el) => {
      el.classList.toggle("active", el.dataset.view === currentView);
    });

    // Добавляем глазки к видимым папкам (не к "Все чаты", "Без папки" и скрытым)
    box.querySelectorAll(".tg-fs-item:not(.tg-fs-hidden-item)").forEach((el) => {
      const view = el.dataset.view;
      if (view === "all" || view === "none" || view.startsWith("hidden_")) return;
      const eye = document.createElement("button");
      eye.className = "tg-fs-eye";
      eye.title = "Скрыть папку";
      eye.textContent = "👁";
      eye.dataset.eyeFolder = view;
      el.appendChild(eye);
    });

    // Тоггл
    const toggle = sidebarEl.querySelector(".tg-fs-toggle");
    if (toggle) toggle.classList.toggle("active", onlyMine);
  }

  function makeItem(view, icon, name) {
    const d = document.createElement("div");
    d.className = "tg-fs-item";
    d.dataset.view = view;
    d.innerHTML =
      '<span class="tg-fs-icon">' + esc(icon) + "</span>" +
      '<span class="tg-fs-name"></span>';
    d.querySelector(".tg-fs-name").textContent = name;
    return d;
  }

  function makeGroup(text) {
    const d = document.createElement("div");
    d.className = "tg-fs-group";
    d.textContent = text;
    return d;
  }

  function esc(s) {
    return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }

  // ===== ДЕЙСТВИЯ =====
  function selectView(view) {
    currentView = view;
    renderList();
    applyFilter();
  }

  async function addFolder() {
    // Создаём модальное окно вместо prompt()
    const modal = document.createElement("div");
    modal.className = "tg-fs-modal";
    modal.innerHTML = [
      '<div class="tg-fs-modal-overlay"></div>',
      '<div class="tg-fs-modal-content">',
      '  <h3>Новая папка</h3>',
      '  <label>Название</label>',
      '  <input type="text" class="tg-fs-modal-input" placeholder="Моя папка" autofocus />',
      '  <label>Ключевые слова (через запятую)</label>',
      '  <input type="text" class="tg-fs-modal-input tg-fs-modal-kw" placeholder="работа, проект" />',
      '  <div class="tg-fs-modal-actions">',
      '    <button class="tg-fs-modal-cancel">Отмена</button>',
      '    <button class="tg-fs-modal-ok">Создать</button>',
      '  </div>',
      '</div>',
    ].join("\n");

    sidebarEl.appendChild(modal);
    await new Promise((r) => setTimeout(r, 50));
    modal.classList.add("show");

    const nameInput = modal.querySelector(".tg-fs-modal-input");
    const kwInput = modal.querySelector(".tg-fs-modal-kw");
    nameInput.focus();

    return new Promise((resolve) => {
      const cleanup = () => {
        modal.classList.remove("show");
        setTimeout(() => modal.remove(), 200);
      };

      modal.querySelector(".tg-fs-modal-overlay").addEventListener("click", () => {
        cleanup();
        resolve();
      });

      modal.querySelector(".tg-fs-modal-cancel").addEventListener("click", () => {
        cleanup();
        resolve();
      });

      modal.querySelector(".tg-fs-modal-ok").addEventListener("click", async () => {
        const name = nameInput.value.trim();
        if (!name) { nameInput.focus(); return; }
        const kw = kwInput.value.trim();
        const filters = {};
        if (kw) {
          filters.keywords = kw.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
        }
        cleanup();
        try {
          await store.saveFolder({
            name,
            source: "custom",
            icon: "📁",
            filters,
            include_chats: [],
            exclude_chats: [],
            enabled: true,
          });
          folders = await store.listFolders().catch(() => folders);
          lastFoldersJSON = JSON.stringify(folders);
          currentView = folders[folders.length - 1]?.ext_id || "all";
          renderList();
          applyFilter();
        } catch (e) {
          alert("Ошибка: " + e.message);
        }
        resolve();
      });

      nameInput.addEventListener("keydown", (e) => {
        if (e.key === "Enter") kwInput.focus();
        if (e.key === "Escape") { cleanup(); resolve(); }
      });

      kwInput.addEventListener("keydown", (e) => {
        if (e.key === "Enter") modal.querySelector(".tg-fs-modal-ok").click();
        if (e.key === "Escape") { cleanup(); resolve(); }
      });
    });
  }

  function openManage() {
    const url = chrome.runtime.getURL("popup.html");
    if (url) {
      window.open(url, "_blank", "width=420,height=650");
    }
  }

  async function toggleMine() {
    settings.onlyMine = !settings.onlyMine;
    try {
      await store.setSetting("onlyMine", settings.onlyMine);
    } catch (e) {}
    renderList();
  }

  // ===== ФИЛЬТРАЦИЯ =====
  let filterGuard = false;

  function applyFilter() {
    if (!chatListEl || filterGuard) return;
    filterGuard = true;
    try {
    const items = scanChats(chatListEl);
    if (!items.length) return;

    let matchedAny = null;
    if (currentView === "none") {
      matchedAny = new Set();
      folders.forEach((f) => {
        if (f.enabled === false) return;
        items.forEach((it) => {
          if (passesFolder(it, f)) matchedAny.add(it.chatKey);
        });
      });
    }

    items.forEach((it) => {
      let show = true;
      if (currentView === "all") {
        show = true;
      } else if (currentView === "all_auto_hide") {
        // Автоскрытие: показываем только если чат НЕ входит ни в одну папку
        const assigned = new Set();
        folders.forEach(f => {
          if (f.enabled !== false) {
             (f.include_chats || []).forEach(k => assigned.add(k));
          }
        });
        show = !assigned.has(it.chatKey);
      } else if (currentView === "none") {
        show = !matchedAny.has(it.chatKey);
      } else {
        const f = folders.find((x) => x.ext_id === currentView);
        show = f ? passesFolder(it, f) : true;
      }
      if (!show) {
        it.el.style.display = "none";
        it.el.style.transform = "";
        it.el.style.height = "";
        it.el.style.padding = "";
        it.el.style.margin = "";
      } else {
        it.el.style.display = "";
        it.el.style.height = "";
        it.el.style.padding = "";
        it.el.style.margin = "";
      }
    });

    // Сдвигаем видимые чаты вверх (transform: translateY) чтобы заполнить пустоту
    // Проходим по всем элементам чата в DOM (включая hidden)
    let hiddenBefore = 0;
    Array.from(chatListEl.querySelectorAll('.chatlist-chat')).forEach(el => {
      const isVisible = el.style.display !== 'none';
      if (isVisible && currentView !== "all") {
        // Сдвигаем вверх на высоту скрытых чатов перед этим
        const shift = hiddenBefore * 72;
        if (shift > 0) {
          el.style.transform = 'translateY(-' + shift + 'px)';
          el.style.zIndex = '10';
        } else {
          el.style.transform = '';
          el.style.zIndex = '';
        }
      } else if (!isVisible) {
        hiddenBefore++;
        el.style.transform = '';
        el.style.zIndex = '';
      } else {
        // "Все чаты" — сбрасываем всё
        el.style.transform = '';
        el.style.zIndex = '';
      }
    });

    // Триггерим scroll чтобы Telegram пересчитал виртуальный список
    if (chatListEl) {
      chatListEl.dispatchEvent(new Event("scroll", { bubbles: true }));
      // Также триггерим resize на контейнере
      const container = chatListEl.closest(".scrollable-y, .chatlist-container, [class*='scroll']");
      if (container) container.dispatchEvent(new Event("scroll", { bubbles: true }));
    }

    // Обновляем счётчики непрочитанных на папках
    updateFolderCounters();
    } finally { filterGuard = false; }
  }

  // ===== ЖИВЫЕ СЧЁТЧИКИ НЕПРОЧИТАННЫХ НА ПАПКАХ =====
  function updateFolderCounters() {
    if (!sidebarEl || !chatListEl) return;

    // Сканируем все чаты и считаем unread для каждой папки
    const items = scanChats(chatListEl);
    const unreadByFolder = {};

    folders.forEach((f) => {
      if (f.enabled === false) return;
      let count = 0;
      items.forEach((it) => {
        if (it.isUnread && passesFolder(it, f)) count++;
      });
      unreadByFolder[f.ext_id] = count;
    });

    // Также считаем для "Непрочитанные" (все unread)
    let totalUnread = 0;
    items.forEach((it) => { if (it.isUnread) totalUnread++; });

    // Обновляем badges в sidebar
    const sidebarItems = sidebarEl.querySelectorAll(".tg-fs-item");
    sidebarItems.forEach((el) => {
      const view = el.dataset.view;
      if (!view || view === "all" || view === "none") return;

      const count = unreadByFolder[view] || 0;
      let badge = el.querySelector(".tg-fs-badge");

      if (count > 0) {
        if (!badge) {
          badge = document.createElement("span");
          badge.className = "tg-fs-badge";
          el.appendChild(badge);
        }
        badge.textContent = count;
      } else {
        if (badge) badge.remove();
      }
    });
  }

  function scanChats(list) {
    // Используем TGChatScanner.findItems если доступен, иначе fallback
    const rows = (window.TGChatScanner && TGChatScanner.findItems)
      ? TGChatScanner.findItems(list)
      : Array.from(list.querySelectorAll(".chatlist-chat, archive-dialog"));
    return rows
      .map((el) => {
        const title = getTitle(el);
        if (!title) return null;
        return {
          el,
          chatKey: getKey(el),
          title,
          isUnread: hasUnreadBadge(el),
          isMuted: hasMutedIcon(el),
          isFavorite: /избранн|saved/i.test(title),
          type: guessType(el),
        };
      })
      .filter(Boolean);
  }

  function getTitle(el) {
    // Приоритет: .peer-title (стабильный), затем [class*='_Title_'] (fallback)
    const t = el.querySelector(".peer-title");
    if (t && t.textContent.trim()) return t.textContent.trim();
    const t2 = el.querySelector("[class*='_Title_']");
    return t2?.textContent?.trim() || "";
  }

  function getKey(el) {
    // Используем TGChatScanner.computeChatKey если доступен
    if (window.TGChatScanner && TGChatScanner.computeChatKey) {
      return TGChatScanner.computeChatKey(el);
    }
    const pid = el.querySelector("[data-peer-id]");
    if (pid) return "p_" + pid.getAttribute("data-peer-id");
    return "t_" + (getTitle(el) || "").slice(0, 40);
  }

  function hasUnreadBadge(el) {
    // Telegram Web K: div.dialog-subtitle-badge.dialog-subtitle-badge-unread
    if (el.querySelector('.dialog-subtitle-badge.dialog-subtitle-badge-unread')) return true;
    // Fallback: элемент с _UnreadBadge_ в имени класса (любой тег)
    if (el.querySelector('[class*="_UnreadBadge_"]')) return true;
    // Fallback: .dialog-subtitle-badge с числом (бейдж с количеством)
    for (const s of el.querySelectorAll(".dialog-subtitle-badge")) {
      const txt = s.textContent.trim();
      if (/^\d+[KkMm]?$/.test(txt)) return true;
    }
    // Fallback: жирный шрифт заголовка (непрочитанное)
    const title = el.querySelector(".peer-title");
    if (title) {
      const fw = window.getComputedStyle(title).fontWeight;
      if (parseInt(fw, 10) >= 600) return true;
    }
    return false;
  }

  function hasMutedIcon(el) {
    return !!(
      el.querySelector('[class*="_Muted_"]') ||
      el.querySelector('[class*="dialog-muted-icon"]') ||
      el.querySelector('.muted') ||
      el.querySelector('[class*="muted"]')
    );
  }

  function guessType(el) {
    // Telegram Web K: определяем тип по data-peer-id
    // Отрицательный ID = канал/группа/супергруппа, положительный = личный чат/бот
    const pidEl = el.querySelector("[data-peer-id]") || el;
    const pid = el.getAttribute("data-peer-id") || (pidEl && pidEl.getAttribute("data-peer-id"));
    if (pid) {
      const num = parseInt(pid, 10);
      if (num < 0) return "group"; // каналы и группы имеют отрицательный ID
      return "private"; // личные чаты и боты имеют положительный ID
    }
    // Fallback: проверяем иконки
    if (el.querySelector('[class*="channel"]')) return "channel";
    if (el.querySelector('[class*="group"]') || el.querySelector('[class*="supergroup"]'))
      return "group";
    if (el.querySelector('[class*="bot"]')) return "bot";
    return "private";
  }

  // ===== ЛОГИКА ПАПОК =====
  function passesFolder(it, f) {
    const fl = f.filters || {};
    const include = f.include_chats || [];
    const exclude = f.exclude_chats || [];

    // Исключение всегда побеждает
    if (exclude.includes(it.chatKey)) return false;

    // Ручное включение — чат в папке
    if (include.includes(it.chatKey)) return true;

    // Проверяем есть ли хотя бы один фильтр
    const hasTypeFilter = fl.types && fl.types.length > 0;
    const hasKeywordFilter = fl.keywords && fl.keywords.length > 0;
    const hasBooleanFilter = fl.unreadOnly || fl.mutedOnly || fl.favoritesOnly;

    // Нет ни одного фильтра → папка пустая (только ручной список)
    if (!hasTypeFilter && !hasKeywordFilter && !hasBooleanFilter) return false;

    // Применяем фильтры
    return passesFilters(it, fl);
  }

  function passesFilters(it, fl) {
    if (fl.unreadOnly && !it.isUnread) return false;
    if (fl.mutedOnly && !it.isMuted) return false;
    if (fl.favoritesOnly && !it.isFavorite) return false;
    if (fl.types && fl.types.length && !fl.types.includes(it.type)) return false;
    if (fl.keywords && fl.keywords.length) {
      const title = (it.title || "").toLowerCase();
      if (!fl.keywords.some((k) => title.includes(k))) return false;
    }
    return true;
  }

  // ===== НАБЛЮДАТЕЛЬ =====
  function startObserver() {
    if (!chatListEl) return;
    const mo = new MutationObserver(() => {
      applyFilter();
      scheduleCache();
    });
    // Следим за всеми изменениями DOM + атрибутами style
    mo.observe(chatListEl, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["style", "class"]
    });
  }

  // ===== КЭШ =====
  function scheduleCache() {
    clearTimeout(cacheTimer);
    cacheTimer = setTimeout(cacheChats, CACHE_DEBOUNCE_MS);
  }

  async function cacheChats() {
    if (!chatListEl || !store) return;
    const items = scanChats(chatListEl);
    if (!items.length) return;
    try {
      await store.upsertChats(
        items.map((it) => ({
          chat_key: it.chatKey,
          title: it.title,
          type: it.type,
          is_muted: it.isMuted,
          is_unread: it.isUnread,
          is_favorite: it.isFavorite,
        }))
      );
    } catch (e) {}
  }

  // ===== ПОЛЛИНГ =====
  async function poll() {
    if (!store) return;
    try {
      const [f, s] = await Promise.all([
        store.listFolders().catch(() => null),
        store.getSettings().catch(() => null),
      ]);

      if (f) {
        const fj = JSON.stringify(f);
        if (fj !== lastFoldersJSON) {
          folders = f;
          lastFoldersJSON = fj;
          renderList();
          applyFilter();
        }
      }

      if (s) {
        const sj = JSON.stringify(s);
        if (sj !== lastSettingsJSON) {
          settings = s;
          lastSettingsJSON = sj;
          renderList();
        }
      }

      // Восстановить sidebar если Telegram его удалил
      if (!document.getElementById(SIDEBAR_ID) && chatListEl) {
        mounted = false;
        mountSidebar();
        mounted = true;
        applyFilter();
      }

      // Обновляем счётчики unread (всегда, даже без изменений в БД)
      updateFolderCounters();
    } catch (e) {}
  }

  // ===== ДИАГНОСТИКА =====
  function showDiag(msg) {
    const el = sidebarEl?.querySelector(".tg-fs-diag");
    if (el) {
      el.textContent = msg;
      el.style.display = "block";
    }
  }

  // ===== СТАРТ =====
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
