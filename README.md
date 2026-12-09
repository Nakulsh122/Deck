# FreeDeck

**FreeDeck** turns your Android phone into a fast, zero-cost alternative to expensive hardware Stream Decks.

Built out of the everyday hassle of having to get up just to switch windows, flip browser tabs, toggle fullscreen, or pause a video from across the room, FreeDeck lets you do a **one-time setup** of your favorite shortcuts and control desktop apps, browser tabs, media players, and system actions with a single tap over local Wi-Fi.

---

## Why FreeDeck?

* **Replace Expensive Hardware Stream Decks:** Use the phone you already own as a tactile, folder-organized macro deck—no extra hardware, cables, or subscriptions needed.
* **Set Up Once, Control Everything:** Configure your buttons once and trigger real keyboard combos across applications, browser tabs, YouTube, Spotify, and Windows system controls.
* **Folder-Themed Box Layout:** Clean, color-coded deck folders ready out of the box:
  * **System:** Switch Window (`Alt + Tab`), Next/Previous Browser Tab (`Ctrl + Tab` / `Ctrl + Shift + Tab`), Close Tab (`Ctrl + W`), Show Desktop (`Win + D`), and Task View (`Win + Tab`).
  * **YouTube:** Play/Pause (`K`), Back/Forward 10s (`J` / `L`), Mute (`M`), Fullscreen (`F`), Captions (`C`), and Next/Previous Video.
  * **Spotify & Media:** Global Play/Pause, Next/Previous Track, Volume Up/Down, and Mute (works even when the player is in the background).
* **Create Folders & Shortcuts Anywhere:** Add new folders and custom key combos directly from your **phone** (`+ New`) or **Deck Studio** on your PC—updates sync live in both directions.
* **Scan Once, Auto-Reconnect Forever:** Pair via QR code once; your phone remembers your PC and reconnects automatically whenever you open the app.
* **System Tray & Cloud Backup:** Minimizes quietly to the Windows system tray and supports optional **Sync with Google** to restore your personal shortcut setup on another PC.

---

## Download & Quick Start

Download the latest release from **[GitHub Releases](https://github.com/Nakulsh122/Deck/releases)**:

1. **Windows PC:** Download and run **`FreeDeck Setup 1.0.1.exe`** (automatically opens TCP port `8080` in Windows Defender Firewall).
2. **Android Phone:** Download and install **`FreeDeck-Android.apk`** (allow *Install unknown apps* if prompted).
3. **One-Time Pair:**
   * Connect your phone and PC to the same Wi-Fi network.
   * Open **FreeDeck** on your PC (starts on **Pair Device** with a QR code).
   * Open **FreeDeck** on your phone → **Pair with PC** → scan the QR code.

---

## How It Works

* **PC Server (`pc-server/`):** Electron + React desktop app hosting a local WebSocket/HTTP server on port `8080`, persisting your pairing secret and shortcuts locally, and executing real OS shortcuts via `@nut-tree-fork/nut-js`.
* **Mobile Client (`mobile-app/`):** React Native (Expo SDK 58) controller with QR pairing, `AsyncStorage` auto-reconnect, Android navigation gesture support, and a themed box-grid UI.

---

## Development Setup

```powershell
# 1. PC Server (Electron + Vite)
cd pc-server
npm install
npm run dev        # Run in dev mode
npm run dist:win   # Build Windows setup installer into pc-server/release/

# 2. Mobile App (Expo Go SDK 58)
cd mobile-app
npm install
npx expo start
```

Releases (`FreeDeck Setup *.exe` + `FreeDeck-Android.apk`) are built and published automatically via [release.yml](.github/workflows/release.yml) on every `v*` tag push. See [RELEASE.md](RELEASE.md) for release notes and publishing steps.
