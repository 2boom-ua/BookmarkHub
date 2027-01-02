// Chrome Manifest V3 new tab override script
// Copyright (c) 2boom 2026–2027

const appsGridEl = document.getElementById("appsGrid");
const emptyStateEl = document.getElementById("emptyState");
const noMatchesEl = document.getElementById("noMatches"); // [ADDED]
const toggleEditBtn = document.getElementById("toggleEditBtn");
const addFolderBtn = document.getElementById("addFolderBtn");
// [ADDED] Search input
const searchInput = document.getElementById("searchInput");
const searchSubmitBtn = document.getElementById("searchSubmitBtn"); // [ADDED]
const addFormEl = document.getElementById("addForm");
const formTitleEl = document.getElementById("formTitle");
const cancelAddBtn = document.getElementById("cancelAddBtn");
const shortcutNameInput = document.getElementById("shortcutName");
const shortcutUrlInput = document.getElementById("shortcutUrl");
const formErrorEl = document.getElementById("formError");

// [ADDED] Flat list of bookmarks with folder info, rebuilt on each load
let shortcutsState = [];
// [ADDED] Folder tree snapshot: [{ id, title, parentId, depth, path }]
let foldersState = [];
// [ADDED] Persisted visual order of bookmark and folder ids
let orderState = [];
// [ADDED] Collapsed folder ids, persisted in localStorage
let collapsedFoldersState = new Set();
try {
    const raw = localStorage.getItem("collapsedFolders");
    if (raw) {
        collapsedFoldersState = new Set(JSON.parse(raw));
    }
} catch (err) {
    // Ignore: cache is optional
}
let isEditMode = false;
let editingShortcutId = null;

let dragSession = null;
let suppressNextClickId = null;
// [ADDED] Suppress chrome.bookmarks events during our own operations
let isInternalOp = false;
// [ADDED] Current search query
let searchQuery = "";

// [ADDED]
function i18n(key, params) {
    const message = chrome.i18n.getMessage(key, params);
    return message || key;
}

// [ADDED]
function applyI18n() {
    const elements = document.querySelectorAll("[data-i18n], [data-i18n-tooltip], [data-i18n-aria-label], [data-i18n-placeholder]");
    for (const el of elements) {
        const textKey = el.getAttribute("data-i18n");
        if (textKey) {
            el.textContent = i18n(textKey);
        }
        const tooltipKey = el.getAttribute("data-i18n-tooltip");
        if (tooltipKey) {
            el.setAttribute("data-tooltip", i18n(tooltipKey));
        }
        const ariaKey = el.getAttribute("data-i18n-aria-label");
        if (ariaKey) {
            el.setAttribute("aria-label", i18n(ariaKey));
        }
        // [ADDED] Placeholder localization
        const placeholderKey = el.getAttribute("data-i18n-placeholder");
        if (placeholderKey) {
            el.setAttribute("placeholder", i18n(placeholderKey));
        }
    }
}

