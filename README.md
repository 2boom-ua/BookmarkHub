<div align="center">  
    <img src="https://github.com/2boom-ua/TabDesk/blob/main/icons/icon128.png?raw=true" alt="" width="128" height="128">
</div>

# TabDeck

A Chrome extension (Manifest V3) that replaces the New Tab page with a grid of your browser bookmarks, grouped by folder.

![Version](https://img.shields.io/badge/version-1.0.0-blue.svg)

<div align="center">  
    <img src="https://github.com/2boom-ua/TabDesk/blob/main/docs/screenshot.png?raw=true" alt="TabDeck: light and dark themes"  width="413" height="477">
</div>

## Features

- Bookmarks shown as tiles, grouped by folders and subfolders
- Collapsible folders (the state is remembered)
- Live filtering by name or URL, including collapsed folders
- Web search with your default search engine (`Enter` or the search button)
- Keyboard navigation: `↓` selects the first tile, arrow keys move, `Enter` opens, `Esc` clears the search
- Edit mode:
  - drag and drop to reorder tiles
  - drop a tile on a folder header to move it
  - edit or delete bookmarks
  - rename or delete folders
- Create new folders
- Undo for the last deleted bookmark (5 seconds)
- Light and dark themes (follows the system setting)

> **Note:** TabDeck works directly with your browser bookmarks. Editing, moving or deleting an item here changes it in the browser too. Deleting a folder also deletes everything inside it and cannot be undone.

## Installation

1. Download or clone this repository.
2. Open `chrome://extensions`.
3. Enable **Developer mode**.
4. Click **Load unpacked** and select the project folder.
5. Open a new tab.

Requires Chrome 104 or later.

## Permissions

| Permission | Used for |
|---|---|
| `bookmarks` | Reading and changing bookmarks and folders |
| `storage` | Saving the tile order |
| `favicon` | Showing site icons from the browser cache |
| `search` | Searching with the default search engine |

## Privacy

TabDeck has no analytics and no server of its own.

If the browser has no icon for a site, the extension requests it from Google's favicon service (`google.com/s2/favicons`). This sends the **domain name** of that bookmark to Google.

## Limitations

- Only `http` and `https` bookmarks are shown.
- New bookmarks are added through the browser, not from the New Tab page.
- The custom tile order is stored locally and is not synced between devices.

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
