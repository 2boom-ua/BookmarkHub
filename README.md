# Bookmark Hub

A Chrome extension (Manifest V3) that replaces the New Tab page with a grid of your browser bookmarks, grouped by folder.

![Version](https://img.shields.io/badge/version-1.1.0-green.svg)

<div align="center">  
    <img src="https://github.com/2boom-ua/BookmarkHub/blob/main/docs/screenshot.png?raw=true" alt="TabDeck: light and dark themes"  width="672" height="378">
</div>

## Features

**Browsing**

- Bookmarks shown as tiles, grouped by folders and subfolders
- Collapsible folders (the state is remembered)
- The number of columns follows the window width (up to 1280 px)
- `Ctrl`/`Cmd` + click or middle click opens a bookmark in a background tab
- `Alt` + click (`Option` + click on macOS) on a folder header opens all its bookmarks in background tabs (subfolders are not included; asks for confirmation above 10 tabs)
- `Alt` + click on a tile reloads its icon straight from the site (asks for permission for that site)
- Letter icons for sites without a favicon
- Light and dark themes (follows the system setting)
- English, Ukrainian and Russian interface

**Search**

- Live filtering by name or URL, including collapsed folders
- Finds matches typed in the wrong keyboard layout (EN ↔ UK/RU)
- Start typing on the page to search (once the page has focus)
- Web search with your default search engine (`Enter` or the search button)
- Keyboard navigation: `↓` selects the first tile, arrow keys move, `Enter` opens, `Esc` clears the search

**Edit mode**

- Drag and drop to reorder tiles
- Drop a tile anywhere inside another folder to move it
- Drag folder headers to reorder folders on the same level
- Auto-scroll while dragging
- Edit or delete bookmarks, with undo for the last deleted one (5 seconds)
- Rename or delete folders
- Create new folders (available outside edit mode too)

Open tabs stay in sync with each other.

> **Note:** Bookmark Hub works directly with your browser bookmarks. Editing, moving or deleting an item here changes it in the browser too. Deleting a folder also deletes everything inside it and cannot be undone.

## Installation

### From Edge Add-ons
[![Available in Microsoft Edge Add-ons](https://img.shields.io/badge/Microsoft%20Edge%20Add--ons-Install-0078D7?logo=microsoftedge&logoColor=white)](https://microsoftedge.microsoft.com/addons/detail/bookmark-hub/ohfcdljnlkdelgllnkklhcclojomakej)

## Manual Installation (Developer Mode)

1. Download or clone this repository.
2. Open `chrome://extensions` (or `edge://extensions`).
3. Enable **Developer mode**.
4. Click **Load unpacked** and select the project folder.
5. Open a new tab.

Requires Chrome 104 or later.

## Permissions

| Permission | Used for |
|---|---|
| `bookmarks` | Reading and changing bookmarks and folders |
| `storage` | Saving the tile and folder order |
| `favicon` | Showing site icons from the browser cache |
| `search` | Searching with the default search engine |

## Privacy

Bookmark Hub has no analytics and no server of its own.

Site icons come from the browser's own cache. If there is no icon, Bookmark Hub draws one with letters from the bookmark name. No icon requests are sent to third parties.

## Limitations

- Only `http` and `https` bookmarks are shown.
- New bookmarks are added through the browser, not from the New Tab page.
- Tile order, folder order and collapsed folders sync through the browser's extension sync. Chrome and Edge do not sync with each other.

## Project structure

```
├── _locales/
│   └── en/
│   │   └── messages.json
│   └── ru/
│   │   └── messages.json
│   └── uk/
│       └── messages.json
├── icons/*.svg, *.png
├── index.css
├── index.html
├── index.js
└── manifest.json
```

## License

Copyright © 2026 2boom