function normalizeUrl(rawUrl) {
    const trimmed = rawUrl.trim();
    if (!trimmed) {
        return null;
    }
    // [CHANGED] Prepend https:// only when there is no scheme ("host:port" is not a scheme)
    const withScheme = /^[a-z][a-z0-9+.-]*:(?!\d+(?:[\/?#]|$))/i.test(trimmed) ? trimmed : "https://" + trimmed;
    try {
        const parsed = new URL(withScheme);
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
            return null;
        }
        return parsed.href;
    } catch (err) {
        return null;
    }
}

// [ADDED] Letter icon for sites without a favicon
const LETTER_ICON_COLORS = ["#d93025", "#c5221f", "#b06000", "#188038", "#007b83", "#1a73e8", "#8430ce", "#c2185b"];

function getLetterIconDataUrl(item) {
    let host = "";
    try {
        host = new URL(item.url).hostname.replace(/^www\./, "");
    } catch (err) {
        host = item.url;
    }
    // First letter or digit of each word; dots do not split words
    const initials = String(item.name || "")
        .split(/[\s\-_,:;|•·–—()\[\]\/]+/)
        .map((word) => word.match(/[\p{L}\p{N}]/u))
        .filter(Boolean)
        .slice(0, 2)
        .map((match) => match[0]);
    const letters = (initials.join("") || Array.from(host)[0] || "?").toUpperCase();

    let hash = 0;
    for (const char of host) {
        hash = (hash * 31 + char.codePointAt(0)) >>> 0;
    }
    const color = LETTER_ICON_COLORS[hash % LETTER_ICON_COLORS.length];
    const fontSize = initials.length > 1 ? 28 : 36;
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64">' +
        '<circle cx="32" cy="32" r="32" fill="' + color + '"/>' +
        '<text x="32" y="32" dy="0.35em" text-anchor="middle" fill="#fff" font-family="system-ui, sans-serif" font-weight="600" font-size="' + fontSize + '">' +
        letters + '</text></svg>';
    return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
}

let defaultGlobeDataUrlPromise = null;
// [ADDED] url -> "browser" | "letter", so re-renders skip the globe check
const iconSourceCache = new Map();

function getBrowserFaviconUrl(targetUrl) {
    const url = new URL(chrome.runtime.getURL("/_favicon/"));
    url.searchParams.set("pageUrl", targetUrl);
    url.searchParams.set("size", "64");
    return url.toString();
}

function imageToDataUrl(imgEl) {
    const canvas = document.createElement("canvas");
    canvas.width = imgEl.naturalWidth || 16;
    canvas.height = imgEl.naturalHeight || 16;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
        return "";
    }
    ctx.drawImage(imgEl, 0, 0);
    return canvas.toDataURL("image/png");
}

function getDefaultGlobeDataUrl() {
    if (!defaultGlobeDataUrlPromise) {
        defaultGlobeDataUrlPromise = new Promise((resolve) => {
            const probe = new Image();
            probe.onload = () => {
                try {
                    resolve(imageToDataUrl(probe));
                } catch (err) {
                    resolve("");
                }
            };
            probe.onerror = () => resolve("");
            probe.src = getBrowserFaviconUrl("https://nonexistent.invalid");
        });
    }
    return defaultGlobeDataUrlPromise;
}

function resolveIconSrc(shortcut) {
    return getBrowserFaviconUrl(shortcut.url);
}

// [ADDED] Flatten chrome.bookmarks tree into folders and bookmarks with path info
function flattenBookmarkTree(nodes, parentPath, folders, bookmarks) {
    for (const node of nodes) {
        if (node.url) {
            const validUrl = normalizeUrl(node.url);
            if (!validUrl) {
                continue;
            }
            bookmarks.push({
                id: node.id,
                name: node.title || node.url,
                url: validUrl,
                parentId: node.parentId,
                index: node.index,
            });
        } else {
            const folderPath = parentPath ? parentPath + " / " + node.title : node.title;
            // [ADDED] Skip the invisible root node (id "0") from the folder list
            if (node.id !== "0") {
                folders.push({
                    id: node.id,
                    title: node.title,
                    parentId: node.parentId,
                    index: node.index,
                    path: folderPath,
                    isRoot: node.parentId === "0" // [CHANGED] Permanent folders are direct children of the root
                });
            }
            if (Array.isArray(node.children)) {
                flattenBookmarkTree(node.children, folderPath, folders, bookmarks);
            }
        }
    }
}

// [ADDED] Load bookmark tree and stored order
async function loadState(shouldSave = true) { // [CHANGED]
    const tree = await chrome.bookmarks.getTree();
    const folders = [];
    const bookmarks = [];
    flattenBookmarkTree(tree, "", folders, bookmarks);
    foldersState = folders;
    shortcutsState = bookmarks;

    const stored = await chrome.storage.local.get(["order", "folderOrder"]); // [CHANGED]
    applyFolderOrder(stored.folderOrder); // [ADDED]
    customIcons = (await chrome.storage.local.get(["customIcons"])).customIcons || {}; // [ADDED]
    // [ADDED] Read all saved icons with one request before rendering
    savedIcons = await chrome.storage.local.get(shortcutsState.map((item) => "icon:" + item.url));
    orderState = Array.isArray(stored.order) ? stored.order : [];
    applyStoredOrder();
    await applySyncData(); // [ADDED]
    // [CHANGED] Persist the resolved order so the next load is stable
    if (shouldSave) {
        await saveOrder();
    }
}

// [ADDED] Sort folders and bookmarks according to persisted order ids
function applyStoredOrder() {
    const rank = new Map();
    orderState.forEach((id, i) => rank.set(id, i));
    // [CHANGED] Missing ids go last, ordered by their Chrome index
    const byRank = (a, b) => {
        const hasA = rank.has(a.id);
        const hasB = rank.has(b.id);
        if (hasA && hasB) {
            return rank.get(a.id) - rank.get(b.id);
        }
        if (hasA !== hasB) {
            return hasA ? -1 : 1; // [CHANGED] New (unranked) items go last
        }
        return (a.index || 0) - (b.index || 0);
    };
    shortcutsState.sort((a, b) => {
        if (a.parentId !== b.parentId) {
            // [CHANGED] Group by folder so the comparator stays consistent
            return a.parentId.localeCompare(b.parentId);
        }
        return byRank(a, b);
    });
}

// [ADDED] Persist current visual order of folders and bookmarks
async function saveOrder() {
    const ids = [];
    for (const folder of foldersState) {
        ids.push(folder.id);
    }
    for (const item of shortcutsState) {
        ids.push(item.id);
    }
    orderState = ids;
    await chrome.storage.local.set({ order: ids });
}

function createDragGhost(sourceBtn, rect, clientX, clientY) {
    const ghost = sourceBtn.cloneNode(true);
    ghost.className = "tile-drag-ghost"; // [CHANGED]
    ghost.style.width = rect.width + "px";
    ghost.style.height = rect.height + "px";
    ghost.style.left = rect.left + "px";
    ghost.style.top = rect.top + "px";
    document.body.appendChild(ghost);
    return {
        el: ghost,
        offsetX: clientX - rect.left,
        offsetY: clientY - rect.top
    };
}

// [CHANGED] Search tile and folder divider drop targets
function getDropTargetAtPoint(clientX, clientY, excludeEl) {
    const TILE_RADIUS = 40; // [ADDED] nearest tile center threshold in px
    const movedItem = dragSession ? findShortcutById(dragSession.id) : null; // [ADDED]
    let nearestTile = null;
    let nearestDist = TILE_RADIUS;
    let nearestDivider = null;
    const children = appsGridEl.children;
    for (let i = 0; i < children.length; i++) {
        const candidate = children[i];
        if (candidate === excludeEl) {
            continue;
        }
        if (candidate.classList.contains("tile")) {
            // [CHANGED] Nearest tile center instead of exact rect hit
            const rect = candidate.getBoundingClientRect();
            const cx = rect.left + rect.width / 2;
            const cy = rect.top + rect.height / 2;
            const dist = Math.hypot(clientX - cx, clientY - cy);
            if (dist < nearestDist) {
                nearestDist = dist;
                nearestTile = candidate;
            }
            continue;
        }
        if (candidate.classList.contains("folder-divider")) {
            const rect = candidate.getBoundingClientRect();
            if (
                clientX >= rect.left &&
                clientX <= rect.right &&
                clientY >= rect.top &&
                clientY <= rect.bottom
            ) {
                nearestDivider = candidate;
            }
        }
    }
    if (nearestDivider) {
        return { type: "folder", el: nearestDivider, folderId: nearestDivider.dataset.folderId };
    }
    if (nearestTile) {
        const hitItem = findShortcutById(nearestTile.dataset.shortcutId);
        // [ADDED] Drop on a tile of another folder moves the bookmark into that folder
        if (movedItem && hitItem && hitItem.parentId !== movedItem.parentId) {
            return { type: "folder", el: nearestTile, folderId: hitItem.parentId };
        }
        return { type: "tile", el: nearestTile };
    }
    return null;
}

// [ADDED] Find bookmark state item by id
function findShortcutById(id) {
    return shortcutsState.find((item) => item.id === id) || null;
}

// [ADDED] Find folder state item by id
function findFolderById(id) {
    return foldersState.find((folder) => folder.id === id) || null;
}

// [ADDED] Toggle folder collapse state and persist it
function toggleFolderCollapsed(folderId) {
    if (collapsedFoldersState.has(folderId)) {
        collapsedFoldersState.delete(folderId);
    } else {
        collapsedFoldersState.add(folderId);
    }
    try {
        localStorage.setItem("collapsedFolders", JSON.stringify(Array.from(collapsedFoldersState)));
    } catch (err) {
        // Ignore: cache is optional
    }
    scheduleSync(); // [ADDED]
    renderGrid();
}

// [ADDED] Move a bookmark into a target folder via chrome.bookmarks.move
async function moveBookmarkToFolder(shortcutId, targetFolderId, beforeId) { // [CHANGED]
    const shortcut = findShortcutById(shortcutId);
    if (!shortcut || shortcut.parentId === targetFolderId) {
        return;
    }
    isInternalOp = true;
    try {
        // [CHANGED] Insert before the tile under the pointer, otherwise append
        const before = beforeId ? findShortcutById(beforeId) : null;
        const isBeforeValid = Boolean(before && before.parentId === targetFolderId);
        const destination = { parentId: targetFolderId };
        if (isBeforeValid) {
            destination.index = before.index;
        }
        await chrome.bookmarks.move(shortcutId, destination);
        shortcut.parentId = targetFolderId;
        scheduleSync(); // [ADDED]
        // [CHANGED] Drop stale order for this id and persist before reload
        orderState = orderState.filter((id) => id !== shortcutId);
        // [ADDED]
        if (isBeforeValid) {
            const position = orderState.indexOf(beforeId);
            orderState.splice(position === -1 ? orderState.length : position, 0, shortcutId);
        }
        await chrome.storage.local.set({ order: orderState });
        await loadState();
        renderGrid();
    } finally {
        isInternalOp = false;
    }
}

// [ADDED] Folder whose section (header and tiles) is under the pointer
function getFolderIdAtPoint(clientX, clientY) {
    const gridRect = appsGridEl.getBoundingClientRect();
    if (clientX < gridRect.left || clientX > gridRect.right || clientY > gridRect.bottom) {
        return null;
    }
    let folderId = null;
    for (const divider of appsGridEl.querySelectorAll(".folder-divider")) {
        if (clientY >= divider.getBoundingClientRect().top) {
            folderId = divider.dataset.folderId;
        }
    }
    return folderId;
}

// [ADDED] Highlight the header of the target folder
function highlightDropFolder(folderId) {
    for (const divider of appsGridEl.querySelectorAll(".folder-divider")) {
        divider.classList.toggle("is-drop-target", divider.dataset.folderId === folderId);
    }
}

function endDragSession(commit) {
    if (!dragSession) {
        return;
    }
    const session = dragSession;
    dragSession = null;

    if (session.active) {
        suppressNextClickId = session.id;
        setTimeout(() => {
            if (suppressNextClickId === session.id) {
                suppressNextClickId = null;
            }
        }, 60);
        session.tileEl.classList.remove("drag-placeholder");
        document.body.classList.remove("is-dragging");
        highlightDropFolder(null); // [ADDED]
        if (session.ghost && session.ghost.el) {
            session.ghost.el.remove();
        }
    }
}

document.addEventListener("pointermove", (event) => {
    if (!dragSession || !isEditMode) {
        return;
    }
    const dx = event.clientX - dragSession.startX;
    const dy = event.clientY - dragSession.startY;

    if (!dragSession.active) {
        if (Math.hypot(dx, dy) < 5) {
            return;
        }
        dragSession.active = true;
        const rect = dragSession.openBtn.getBoundingClientRect();
        dragSession.ghost = createDragGhost(dragSession.openBtn, rect, event.clientX, event.clientY);
        dragSession.tileEl.classList.add("drag-placeholder");
        document.body.classList.add("is-dragging");
    }

    if (dragSession.ghost) {
        dragSession.ghost.el.style.left = (event.clientX - dragSession.ghost.offsetX) + "px";
        dragSession.ghost.el.style.top = (event.clientY - dragSession.ghost.offsetY) + "px";
    }

    // [ADDED] Remember the tile of another folder under the pointer
    const overHit = getDropTargetAtPoint(event.clientX, event.clientY, dragSession.tileEl);
    const isOverTile = Boolean(overHit && overHit.type === "folder" && overHit.el.classList.contains("tile"));
    dragSession.beforeId = isOverTile ? overHit.el.dataset.shortcutId : null;

    // [ADDED] The whole section of another folder is a drop zone
    const sectionId = getFolderIdAtPoint(event.clientX, event.clientY);
    const dragged = findShortcutById(dragSession.id);
    const isOtherFolder = Boolean(sectionId && dragged && sectionId !== dragged.parentId);
    highlightDropFolder(isOtherFolder ? sectionId : null);
    if (isOtherFolder) {
        dragSession.folderTargetId = sectionId;
        dragSession.moved = true;
        return;
    }

    const hit = getDropTargetAtPoint(event.clientX, event.clientY, dragSession.tileEl);
    if (!hit) {
        // [ADDED] Pointer left the folder divider: cancel the folder drop
        dragSession.folderTargetId = null;
        return;
    }

    if (hit.type === "folder" && hit.folderId) {
        // [ADDED] The own folder header is not a move target, keep the reorder
        if (dragged && hit.folderId === dragged.parentId) {
            dragSession.folderTargetId = null;
            return;
        }
        // [ADDED] Drop on a folder divider moves the bookmark into that folder
        if (dragSession.folderTargetId !== hit.folderId) {
            dragSession.folderTargetId = hit.folderId;
            dragSession.moved = true;
        }
        return;
    }

    dragSession.folderTargetId = null;

    if (hit.type === "tile") {
        const movedItem = findShortcutById(dragSession.id);
        const hitItem = findShortcutById(hit.el.dataset.shortcutId);
        if (!movedItem || !hitItem || movedItem.id === hitItem.id) {
            return;
        }
        // [CHANGED] Reorder only within the same folder; cross-folder is handled by the section drop zone
        if (movedItem.parentId !== hitItem.parentId) {
            return;
        }
        const siblings = shortcutsState.filter((s) => s.parentId === movedItem.parentId);
        const fromIndex = siblings.findIndex((s) => s.id === movedItem.id);
        const toIndex = siblings.findIndex((s) => s.id === hitItem.id);
        if (fromIndex === -1 || toIndex === -1 || fromIndex === toIndex) {
            return;
        }

        const rect = hit.el.getBoundingClientRect();
        const pointerAfter = event.clientX > rect.left + rect.width / 2;
        if (pointerAfter) {
            appsGridEl.insertBefore(dragSession.tileEl, hit.el.nextSibling);
        } else {
            appsGridEl.insertBefore(dragSession.tileEl, hit.el);
        }
        dragSession.moved = true;
    }
});

document.addEventListener("pointerup", async () => {
    const session = dragSession;
    const hadFolderTarget = session && session.folderTargetId;
    const hadMove = session && session.moved;
    const shortcutId = session && session.id;
    const folderTargetId = session && session.folderTargetId;
    const beforeId = session && session.beforeId; // [ADDED]
    endDragSession(true);
    if (hadFolderTarget) {
        moveBookmarkToFolder(shortcutId, folderTargetId, beforeId).catch((err) => { // [CHANGED]
            console.error("Failed to move bookmark:", err);
        });
    } else if (hadMove) {
        // [CHANGED] Compute target index from DOM order of tiles in the same folder
        const movedItem = findShortcutById(shortcutId);
        if (movedItem) {
            const domTiles = Array.from(appsGridEl.querySelectorAll(".tile[data-shortcut-id]"));
            const folderTiles = domTiles.filter((el) => {
                const it = findShortcutById(el.dataset.shortcutId);
                return it && it.parentId === movedItem.parentId;
            });
            const domIndex = folderTiles.findIndex((el) => el.dataset.shortcutId === shortcutId);
            if (domIndex !== -1) {
                const targetParentId = movedItem.parentId;
                // [ADDED] Chrome index counts subfolders and skipped bookmarks, so take it from a neighbor
                const nextEl = folderTiles[domIndex + 1];
                const prevEl = folderTiles[domIndex - 1];
                let chromeIndex = movedItem.index;
                if (nextEl) {
                    chromeIndex = findShortcutById(nextEl.dataset.shortcutId).index;
                } else if (prevEl) {
                    chromeIndex = findShortcutById(prevEl.dataset.shortcutId).index + 1;
                }
                // [CHANGED] Rebuild orderState from current DOM order before saving
                const newOrder = [];
                const domAll = Array.from(appsGridEl.children);
                for (const el of domAll) {
                    if (el.dataset.folderId) {
                        newOrder.push(el.dataset.folderId);
                    } else if (el.dataset.shortcutId) {
                        newOrder.push(el.dataset.shortcutId);
                    }
                }
                // [ADDED] Keep ids that are not in the DOM (collapsed folders)
                for (const id of orderState) {
                    if (!newOrder.includes(id)) {
                        newOrder.push(id);
                    }
                }
                orderState = newOrder;
                scheduleSync(); // [ADDED]
                await chrome.storage.local.set({ order: orderState });
                isInternalOp = true;
                chrome.bookmarks.move(shortcutId, { parentId: targetParentId, index: chromeIndex }).then(async () => { // [CHANGED]
                    await loadState();
                    renderGrid();
                }).catch((err) => {
                    console.error("Failed to reorder bookmark:", err);
                }).finally(() => {
                    isInternalOp = false;
                });
            }
        }
    }
});

document.addEventListener("pointercancel", () => {
    endDragSession(false);
    renderGrid();
});

// [ADDED] Folder reordering by dragging folder headers
let folderDrag = null;
let suppressFolderClick = false;
let folderDropLineEl = null;

function applyFolderOrder(folderOrder) {
    const rank = new Map();
    (Array.isArray(folderOrder) ? folderOrder : []).forEach((id, i) => rank.set(id, i));
    // Unranked (new) folders go last
    const rankOf = (folder) => (rank.has(folder.id) ? rank.get(folder.id) : rank.size);
    foldersState.sort((a, b) => rankOf(a) - rankOf(b));
}

function endFolderDrag() {
    if (folderDropLineEl) {
        folderDropLineEl.remove();
        folderDropLineEl = null;
    }
    if (folderDrag && folderDrag.active) {
        document.body.classList.remove("is-dragging");
        suppressFolderClick = true;
        setTimeout(() => {
            suppressFolderClick = false;
        }, 60);
    }
    folderDrag = null;
}

document.addEventListener("pointermove", (event) => {
    if (!folderDrag) {
        return;
    }
    if (!folderDrag.active) {
        if (Math.hypot(event.clientX - folderDrag.startX, event.clientY - folderDrag.startY) < 5) {
            return;
        }
        folderDrag.active = true;
        document.body.classList.add("is-dragging");
        folderDropLineEl = document.createElement("div");
        folderDropLineEl.className = "folder-drop-line";
        document.body.appendChild(folderDropLineEl);
    }
    // [CHANGED] Only sibling folders (same parent) are valid drop positions
    const dragged = findFolderById(folderDrag.id);
    if (!dragged) {
        return;
    }
    const dividers = Array.from(appsGridEl.querySelectorAll(".folder-divider"));
    const siblings = dividers.filter((el) => {
        const folder = findFolderById(el.dataset.folderId);
        return Boolean(folder && folder.parentId === dragged.parentId);
    });
    if (siblings.length === 0) {
        return;
    }
    const isInside = (folderId, ancestorId) => {
        let folder = findFolderById(folderId);
        while (folder) {
            if (folder.parentId === ancestorId) {
                return true;
            }
            folder = findFolderById(folder.parentId);
        }
        return false;
    };
    const gridRect = appsGridEl.getBoundingClientRect();
    const positions = siblings.map((el) => ({ id: el.dataset.folderId, top: el.getBoundingClientRect().top }));
    // The last position is below the last sibling with all its content
    const last = siblings[siblings.length - 1];
    const next = dividers.slice(dividers.indexOf(last) + 1).find((el) => !isInside(el.dataset.folderId, last.dataset.folderId));
    positions.push({ id: null, top: next ? next.getBoundingClientRect().top : gridRect.bottom });
    const nearest = positions.reduce((best, position) => (Math.abs(event.clientY - position.top) < Math.abs(event.clientY - best.top) ? position : best));
    folderDrag.beforeId = nearest.id;
    folderDropLineEl.style.left = gridRect.left + "px";
    folderDropLineEl.style.width = gridRect.width + "px";
    folderDropLineEl.style.top = nearest.top + "px";
});

document.addEventListener("pointerup", async () => {
    const drag = folderDrag;
    endFolderDrag();
    if (!drag || !drag.active || drag.beforeId === drag.id) {
        return;
    }
    const moved = foldersState.find((folder) => folder.id === drag.id);
    if (!moved) {
        return;
    }
    const rest = foldersState.filter((folder) => folder.id !== drag.id);
    const pos = rest.findIndex((folder) => folder.id === drag.beforeId);
    rest.splice(pos === -1 ? rest.length : pos, 0, moved);
    foldersState = rest;
    scheduleSync(); // [ADDED]
    renderGrid();
    await chrome.storage.local.set({ folderOrder: foldersState.map((folder) => folder.id) });
});

document.addEventListener("pointercancel", endFolderDrag);

// [ADDED] Open every bookmark of one folder in background tabs
const OPEN_CONFIRM_LIMIT = 10;

async function openFolderTabs(folder) {
    const urls = shortcutsState
        .filter((item) => item.parentId === folder.id)
        .map((item) => normalizeUrl(item.url))
        .filter(Boolean);
    if (urls.length > OPEN_CONFIRM_LIMIT) {
        const confirmed = await showConfirmDialog({
            title: i18n("confirmOpenTitle"),
            text: i18n("confirmOpenText", [String(urls.length)]),
            confirmText: i18n("confirmOpenBtn"),
            confirmClass: "header-btn-primary"
        });
        if (!confirmed) {
            return;
        }
    }
    for (const url of urls) {
        chrome.tabs.create({ url: url, active: false });
    }
}

// [ADDED] Folder divider element with title and action buttons
function createFolderDivider(folder) {
    const isSearching = searchQuery.trim() !== ""; // [ADDED]
    const isCollapsed = !isSearching && collapsedFoldersState.has(folder.id); // [CHANGED]
    const divider = document.createElement("div");
    divider.className = "folder-divider" + (isCollapsed ? " is-collapsed" : "");
    divider.dataset.folderId = folder.id;
    divider.setAttribute("aria-expanded", String(!isCollapsed));
    // [ADDED] Start folder drag in edit mode
    divider.addEventListener("pointerdown", (event) => {
        if (!isEditMode || event.button !== 0 || searchQuery.trim() || event.target.closest(".folder-actions")) {
            return;
        }
        event.preventDefault();
        folderDrag = { id: folder.id, startX: event.clientX, startY: event.clientY, active: false, beforeId: null };
    });
    divider.addEventListener("click", () => {
        // [ADDED] Ignore the click that ends a folder drag
        if (suppressFolderClick) {
            return;
        }
        // [ADDED] No collapsing while searching
        if (searchQuery.trim()) {
            return;
        }
        toggleFolderCollapsed(folder.id);
    });
    // [CHANGED] Alt+Click on the header opens all bookmarks of the folder
    divider.addEventListener("click", (event) => {
        if (!isEditMode && event.altKey) {
            event.stopImmediatePropagation();
            openFolderTabs(folder);
        }
    }, true);

    // [ADDED] Collapse arrow
    const arrow = document.createElement("span");
    arrow.className = "folder-arrow";
    arrow.setAttribute("aria-hidden", "true");
    divider.appendChild(arrow);

    // [ADDED] Root folder icons: bar=star, other=bookmark, mobile=mobile; nested=folder
    const icon = document.createElement("span");
    icon.className = "folder-icon";
    icon.setAttribute("aria-hidden", "true");
    const iconName = folder.id === "1" ? "star.svg" : (folder.id === "2" ? "bookmark.svg" : (folder.isRoot ? "mobile.svg" : "folder.svg")); // [CHANGED]
    icon.style.setProperty("--icon", "url('icons/" + iconName + "')");
    divider.appendChild(icon);

    const title = document.createElement("span");
    title.className = "folder-title";
    // [CHANGED] Render path segments with a chevron icon between them
    const pathParts = folder.path.split(" / ");
    pathParts.forEach((part, index) => {
        if (index > 0) {
            const sep = document.createElement("span");
            sep.className = "folder-sep";
            sep.setAttribute("aria-hidden", "true");
            title.appendChild(sep);
        }
        title.appendChild(document.createTextNode(part));
    });
    // [ADDED] Keyboard and screen reader access
    title.setAttribute("role", "button");
    title.setAttribute("tabindex", "0");
    title.setAttribute("aria-label", folder.path);
    title.setAttribute("aria-expanded", String(!isCollapsed));
    title.addEventListener("keydown", (event) => {
        if (event.key !== "Enter" && event.key !== " ") {
            return;
        }
        event.preventDefault();
        title.click();
        // The grid is rebuilt, so restore focus
        const newTitle = appsGridEl.querySelector('.folder-divider[data-folder-id="' + folder.id + '"] .folder-title');
        if (newTitle) {
            newTitle.focus();
        }
    });
    divider.appendChild(title);

    const actions = document.createElement("span");
    actions.className = "folder-actions";

    // [ADDED] Rename and delete folder buttons in edit mode (non-root only)
    if (isEditMode && !folder.isRoot) {
        // [ADDED] Rename folder button
        const renameFolderBtn = document.createElement("button");
        renameFolderBtn.type = "button";
        renameFolderBtn.className = "folder-btn";
        // [CHANGED] Same icon as the header edit button
        const renameIcon = document.createElement("span");
        renameIcon.className = "icon-mask";
        renameIcon.setAttribute("aria-hidden", "true");
        renameIcon.style.setProperty("--icon", "url('icons/edit.svg')");
        renameFolderBtn.appendChild(renameIcon);
        renameFolderBtn.setAttribute("aria-label", i18n("renameFolderAriaLabel", [folder.path]));
        renameFolderBtn.setAttribute("data-tooltip", i18n("renameFolderTooltip"));
        renameFolderBtn.addEventListener("click", (event) => {
            event.stopPropagation();
            openRenameFolderForm(folder);
        });
        actions.appendChild(renameFolderBtn);
        const deleteFolderBtn = document.createElement("button");
        deleteFolderBtn.type = "button";
        deleteFolderBtn.className = "folder-btn folder-btn-danger";
        // [CHANGED] SVG cross instead of a text symbol
        const deleteFolderIcon = document.createElement("span");
        deleteFolderIcon.className = "icon-mask";
        deleteFolderIcon.setAttribute("aria-hidden", "true");
        deleteFolderIcon.style.setProperty("--icon", "url('icons/close.svg')");
        deleteFolderBtn.appendChild(deleteFolderIcon);
        deleteFolderBtn.setAttribute("aria-label", i18n("deleteFolderAriaLabel", [folder.path]));
        deleteFolderBtn.setAttribute("data-tooltip", i18n("deleteFolderTooltip"));
        deleteFolderBtn.addEventListener("click", (event) => {
            event.stopPropagation();
            deleteFolder(folder.id);
        });
        actions.appendChild(deleteFolderBtn);
    }

    divider.appendChild(actions);
    return divider;
}

// [ADDED] Highlight bookmarks with the same address inside one folder (edit mode only)
function markDuplicates() {
    if (!isEditMode) {
        return;
    }
    const counts = new Map();
    for (const item of shortcutsState) {
        const key = item.parentId + " " + item.url;
        counts.set(key, (counts.get(key) || 0) + 1);
    }
    for (const tile of appsGridEl.querySelectorAll(".tile[data-shortcut-id]")) {
        const item = findShortcutById(tile.dataset.shortcutId);
        if (item && counts.get(item.parentId + " " + item.url) > 1) {
            tile.classList.add("is-duplicate");
        }
    }
}

function renderGrid() {
    hideTileTooltip(); // [ADDED] Remove stale tooltip before the DOM is rebuilt
    endDragSession(false);
    appsGridEl.innerHTML = "";
    appsGridEl.classList.toggle("edit-mode", isEditMode);

    if (foldersState.length === 0 && shortcutsState.length === 0) {
        emptyStateEl.classList.remove("hidden");
        return;
    }
    emptyStateEl.classList.add("hidden");

    const fragment = document.createDocumentFragment();

    // [ADDED] Group bookmarks by parent folder
    const bookmarksByFolder = new Map();
    for (const item of shortcutsState) {
        if (!bookmarksByFolder.has(item.parentId)) {
            bookmarksByFolder.set(item.parentId, []);
        }
        bookmarksByFolder.get(item.parentId).push(item);
    }

    // [CHANGED] Render folders in tree order: root folders first, then their children
    const foldersByParent = new Map();
    for (const folder of foldersState) {
        if (!foldersByParent.has(folder.parentId)) {
            foldersByParent.set(folder.parentId, []);
        }
        foldersByParent.get(folder.parentId).push(folder);
    }

    const renderFolderBranch = (parentId) => {
        const children = foldersByParent.get(parentId) || [];
        for (const folder of children) {
            fragment.appendChild(createFolderDivider(folder));
            // [CHANGED] Collapsed folder hides its bookmarks and nested folders
            if (!searchQuery.trim() && collapsedFoldersState.has(folder.id)) { // [CHANGED]
                continue;
            }
            const items = bookmarksByFolder.get(folder.id) || [];
            for (const item of items) {
                fragment.appendChild(createTile(item));
            }
            renderFolderBranch(folder.id);
        }
    };

    // [ADDED] Start from the invisible root folder id "0"
    renderFolderBranch("0");

    // [ADDED] Bookmarks whose parent folder is not in the list (e.g. root folder id "0")
    const knownFolderIds = new Set(foldersState.map((f) => f.id));
    for (const item of shortcutsState) {
        if (!knownFolderIds.has(item.parentId)) {
            fragment.appendChild(createTile(item));
        }
    }

    appsGridEl.appendChild(fragment);

    // [ADDED] Apply local search filter: hide non-matching tiles
    applySearchFilter();
    markDuplicates(); // [ADDED]
}

// [ADDED] Same physical keys in different keyboard layouts
const KEYS_EN = "qwertyuiop[]asdfghjkl;'zxcvbnm,.`";
const KEYS_UK = "йцукенгшщзхїфівапролджєячсмитьбю'";
const KEYS_RU = "йцукенгшщзхъфывапролджэячсмитьбюё";

function convertLayout(text, from, to) {
    return Array.from(text, (char) => {
        const index = from.indexOf(char);
        return index === -1 ? char : to[index];
    }).join("");
}

function getQueryVariants(query) {
    // A single character would match almost everything after conversion
    if (query.length < 2) {
        return [query];
    }
    return [
        query,
        convertLayout(query, KEYS_EN, KEYS_UK),
        convertLayout(query, KEYS_EN, KEYS_RU),
        convertLayout(query, KEYS_UK, KEYS_EN),
        convertLayout(query, KEYS_RU, KEYS_EN)
    ];
}

// [ADDED] Hide tiles that do not match the current search query
function applySearchFilter() {
    const tiles = appsGridEl.querySelectorAll(".tile");
    const query = searchQuery.trim().toLowerCase();
    // [ADDED]
    const dividers = appsGridEl.querySelectorAll(".folder-divider");
    const matchedFolderIds = new Set();
    if (!query) {
        noMatchesEl.classList.add("hidden"); // [ADDED]
        for (const tile of tiles) {
            tile.style.display = "";
        }
        // [ADDED]
        for (const divider of dividers) {
            divider.style.display = "";
        }
        return;
    }
    for (const tile of tiles) {
        const item = findShortcutById(tile.dataset.shortcutId);
        if (!item) {
            continue;
        }
        const haystack = (item.name + " " + item.url).toLowerCase();
        const isMatch = getQueryVariants(query).some((variant) => haystack.includes(variant)); // [ADDED]
        tile.style.display = isMatch ? "" : "none"; // [CHANGED]
        // [ADDED]
        if (isMatch) {
            matchedFolderIds.add(item.parentId);
        }
    }
    // [ADDED] Hide folder headers without matches
    for (const divider of dividers) {
        divider.style.display = matchedFolderIds.has(divider.dataset.folderId) ? "" : "none";
    }
    // [ADDED] Empty search result
    noMatchesEl.textContent = i18n("noMatches", [searchQuery.trim()]);
    noMatchesEl.classList.toggle("hidden", matchedFolderIds.size > 0);
}

// [ADDED] Icons taken directly from the site with Alt+Click, they override the browser icon
let customIcons = {};
// [ADDED] Saved icon copies: shown at once, checked in the background once per tab
let savedIcons = {};
const checkedIcons = new Set();

function refreshSavedIcon(item, img) {
    if (checkedIcons.has(item.url)) {
        return;
    }
    checkedIcons.add(item.url);
    const probe = new Image();
    probe.onload = async () => {
        try {
            const key = "icon:" + item.url;
            const dataUrl = imageToDataUrl(probe);
            if (!dataUrl || dataUrl === await getDefaultGlobeDataUrl() || dataUrl === savedIcons[key]) {
                return;
            }
            savedIcons[key] = dataUrl;
            img.src = dataUrl;
            await chrome.storage.local.set({ [key]: dataUrl });
        } catch (err) {
            // Keep the saved copy
        }
    };
    // Let the grid paint first
    setTimeout(() => {
        probe.src = resolveIconSrc(item);
    }, 1000);
}

// Convert downloaded image data to a 64x64 PNG, rejects if it is not an image
function blobToIconDataUrl(blob) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error("Read failed"));
        reader.onload = () => {
            const image = new Image();
            image.onerror = () => reject(new Error("Not an image"));
            image.onload = () => {
                const canvas = document.createElement("canvas");
                canvas.width = 64;
                canvas.height = 64;
                canvas.getContext("2d").drawImage(image, 0, 0, 64, 64);
                resolve(canvas.toDataURL("image/png"));
            };
            image.src = reader.result;
        };
        reader.readAsDataURL(blob);
    });
}

