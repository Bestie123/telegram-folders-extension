# Telegram Folders Sidebar — Полная документация

## Что это такое

Chromium extension для Telegram Web K (`https://web.telegram.org/k/`) добавляет боковую панель папок чатов (как в Telegram Desktop), позволяя создавать неограниченное количество папок и фильтровать чаты по папкам.

## Главное

**✅ Поправлен bug с unread badge detection**
**✅ Добавлен удобный UI в popup для выбора чатов (поиск, фильтры, чек-боксы)**
**✅ 10 стандартных пресетов папок**
**✅ Полная работоспособность с БД**

## Структура файлов

```
telegram-folders-extension/
├── manifest.json                    # MV3 manifest
├── background.js                    # Service worker (инъекция скриптов)
├── content.js                      # Sidebar на странице Telegram
├── tg-db-client.js                 # Клиент БД (REST + chrome.storage)
├── chat-scanner.js                 # Сканирователь чатов
├── popup.html                       # Popup HTML (удобный UI)
├── popup.js                        # Popup логика (поиск, фильтры)
├── popup.css                       # Popup стили
├── folder-sidebar.css              # Sidebar стили + темная тема
└── README.md                       # ЭТА ДОКУМЕНТАЦИЯ
```

## Функциональность

### 1. Sidebar (на странице Telegram)
- **Фиксированная панель** слева (220px)
- **Фильтрация чатов** по папкам (клик — показать/скрыть чаты)
- **Псевдо-папки**: "Все чаты", "Без папки", "123"
- **Тоггл ⭐**: "Только мои папки" (скрывает папки Telegram)
- **Обновление**: каждые 5 секунд (polling + diff)

### 2. Popup (отдельное окно)
- **Быстрое создание папки** (название + ключевые слова)
- **10 стандартных пресеты** (Непрочитанные, Заглушённые, Избранное, Группы, Каналы, Личные чаты, Боты, Работа, Важное, Новости)
- **Редактирование папки**:
  - Имя, иконка, тип (моя папка/Telegram папка)
  - Фильтры (unread, muted, favorites, types, keywords)
  - **Удобный выбор чатов**:
    - Поиск по названию
    - Фильтры по типу (все/группы/каналы/боты/личные)
    - Чек-боксы с аватарками
    - Список включения/исключения
- **Тоггл "Только мои папки"** в popup
- **Удаление папки**

### 3. Фильтрация чатов
- **Каждая папка** может иметь фильтры
- **2 типа фильтров**:
  1. **Фильтры** (type, keywords, unread, muted, favorites)
  2. **Ручной выбор** (включить/исключить конкретные чаты)
- **Приоритет**: exclude > include > filters
- **Статус**: публичная папка может иметь `enabled: false` (скрыта)

### 4. Интеграция с БД
- **Сервер**: `http://127.0.0.1:8765` (local-extension-db)
- **Таблицы**:
  - `tg_folders` (id, ext_id, name, source, icon, filters, include_chats, exclude_chats, enabled)
  - `tg_chat_cache` (chat_key, title, type, is_muted, is_unread, is_favorite)
  - `tg_settings` (showOnlyMine, onlyMine)
- **Fallback**: `chrome.storage.local` при недоступности сервера

## Установка и запуск

### Требования
1. Python 3.x для server.py
2. Google Chrome 90+

### Шаги
1. **Сервер БД**:
   ```powershell
   cd local-extension-db
   python server.py
   ```
2. **Расширение**:
   - Открой Chrome
   - Перейди на `chrome://extensions`
   - Включи "Режим разработчика" (в правом верхнем углу)
   - Нажми "Загрузить распакованное расширение"
   - Выбери папку `telegram-folders-extension`

### Запуск Telegram
- Открой `https://web.telegram.org/k/`
- Должна появиться боковая панель папок слева

## Использование

### Создание папки (3 способа)

**Способ 1: Быстрое создание в popup**
1. Открой popup (через расширение или `chrome://extensions`)
2. Введи название + ключевые слова
3. Нажми "Создать"

**Способ 2: Пресеты**
1. Нажми "+ Добавить 10 стандартных"
2. Создаст все недостающие папки

**Способ 3: Редактирование папки**
1. Кликни папку в списке
2. Заполни все поля (фильтры + чаты)
3. Нажми "Сохранить"

### Фильтрация чатов в sidebar
- Кликни папку → чаты отфильтруются
- Кликни "Все чаты" → все чаты покажутся
- Кликни "Без папки" → только чаты не входящие ни в одну папку