// [ADDED] Icon addresses: links declared by the page, then /favicon.ico
async function findIconUrls(pageUrl) {
    const urls = [];
    try {
        const response = await fetch(pageUrl, { cache: "reload" });
        const doc = new DOMParser().parseFromString(await response.text(), "text/html");
        for (const link of doc.querySelectorAll('link[rel~="icon" i], link[rel="apple-touch-icon" i]')) {
            const href = link.getAttribute("href");
            if (href) {
                urls.push(new URL(href, response.url).href);
            }
        }
    } catch (err) {
        // Ignore: /favicon.ico is still tried
    }
    urls.push(new URL("/favicon.ico", pageUrl).href);
    return urls;
}

async function refreshSiteIcon(item) {
    const url = new URL(item.url);
    // Must be the first await, permission requests need a user gesture
    const granted = await chrome.permissions.request({ origins: [url.protocol + "//" + url.hostname + "/*"] });
    if (!granted) {
        return;
    }
    // [CHANGED] Try every candidate until one of them is a valid image
    let icon = "";
    let lastError = null;
    for (const iconUrl of await findIconUrls(item.url)) {
        try {
            const response = await fetch(iconUrl, { cache: "reload" });
            if (!response.ok) {
                throw new Error("HTTP " + response.status);
            }
            icon = await blobToIconDataUrl(await response.blob());
            break;
        } catch (err) {
            lastError = err;
        }
    }
    if (icon) {
        customIcons[item.url] = icon;
    } else {
        console.error("Failed to load the site icon:", lastError);
        delete customIcons[item.url]; // Back to the browser icon
    }
    iconSourceCache.delete(item.url);
    await chrome.storage.local.set({ customIcons: customIcons });
    renderGrid();
}

// [ADDED] Build a single tile for a bookmark
function createTile(item) {

    const tile = document.createElement("div");
    tile.className = "tile";
    tile.dataset.shortcutId = item.id;
    if (isEditMode && editingShortcutId === item.id) {
        tile.classList.add("editing");
    }

    const openBtn = document.createElement("button");
    openBtn.type = "button";
    openBtn.className = "tile-open";
    // [ADDED] Tooltip via fixed element so grid-container does not clip it
    openBtn.addEventListener("mouseenter", () => {
        if (isEditMode) {
            return;
        }
        showTileTooltip(item.name + "\n" + new URL(item.url).hostname, openBtn); // [CHANGED] Domain on the second line
    });
    openBtn.addEventListener("mouseleave", () => {
        hideTileTooltip();
    });
    openBtn.addEventListener("pointerdown", (event) => {
        if (!isEditMode) {
            return;
        }
        if (event.pointerType === "mouse" && event.button !== 0) {
            return;
        }
        dragSession = {
            id: item.id,
            tileEl: tile,
            openBtn: openBtn,
            startX: event.clientX,
            startY: event.clientY,
            active: false,
            moved: false,
            ghost: null,
            folderTargetId: null
        };
        // [ADDED] Keep receiving pointer events even outside the window
        openBtn.setPointerCapture(event.pointerId);
    });
    openBtn.addEventListener("click", (event) => { // [CHANGED]
        // [ADDED] Alt+Click reloads the icon from the site
        if (event.altKey && !isEditMode) {
            event.preventDefault();
            hideTileTooltip();
            refreshSiteIcon(item);
            return;
        }
        if (suppressNextClickId === item.id) {
            suppressNextClickId = null;
            return;
        }
        if (isEditMode) {
            openEditForm(item);
            return;
        }
        const safeUrl = normalizeUrl(item.url);
        if (safeUrl) {
            // [CHANGED] Ctrl/Cmd+Click opens a background tab
            if (event.ctrlKey || event.metaKey) {
                chrome.tabs.create({ url: safeUrl, active: false });
            } else {
                chrome.tabs.update({ url: safeUrl });
            }
        }
    });

    // [ADDED] Middle click opens a background tab
    openBtn.addEventListener("mousedown", (event) => {
        if (event.button === 1) {
            event.preventDefault(); // Stop autoscroll mode
        }
    });
    openBtn.addEventListener("auxclick", (event) => {
        if (event.button !== 1 || isEditMode) {
            return;
        }
        event.preventDefault();
        const safeUrl = normalizeUrl(item.url);
        if (safeUrl) {
            chrome.tabs.create({ url: safeUrl, active: false });
        }
    });

    const img = document.createElement("img");
    img.className = "tile-icon";
    img.alt = item.name;
    img.draggable = false;
    let letterApplied = false;
    // [ADDED] True if the icon source for this url was already resolved earlier
    const cachedSource = iconSourceCache.get(item.url);
    // [CHANGED] No Google request: draw a letter icon instead
    const applyLetterIcon = async () => { // [CHANGED]
        if (letterApplied) {
            return;
        }
        letterApplied = true;
        iconSourceCache.set(item.url, "letter");
        // [CHANGED] Prefer the saved copy of the icon over letters
        let savedIcon = "";
        try {
            const stored = await chrome.storage.local.get(["icon:" + item.url]);
            savedIcon = stored["icon:" + item.url] || "";
        } catch (err) {
            console.error("Failed to read saved icon:", err);
        }
        img.src = savedIcon || getLetterIconDataUrl(item);
    };

    img.addEventListener("error", applyLetterIcon);
    img.addEventListener("load", async () => {
        // [CHANGED] Skip the check if the source is already known
        if (letterApplied || cachedSource !== undefined) {
            return;
        }
        try {
            const defaultGlobe = await getDefaultGlobeDataUrl();
            if (defaultGlobe && imageToDataUrl(img) === defaultGlobe) {
                applyLetterIcon();
            } else {
                // [ADDED]
                iconSourceCache.set(item.url, "browser");
                savedIcons["icon:" + item.url] = imageToDataUrl(img); // [ADDED]
                await chrome.storage.local.set({ ["icon:" + item.url]: savedIcons["icon:" + item.url] }); // [CHANGED]
            }
        } catch (err) {
            // Keep browser favicon if canvas check fails
        }
    });
    // [CHANGED] Use the known working source right away
    if (customIcons[item.url]) {
        // [ADDED] Icon saved with Alt+Click
        letterApplied = true;
        img.src = customIcons[item.url];
    } else if (savedIcons["icon:" + item.url]) {
        // [ADDED] Show the saved copy at once
        letterApplied = true;
        img.src = savedIcons["icon:" + item.url];
        refreshSavedIcon(item, img);
    } else if (cachedSource === "letter") {
        applyLetterIcon();
    } else {
        img.src = resolveIconSrc(item);
    }
    const iconWrap = document.createElement("span");
    iconWrap.className = "tile-icon-wrap";
    iconWrap.appendChild(img);

    const label = document.createElement("span");
    label.className = "tile-label";
    label.textContent = item.name;

    openBtn.appendChild(iconWrap);
    openBtn.appendChild(label);

    const deleteBtn = document.createElement("button");
    deleteBtn.type = "button";
    deleteBtn.className = "tile-delete";
    // [CHANGED] Fixed tooltip to the left of the button, not clipped by grid-container
    deleteBtn.addEventListener("mouseenter", () => {
        showTileTooltip(i18n("deleteTooltip"), deleteBtn);
        const rect = deleteBtn.getBoundingClientRect();
        const tipRect = tileTooltipEl.getBoundingClientRect();
        tileTooltipEl.style.left = Math.max(4, rect.left - tipRect.width - 5) + "px";
        tileTooltipEl.style.top = (rect.top + (rect.height - tipRect.height) / 2) + "px";
    });
    deleteBtn.addEventListener("mouseleave", () => {
        hideTileTooltip();
    });
    // [CHANGED]
    deleteBtn.setAttribute("aria-label", i18n("deleteAriaLabel", [item.name]));

    const svgNS = "http://www.w3.org/2000/svg";
    const deleteIcon = document.createElementNS(svgNS, "svg");
    deleteIcon.setAttribute("viewBox", "0 0 10 10");
    deleteIcon.setAttribute("width", "8");
    deleteIcon.setAttribute("height", "8");
    deleteIcon.setAttribute("fill", "none");
    deleteIcon.setAttribute("aria-hidden", "true");
    const deletePath = document.createElementNS(svgNS, "path");
    deletePath.setAttribute("d", "M2 5L8 5"); // [CHANGED] Minus instead of cross
    deletePath.setAttribute("stroke", "currentColor");
    deletePath.setAttribute("stroke-width", "1.6");
    deletePath.setAttribute("stroke-linecap", "round");
    deleteIcon.appendChild(deletePath);
    deleteBtn.appendChild(deleteIcon);

    deleteBtn.addEventListener("click", async () => {
        hideTileTooltip(); // [ADDED] The button is about to be removed
        await deleteShortcut(item.id);
    });

    tile.appendChild(openBtn);
    tile.appendChild(deleteBtn);
    return tile;
}