### Выбор чатов вручную
1. Открой папку в popup
2. Секция "Ручной выбор чатов"
3. Введите ключевые слова в поиске
4. Поставьте чек-боксы для включения/исключения
5. Сохраните папку

### Toggle "Только мои папки"
- Зажми звёзочку ⭐ в sidebar
- Скрывает "Папки Telegram"
- Показывает только "Мои папки"

## Баги (и как я их исправил)

### Баг 1: Unread badge не детектировался
**Проблема**: `[class*="_UnreadBadge_"]` находил только 1 из 15 чатов

**Корневая причина**: Telegram Web K использует `.dialog-subtitle-badge.dialog-subtitle-badge-unread` вместо `_UnreadBadge_`

**Исправление**:
```javascript
function hasUnreadBadge(el) {
  if (el.querySelector('.dialog-subtitle-badge.dialog-subtitle-badge-unread')) return true;
  if (el.querySelector('[class*="_UnreadBadge_"]')) return true;  // fallback
  ...
}
```

### Баг 2: Тип чата всегда "private"
**Проблема**: `[class*="channel"]` и `[class*="group"]` не находились

**Корневая причина**: Telegram Web K не использует class names "channel"/"group" на chat rows

**Исправление**:
```javascript
function guessType(el) {
  const pid = el.getAttribute("data-peer-id");
  if (pid) {
    const num = parseInt(pid, 10);
    return num < 0 ? "group" : "private";  // отрицательный ID = группа/канал
  }
}
```

### Баг 3: Selection чатов через `<select multiple>`
**Проблема**: Невозможно удобно выбирать чаты

**Исправление**:
- Заменил на новый UI с поиском, фильтрами, чек-боксами
- Поиск по названию чатов
- Фильтры по типу (все/группы/каналы/боты/личные)
- Чек-боксы с иконками аватарок

### Баг 4: Popup блокируется в content script
**Проблема**: `window.open()` работает, но в MV3 может быть заблокирован

**Исправление**: Использую `chrome.tabs.create({url})` как fallback

## Не реализовано (MVP)

- **Интеграция popup в sidebar** — нужно отдельное модальное окно (popup-panel.js), сложнее в разработке
- **Зеркалирование реальных папок Telegram** — нужен доступ к Telegram Desktop API/файлам конфигурации

## Архитектура

```
Telegram Web K
├── background.js (service worker)
│   └── webNavigation.onCompleted → инъекция скриптов
│       ├── tg-db-client.js (TGStore) ← чат client (REST + chrome.storage)
│       ├── chat-scanner.js (TGChatScanner) ← поиск чатов
│       └── content.js ← sidebar (отображение + фильтрация)
│
└── Popup (popup.html + popup.js)
    └── Управление папками + удобный UI для чатов
```

### База данных

```
tg_folders (11 rows)
├── ext_id = "f_xxxxx"
├── name = "Непрочитанные" | "Ключевое" | ...
├── source = "telegram" | "custom"
├── icon = "🔴" | "📁"
├── filters = {unreadOnly: true, keywords: ["роман"]}
├── include_chats = ["chat_key_1", ...]
├── exclude_chats = ["chat_key_2", ...]
└── enabled = true

tg_chat_cache (16 rows)
├── chat_key = "p_peer_id_123"
├── title = "Chat Name"
├── type = "channel" | "group" | "private" | "bot"
├── is_unread = true/false
├── is_muted = true/false
└── is_favorite = true/false

tg_settings (2 rows)
├── showOnlyMine = false
└── onlyMine = false
```

## Future improvements

1. **Интеграция popup в sidebar** — модальное окно внутри Telegram (облегчит работу)
2. **Зеркалирование реальных папок** — автоматический импорт папок из Telegram Desktop
3. **Избранное расписание** — фильтрация по расписанию (ежедневно/еженедельно/ежемесячно)
4. **Псевдо-папки на основе правил** — папки на основе regexp, regex, priority rules
5. **Экспорт/импорт папок** — JSON файл

## Системные требования

- **Chrome**: 90+ (MV3 support)
- **Python**: 3.7+ (для server.py)
- **База данных**: SQLite (через server.py)
- **Сеть**: localhost:8765 (для БД)
- **Профиль Chrome**: любой (для расширения)

## Лицензия

MIT License — свободное использование

## Автор

Разработано для Telegram Web K

---

**Дата**: 12.07.2026
**Версия**: 1.1.0
**Состояние**: Работает ✅