async function deleteShortcut(id) {
    // [ADDED] Remember data for undo
    const [node] = await chrome.bookmarks.get(id);
    const siblings = shortcutsState.filter((item) => item.parentId === node.parentId);
    const next = siblings[siblings.findIndex((item) => item.id === id) + 1];
    isInternalOp = true;
    try {
        await chrome.bookmarks.remove(id);
    } finally {
        isInternalOp = false;
    }
    if (editingShortcutId === id) {
        setAddFormVisible(false);
    }
    await loadState();
    renderGrid();
    showUndoBar({ node: node, nextId: next ? next.id : null }); // [ADDED]
}

// [ADDED] Undo bar for the last deleted bookmark
let undoBarEl = null;
let undoTimerId = null;

function hideUndoBar() {
    clearTimeout(undoTimerId);
    if (undoBarEl) {
        undoBarEl.remove();
        undoBarEl = null;
    }
}

function showUndoBar(deleted) {
    hideUndoBar();
    undoBarEl = document.createElement("div");
    undoBarEl.className = "undo-bar";
    undoBarEl.setAttribute("role", "status");

    const text = document.createElement("span");
    text.textContent = i18n("bookmarkDeleted");
    const undoBtn = document.createElement("button");
    undoBtn.type = "button";
    undoBtn.className = "header-btn header-btn-primary"; // [CHANGED] Accent color so the button stands out
    undoBtn.textContent = i18n("undoBtn");
    undoBtn.addEventListener("click", () => {
        hideUndoBar();
        restoreShortcut(deleted).catch((err) => {
            console.error("Failed to restore bookmark:", err);
        });
    });

    undoBarEl.appendChild(text);
    undoBarEl.appendChild(undoBtn);
    document.body.appendChild(undoBarEl);
    undoTimerId = setTimeout(hideUndoBar, 5000);
}

async function restoreShortcut(deleted) {
    isInternalOp = true;
    try {
        const created = await chrome.bookmarks.create({
            parentId: deleted.node.parentId,
            index: deleted.node.index,
            title: deleted.node.title,
            url: deleted.node.url
        });
        // Put the new id back before the same neighbor
        const pos = orderState.indexOf(deleted.nextId);
        orderState.splice(pos === -1 ? orderState.length : pos, 0, created.id);
        await chrome.storage.local.set({ order: orderState });
    } finally {
        isInternalOp = false;
    }
    scheduleSync(); // [ADDED]
    await loadState();
    renderGrid();
}

// [CHANGED] Delete a folder with a custom confirmation dialog
async function deleteFolder(id) {
    const folder = findFolderById(id);
    if (!folder || folder.isRoot) {
        return;
    }
    const confirmed = await showConfirmDialog({
        title: i18n("confirmDeleteFolderTitle"),
        text: i18n("confirmDeleteFolderText", [folder.path]),
        confirmText: i18n("confirmDeleteFolderBtn")
    });
    if (!confirmed) {
        return;
    }
    const oldKeys = getFolderSyncKeys(id); // [ADDED]
    isInternalOp = true;
    try {
        await chrome.bookmarks.removeTree(id);
    } finally {
        isInternalOp = false;
    }
    scheduleSync(); // [ADDED]
    await removeSyncKeys(oldKeys); // [ADDED]
    await loadState();
    renderGrid();
}

function setAddFormVisible(visible) {
    if (visible && !document.body.classList.contains("form-open")) {
        const currentHeight = Math.ceil(document.body.getBoundingClientRect().height);
        document.body.style.height = currentHeight + "px";
        document.body.classList.add("form-open");
    } else if (!visible) {
        document.body.classList.remove("form-open");
        document.body.style.height = "";
    }

    addFormEl.classList.toggle("hidden", !visible);
    formErrorEl.classList.add("hidden");
    formErrorEl.textContent = "";

    if (!visible) {
        editingShortcutId = null;
        return;
    }
}

function openEditForm(item) {
    editingShortcutId = item.id;
    formTitleEl.textContent = i18n("formEditTitle");
    shortcutNameInput.value = item.name;
    shortcutUrlInput.value = item.url;
    setAddFormVisible(true);
    renderGrid();
    shortcutNameInput.focus();
    shortcutNameInput.select();
}

function showFormError(message) {
    formErrorEl.textContent = message;
    formErrorEl.classList.remove("hidden");
}

toggleEditBtn.addEventListener("click", () => {
    isEditMode = !isEditMode;
    toggleEditBtn.classList.toggle("is-active", isEditMode);
    toggleEditBtn.setAttribute("aria-pressed", String(isEditMode));
    // [CHANGED]
    toggleEditBtn.setAttribute("aria-label", i18n(isEditMode ? "finishEditAriaLabel" : "editAriaLabel"));
    // [CHANGED]
    toggleEditBtn.setAttribute("data-tooltip", i18n(isEditMode ? "finishEditTooltip" : "editTooltip"));
    if (!isEditMode && editingShortcutId !== null) {
        setAddFormVisible(false);
    }
    renderGrid();
});

// [CHANGED] Add folder button opens a folder picker and uses the entered title
addFolderBtn.addEventListener("click", async () => {
    const result = await pickParentFolderId();
    if (!result) {
        return;
    }
    isInternalOp = true;
    try {
        await chrome.bookmarks.create({ parentId: result.parentId, title: result.title });
    } finally {
        isInternalOp = false;
    }
    await loadState();
    renderGrid();
});

// [CHANGED] Show a dialog with parent folder select and new folder name input
function pickParentFolderId() {
    return new Promise((resolve) => {
        // [ADDED] Remove any stale dialogs before creating a new one
        document.querySelectorAll(".folder-select-wrap").forEach((el) => el.remove());
        const selectWrap = document.createElement("div");
        selectWrap.className = "folder-select-wrap";

        const nameInput = document.createElement("input");
        nameInput.type = "text";
        nameInput.className = "form-input";
        nameInput.placeholder = i18n("formFolderNamePlaceholder");
        nameInput.maxLength = 64;

        const select = document.createElement("select");
        select.className = "folder-select";
        for (const folder of foldersState) {
            const option = document.createElement("option");
            option.value = folder.id;
            option.textContent = folder.path.split(" / ").join(" › "); // [CHANGED] Use a chevron-like separator in the folder picker
            select.appendChild(option);
        }

        const actions = document.createElement("div");
        actions.className = "form-actions";
        const cancelBtn = document.createElement("button");
        cancelBtn.type = "button";
        cancelBtn.className = "header-btn";
        cancelBtn.textContent = i18n("formCancelBtn");
        const okBtn = document.createElement("button");
        okBtn.type = "button";
        okBtn.className = "header-btn header-btn-primary";
        okBtn.textContent = i18n("formSaveBtn");
        actions.appendChild(cancelBtn);
        actions.appendChild(okBtn);

        // [CHANGED] Folder select first, then the folder name input
        selectWrap.appendChild(select);
        selectWrap.appendChild(nameInput);
        selectWrap.appendChild(actions);
        addFormEl.parentNode.insertBefore(selectWrap, addFormEl);

        const cleanup = (value) => {
            selectWrap.remove();
            resolve(value);
        };
        cancelBtn.addEventListener("click", () => cleanup(null));
        okBtn.addEventListener("click", () => {
            const title = nameInput.value.trim();
            if (!title) {
                nameInput.focus();
                return;
            }
            cleanup({ parentId: select.value, title: title });
        });
        // [ADDED] Keyboard: Enter saves, Escape cancels
        nameInput.addEventListener("keydown", (event) => {
            if (event.key === "Enter") {
                okBtn.click();
            }
        });
        selectWrap.addEventListener("keydown", (event) => {
            if (event.key === "Escape") {
                cleanup(null);
            }
        });
        nameInput.focus();
    });
}

// [ADDED] Rename form for a folder
function openRenameFolderForm(folder) {
    document.querySelectorAll(".folder-select-wrap").forEach((el) => el.remove());
    const wrap = document.createElement("div");
    wrap.className = "folder-select-wrap";

    const nameInput = document.createElement("input");
    nameInput.type = "text";
    nameInput.className = "form-input";
    nameInput.value = folder.title;
    nameInput.maxLength = 64;

    const actions = document.createElement("div");
    actions.className = "form-actions";
    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "header-btn";
    cancelBtn.textContent = i18n("formCancelBtn");
    const okBtn = document.createElement("button");
    okBtn.type = "button";
    okBtn.className = "header-btn header-btn-primary";
    okBtn.textContent = i18n("formSaveBtn");
    actions.appendChild(cancelBtn);
    actions.appendChild(okBtn);

    wrap.appendChild(nameInput);
    wrap.appendChild(actions);
    addFormEl.parentNode.insertBefore(wrap, addFormEl);

    const save = async () => {
        const title = nameInput.value.trim();
        if (!title) {
            nameInput.focus();
            return;
        }
        wrap.remove();
        const oldKeys = getFolderSyncKeys(folder.id); // [ADDED]
        isInternalOp = true;
        try {
            await chrome.bookmarks.update(folder.id, { title: title });
        } finally {
            isInternalOp = false;
        }
        scheduleSync(); // [ADDED]
        await removeSyncKeys(oldKeys); // [ADDED]
        await loadState();
        renderGrid();
    };
    cancelBtn.addEventListener("click", () => wrap.remove());
    okBtn.addEventListener("click", save);
    nameInput.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
            save();
        }
    });
    wrap.addEventListener("keydown", (event) => {
        if (event.key === "Escape") {
            wrap.remove();
        }
    });
    nameInput.focus();
    nameInput.select();
}

cancelAddBtn.addEventListener("click", () => {
    setAddFormVisible(false);
    renderGrid();
});

addFormEl.addEventListener("submit", async (event) => {
    event.preventDefault();

    const name = shortcutNameInput.value.trim();
    const validUrl = normalizeUrl(shortcutUrlInput.value);

    if (!name) {
        // [CHANGED]
        showFormError(i18n("errorNameRequired"));
        return;
    }
    if (!validUrl) {
        // [CHANGED]
        showFormError(i18n("errorUrlInvalid"));
        return;
    }

    if (editingShortcutId !== null) {
        isInternalOp = true;
        try {
            await chrome.bookmarks.update(editingShortcutId, { title: name, url: validUrl });
        } finally {
            isInternalOp = false;
        }
    }

    scheduleSync(); // [ADDED]
    await loadState();
    setAddFormVisible(false);
    renderGrid();
});

// [ADDED] Live update handlers for bookmark events
chrome.bookmarks.onCreated.addListener(async () => {
    if (isInternalOp) {
        return;
    }
    await loadState(false); // [CHANGED] Reaction to an external change: do not write
    renderGrid();
});

chrome.bookmarks.onRemoved.addListener(async () => {
    if (isInternalOp) {
        return;
    }
    await loadState(false); // [CHANGED] Reaction to an external change: do not write
    renderGrid();
});

chrome.bookmarks.onChanged.addListener(async () => {
    if (isInternalOp) {
        return;
    }
    await loadState(false); // [CHANGED] Reaction to an external change: do not write
    renderGrid();
});

chrome.bookmarks.onMoved.addListener(async () => {
    if (isInternalOp) {
        return;
    }
    await loadState(false); // [CHANGED] Reaction to an external change: do not write
    renderGrid();
});

// [ADDED] Fixed tooltip element for bookmark tiles
let tileTooltipEl = null;

function showTileTooltip(text, anchorEl) {
    hideTileTooltip();
    tileTooltipEl = document.createElement("div");
    tileTooltipEl.className = "tile-tooltip";
    tileTooltipEl.textContent = text;
    document.body.appendChild(tileTooltipEl);
    const rect = anchorEl.getBoundingClientRect();
    const tipRect = tileTooltipEl.getBoundingClientRect();
    let left = rect.left + (rect.width - tipRect.width) / 2;
    left = Math.max(4, Math.min(window.innerWidth - tipRect.width - 4, left));
    let top = rect.bottom + 4;
    if (top + tipRect.height > window.innerHeight) {
        top = rect.top - tipRect.height - 4;
    }
    tileTooltipEl.style.left = left + "px";
    tileTooltipEl.style.top = top + "px";
}

function hideTileTooltip() {
    if (tileTooltipEl) {
        tileTooltipEl.remove();
        tileTooltipEl = null;
    }
}

// [CHANGED] Custom confirmation dialog in extension style
function showConfirmDialog(options) {
    return new Promise((resolve) => {
        document.querySelectorAll(".confirm-dialog").forEach((el) => el.remove());
        const overlay = document.createElement("div");
        overlay.className = "confirm-dialog";

        const box = document.createElement("div");
        box.className = "confirm-dialog-box";

        const closeBtn = document.createElement("button");
        closeBtn.type = "button";
        closeBtn.className = "confirm-dialog-close";
        closeBtn.setAttribute("aria-label", i18n("formCancelBtn"));
        closeBtn.textContent = "\u00D7";
        box.appendChild(closeBtn);

        const icon = document.createElement("span");
        icon.className = "confirm-dialog-icon";
        icon.setAttribute("aria-hidden", "true");
        icon.style.setProperty("--icon", "url('icons/warning.svg')");
        box.appendChild(icon);

        const title = document.createElement("p");
        title.className = "confirm-dialog-title";
        title.textContent = options.title;
        box.appendChild(title);

        const text = document.createElement("p");
        text.className = "confirm-dialog-text";
        text.textContent = options.text;
        box.appendChild(text);

        const actions = document.createElement("div");
        actions.className = "confirm-dialog-actions";
        const cancelBtn = document.createElement("button");
        cancelBtn.type = "button";
        cancelBtn.className = "header-btn";
        cancelBtn.textContent = i18n("formCancelBtn");
        const okBtn = document.createElement("button");
        okBtn.type = "button";
        okBtn.className = "header-btn " + (options.confirmClass || "header-btn-danger"); // [CHANGED]
        okBtn.textContent = options.confirmText;
        actions.appendChild(cancelBtn);
        actions.appendChild(okBtn);
        box.appendChild(actions);

        overlay.appendChild(box);
        document.body.appendChild(overlay);

        const onKeyDown = (event) => {
            if (event.key === "Escape") {
                cleanup(false);
            }
        };
        const cleanup = (value) => {
            document.removeEventListener("keydown", onKeyDown);
            overlay.classList.remove("is-open");
            setTimeout(() => overlay.remove(), 150);
            resolve(value);
        };
        cancelBtn.addEventListener("click", () => cleanup(false));
        okBtn.addEventListener("click", () => cleanup(true));
        closeBtn.addEventListener("click", () => cleanup(false));
        overlay.addEventListener("click", (event) => {
            if (event.target === overlay) {
                cleanup(false);
            }
        });
        document.addEventListener("keydown", onKeyDown);
        requestAnimationFrame(() => overlay.classList.add("is-open"));
    });
}

// [ADDED] Local search input handlers

// [ADDED] Keyboard selection of tiles from the search field
function selectTile(tile) {
    const current = appsGridEl.querySelector(".tile.kb-selected");
    if (current) {
        current.classList.remove("kb-selected");
    }
    if (tile) {
        tile.classList.add("kb-selected");
        tile.scrollIntoView({ block: "nearest" });
    }
}

// [ADDED] Find the tile to select for an arrow key
function getNextTile(current, key) {
    const tiles = Array.from(appsGridEl.querySelectorAll(".tile")).filter((tile) => tile.style.display !== "none");
    if (!current) {
        return tiles[0] || null;
    }
    if (key === "ArrowLeft" || key === "ArrowRight") {
        const step = key === "ArrowRight" ? 1 : -1;
        return tiles[tiles.indexOf(current) + step] || current;
    }
    const from = current.getBoundingClientRect();
    const direction = key === "ArrowDown" ? 1 : -1;
    let best = null;
    let bestRow = Infinity;
    let bestShift = Infinity;
    for (const tile of tiles) {
        const rect = tile.getBoundingClientRect();
        const row = (rect.top - from.top) * direction;
        const shift = Math.abs(rect.left - from.left);
        if (row > 1 && (row < bestRow - 1 || (row <= bestRow + 1 && shift < bestShift))) {
            best = tile;
            bestRow = row;
            bestShift = shift;
        }
    }
    if (best) {
        return best;
    }
    return key === "ArrowUp" ? null : current;
}

searchInput.addEventListener("input", () => {
    searchQuery = searchInput.value;
    searchSubmitBtn.classList.toggle("hidden", !searchQuery.trim()); // [ADDED]
    renderGrid(); // [CHANGED]
});

searchInput.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
        searchInput.value = "";
        searchSubmitBtn.classList.add("hidden"); // [ADDED]
        searchQuery = "";
        renderGrid(); // [CHANGED]
        return;
    }
    // [ADDED] Keyboard navigation over tiles
    const selected = appsGridEl.querySelector(".tile.kb-selected");
    const isArrow = ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(event.key);
    if (isArrow && (selected || event.key === "ArrowDown")) {
        event.preventDefault();
        selectTile(getNextTile(selected, event.key));
        return;
    }
    if (event.key === "Enter" && selected) {
        event.preventDefault();
        // [CHANGED] Pass Ctrl/Cmd through to the click handler
        selected.querySelector(".tile-open").dispatchEvent(new MouseEvent("click", { bubbles: true, ctrlKey: event.ctrlKey, metaKey: event.metaKey }));
        return;
    }
    if (event.key !== "Enter") {
        return;
    }
    const query = searchInput.value.trim();
    if (!query) {
        return;
    }
    // [CHANGED] Enter always performs a web search; local matches open only on tile click
    chrome.search.query({ text: query, disposition: "CURRENT_TAB" });
});

// [ADDED] Web search by mouse click
searchSubmitBtn.addEventListener("click", () => {
    const query = searchInput.value.trim();
    if (!query) {
        return;
    }
    chrome.search.query({ text: query, disposition: "CURRENT_TAB" });
});

// [ADDED] Start typing anywhere on the page to search
document.addEventListener("keydown", (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey) {
        return;
    }
    // Printable characters only; Space keeps its default action
    if (event.key.length !== 1 || event.key === " ") {
        return;
    }
    if (event.target.closest("input, textarea, select")) {
        return;
    }
    if (document.querySelector(".confirm-dialog, .folder-select-wrap")) {
        return;
    }
    searchInput.focus(); // The character is then typed into the field
});

// [ADDED] Keep open tabs in sync: tile and folder order
chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== "local") {
        return;
    }
    let isChanged = false;
    if (changes.order && JSON.stringify(changes.order.newValue) !== JSON.stringify(orderState)) {
        orderState = changes.order.newValue || [];
        applyStoredOrder();
        isChanged = true;
    }
    if (changes.folderOrder && typeof applyFolderOrder === "function") {
        const current = JSON.stringify(foldersState.map((folder) => folder.id));
        if (JSON.stringify(changes.folderOrder.newValue) !== current) {
            applyFolderOrder(changes.folderOrder.newValue);
            isChanged = true;
        }
    }
    if (isChanged) {
        renderGrid();
    }
});

// [ADDED] Keep open tabs in sync: collapsed folders (fires only in other tabs)
window.addEventListener("storage", (event) => {
    if (event.key !== "collapsedFolders") {
        return;
    }
    try {
        const ids = JSON.parse(event.newValue || "[]");
        collapsedFoldersState.clear();
        ids.forEach((id) => collapsedFoldersState.add(id));
        renderGrid();
    } catch (err) {
        // Ignore: cache is optional
    }
});

// [ADDED] Auto-scroll while dragging a tile or a folder near the top or bottom edge
const SCROLL_EDGE = 60;
const SCROLL_MAX_SPEED = 14;
let scrollPointer = null;
let scrollFrameId = null;

function isDraggingNow() {
    const isTileDrag = Boolean(dragSession && dragSession.active);
    const isFolderDrag = typeof folderDrag !== "undefined" && Boolean(folderDrag && folderDrag.active);
    return isTileDrag || isFolderDrag;
}

function autoScrollStep() {
    scrollFrameId = null;
    if (!isDraggingNow() || !scrollPointer) {
        return;
    }
    const container = appsGridEl.parentElement;
    const rect = container.getBoundingClientRect();
    const fromTop = scrollPointer.y - rect.top;
    const fromBottom = rect.bottom - scrollPointer.y;
    let speed = 0;
    if (fromTop < SCROLL_EDGE) {
        speed = -SCROLL_MAX_SPEED * Math.min(1, (SCROLL_EDGE - fromTop) / SCROLL_EDGE);
    } else if (fromBottom < SCROLL_EDGE) {
        speed = SCROLL_MAX_SPEED * Math.min(1, (SCROLL_EDGE - fromBottom) / SCROLL_EDGE);
    }
    if (speed === 0) {
        return;
    }
    const before = container.scrollTop;
    container.scrollTop += speed;
    if (container.scrollTop !== before) {
        // Update the drop target, because the content moved under the pointer
        document.dispatchEvent(new PointerEvent("pointermove", { clientX: scrollPointer.x, clientY: scrollPointer.y }));
    }
    if (scrollFrameId === null) {
        scrollFrameId = requestAnimationFrame(autoScrollStep);
    }
}

// [ADDED] Settings sync: folders are matched by path, bookmarks by URL, because ids differ between devices
const SYNC_MAX_ITEMS = 600; // Keeps one item under the 8 KB quota
let lastSync = {};
let syncTimerId = null;
let syncPending = false;

// FNV-1a hash, keeps synced values short
function hashText(text) {
    let hash = 2166136261;
    for (let i = 0; i < text.length; i++) {
        hash = Math.imul(hash ^ text.charCodeAt(i), 16777619) >>> 0;
    }
    return hash.toString(36);
}

function getFolderPathKey(folder) {
    if (!folder) {
        return "";
    }
    // Root folder names depend on the browser, so use a fixed token
    if (folder.isRoot) {
        return folder.id === "1" ? "bar" : (folder.id === "2" ? "other" : "mobile");
    }
    return getFolderPathKey(findFolderById(folder.parentId)) + "/" + folder.title;
}

function getFolderHash(folderId) {
    return hashText(getFolderPathKey(findFolderById(folderId)));
}

function makeRank(list) {
    const rank = new Map();
    (Array.isArray(list) ? list : []).forEach((value, i) => rank.set(value, i));
    return (value) => (rank.has(value) ? rank.get(value) : rank.size);
}

// Synced settings override local ones; unknown items keep their local order at the end
async function applySyncData() {
    if (syncPending) {
        return;
    }
    try {
        lastSync = await chrome.storage.sync.get(null);
    } catch (err) {
        console.error("Failed to read synced settings:", err);
        return;
    }
    // [ADDED] Apply each synced change only once, otherwise the local order wins
    const { syncStamp } = await chrome.storage.local.get(["syncStamp"]);
    if (!lastSync.s_t || lastSync.s_t === syncStamp) {
        return;
    }
    if (lastSync.s_f) {
        const rankOf = makeRank(lastSync.s_f);
        foldersState.sort((a, b) => rankOf(getFolderHash(a.id)) - rankOf(getFolderHash(b.id)));
    }
    const ranks = new Map();
    for (const folder of foldersState) {
        ranks.set(folder.id, makeRank(lastSync["s_o_" + getFolderHash(folder.id)]));
    }
    shortcutsState.sort((a, b) => {
        if (a.parentId !== b.parentId) {
            return a.parentId.localeCompare(b.parentId);
        }
        const rankOf = ranks.get(a.parentId);
        return rankOf ? rankOf(hashText(a.url)) - rankOf(hashText(b.url)) : 0;
    });
    if (lastSync.s_c) {
        const collapsed = new Set(lastSync.s_c);
        collapsedFoldersState = new Set(foldersState.filter((folder) => collapsed.has(getFolderHash(folder.id))).map((folder) => folder.id));
        try {
            localStorage.setItem("collapsedFolders", JSON.stringify(Array.from(collapsedFoldersState)));
        } catch (err) {
            // Ignore: cache is optional
        }
    }
    // [ADDED] Persist the synced order and remember that it was applied
    await saveOrder();
    await chrome.storage.local.set({ folderOrder: foldersState.map((folder) => folder.id), syncStamp: lastSync.s_t });
}

// Write only the values that differ from the synced ones
async function pushSync() {
    syncTimerId = null;
    const data = {
        s_f: foldersState.map((folder) => getFolderHash(folder.id)).slice(0, SYNC_MAX_ITEMS),
        s_c: foldersState.filter((folder) => collapsedFoldersState.has(folder.id)).map((folder) => getFolderHash(folder.id)).slice(0, SYNC_MAX_ITEMS)
    };
    for (const folder of foldersState) {
        const hashes = shortcutsState.filter((item) => item.parentId === folder.id).map((item) => hashText(item.url));
        if (hashes.length > 0) {
            data["s_o_" + getFolderHash(folder.id)] = hashes.slice(0, SYNC_MAX_ITEMS);
        }
    }
    const changed = {};
    for (const key of Object.keys(data)) {
        if (JSON.stringify(data[key]) !== JSON.stringify(lastSync[key])) {
            changed[key] = data[key];
        }
    }
    try {
        if (Object.keys(changed).length > 0) {
            changed.s_t = Date.now(); // [ADDED]
            Object.assign(lastSync, changed);
            await chrome.storage.sync.set(changed);
            await chrome.storage.local.set({ syncStamp: changed.s_t }); // [ADDED]
        }
    } catch (err) {
        console.error("Failed to sync settings:", err);
    } finally {
        syncPending = syncTimerId !== null;
    }
}

// [ADDED] Sync keys of a folder and all its subfolders
function getFolderSyncKeys(folderId) {
    const isSameOrInside = (folder) => {
        while (folder) {
            if (folder.id === folderId) {
                return true;
            }
            folder = findFolderById(folder.parentId);
        }
        return false;
    };
    return foldersState.filter(isSameOrInside).map((folder) => "s_o_" + getFolderHash(folder.id));
}

// [ADDED] Remove keys of folders that the user renamed or deleted
async function removeSyncKeys(keys) {
    for (const key of keys) {
        delete lastSync[key];
    }
    try {
        await chrome.storage.sync.remove(keys);
    } catch (err) {
        console.error("Failed to remove synced settings:", err);
    }
}

// Call only after a user action
function scheduleSync() {
    syncPending = true;
    clearTimeout(syncTimerId);
    syncTimerId = setTimeout(pushSync, 500);
}

window.addEventListener("pagehide", () => {
    if (syncTimerId !== null) {
        clearTimeout(syncTimerId);
        pushSync();
    }
});

// Changes from another device
chrome.storage.onChanged.addListener(async (changes, areaName) => {
    if (areaName !== "sync" || syncPending || dragSession) {
        return;
    }
    const isNew = Object.keys(changes).some((key) => key.startsWith("s_") && JSON.stringify(changes[key].newValue) !== JSON.stringify(lastSync[key]));
    if (!isNew) {
        return;
    }
    await loadState(false); // [CHANGED]
    renderGrid();
});

document.addEventListener("pointermove", (event) => {
    scrollPointer = { x: event.clientX, y: event.clientY };
    if (scrollFrameId === null && isDraggingNow()) {
        scrollFrameId = requestAnimationFrame(autoScrollStep);
    }
});

// [ADDED] About window
function showAboutDialog() {
    document.querySelectorAll(".confirm-dialog").forEach((el) => el.remove());
    const overlay = document.createElement("div");
    overlay.className = "confirm-dialog";
    const box = document.createElement("div");
    box.className = "confirm-dialog-box";

    const addElement = (parent, tag, className, text) => {
        const el = document.createElement(tag);
        el.className = className;
        el.textContent = text;
        parent.appendChild(el);
        return el;
    };

    const closeBtn = addElement(box, "button", "confirm-dialog-close", "\u00D7");
    closeBtn.type = "button";
    closeBtn.setAttribute("aria-label", i18n("formCancelBtn"));

    const logo = addElement(box, "img", "about-logo", "");
    logo.src = "icons/brand.svg";
    logo.alt = "";

    addElement(box, "p", "confirm-dialog-title", i18n("extName"));
    addElement(box, "p", "confirm-dialog-text", i18n("aboutVersion", [chrome.runtime.getManifest().version]));

    const help = addElement(box, "dl", "about-help", "");
    addElement(help, "dt", "", i18n("aboutKeysBackground"));
    addElement(help, "dd", "", i18n("aboutTextBackground"));
    addElement(help, "dt", "", i18n("aboutKeysFolder"));
    addElement(help, "dd", "", i18n("aboutTextFolder"));
    addElement(help, "dt", "", i18n("aboutKeysIcon")); // [ADDED]
    addElement(help, "dd", "", i18n("aboutTextIcon")); // [ADDED]

    const footer = addElement(box, "p", "confirm-dialog-text", "\u00A9 2boom, 2026-27 \u00B7 ");
    const link = addElement(footer, "a", "about-link", "Github");
    link.href = "https://github.com/2boom-ua/bookmarkhub";
    link.target = "_blank";
    link.rel = "noopener noreferrer";

    overlay.appendChild(box);
    document.body.appendChild(overlay);

    const onKeyDown = (event) => {
        if (event.key === "Escape") {
            close();
        }
    };
    const close = () => {
        document.removeEventListener("keydown", onKeyDown);
        overlay.classList.remove("is-open");
        setTimeout(() => overlay.remove(), 150);
    };
    closeBtn.addEventListener("click", close);
    overlay.addEventListener("click", (event) => {
        if (event.target === overlay) {
            close();
        }
    });
    document.addEventListener("keydown", onKeyDown);
    requestAnimationFrame(() => overlay.classList.add("is-open"));
    closeBtn.focus();
}

// [ADDED] Remember the scroll position of the grid
const gridContainerEl = appsGridEl.parentElement;

function restoreScroll() {
    try {
        gridContainerEl.scrollTop = Number(localStorage.getItem("scrollTop")) || 0;
    } catch (err) {
        // Ignore: position is optional
    }
}

gridContainerEl.addEventListener("scroll", () => {
    // Do not overwrite the position while search results are shown
    if (searchQuery.trim()) {
        return;
    }
    try {
        localStorage.setItem("scrollTop", String(gridContainerEl.scrollTop));
    } catch (err) {
        // Ignore: position is optional
    }
}, { passive: true });

document.getElementById("aboutBtn").addEventListener("click", showAboutDialog);

document.addEventListener("DOMContentLoaded", async () => {
    // [ADDED]
    applyI18n();
    await loadState();
    renderGrid();
    restoreScroll(); // [ADDED]
});