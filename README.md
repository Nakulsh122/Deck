# FreeDeck

**FreeDeck** turns your Android phone into a low-latency, wireless shortcut deck for your Windows PC over your local Wi-Fi network — no subscriptions, cables, or extra hardware required.

---

## Key Features

* **Folder-Themed Box Layout:** Organize actions into clean, color-coded deck folders with built-in presets ready out of the box:
  * **System:** Switch Window (`Alt + Tab`), Next/Previous Browser Tab (`Ctrl + Tab` / `Ctrl + Shift + Tab`), Close Tab (`Ctrl + W`), Show Desktop (`Win + D`), and Task View (`Win + Tab`).
  * **YouTube:** Play/Pause (`K`), Back/Forward 10s (`J` / `L`), Mute (`M`), Fullscreen (`F`), Captions (`C`), and Next/Previous Video.
  * **Spotify & Media:** Global Play/Pause, Next/Previous Track, Volume Up/Down, and Mute (works even when Spotify is minimized).
* **Instant One-Tap Execution:** Tap any button on your phone to trigger real keyboard shortcuts and media keys on your PC in milliseconds via WebSockets and `@nut-tree-fork/nut-js`.
* **Create Folders & Shortcuts Anywhere:** Add new folders and custom key combinations directly from the **mobile app** (`+ New`) or the PC **Deck Studio** tab — changes sync live in both directions and persist locally.
* **Scan Once, Auto-Reconnect Forever:** Pair via QR code (or manual IP) once. Your phone remembers the PC and reconnects automatically whenever you reopen the app.
* **Runs Quietly in the System Tray:** Closing the FreeDeck PC window keeps the server active in the Windows system tray and can launch automatically at login.
* **Optional Google Cloud Sync:** Sign in with Google on the PC app (`Sync with Google`) to back up your custom folders and shortcuts to Firebase Firestore and restore them on another PC.

---

## Download & Quick Start

Download the latest release directly from **[GitHub Releases](https://github.com/Nakulsh122/Deck/releases)**:

1. **Windows PC:** Download and run **`FreeDeck Setup x.x.x.exe`** (automatically configures the Windows Defender Firewall rule for port `8080`).
2. **Android Phone:** Download and install **`FreeDeck-Android.apk`** (enable *Install unknown apps* if prompted).
3. **Pair:**
   * Make sure your PC and phone are on the same Wi-Fi network.
   * Launch **FreeDeck** on your PC (it opens on **Pair Device** with your QR code).
   * Open **FreeDeck** on your phone → **Pair with PC** → scan the QR code.

---

## How It Works

* **PC Server (`pc-server/`):** An Electron + React desktop app that runs a local HTTP/WebSocket server on port `8080`, persists your pairing secret and shortcuts locally (`AppData`), and simulates native keystrokes via `@nut-tree-fork/nut-js`.
* **Mobile Client (`mobile-app/`):** A React Native (Expo SDK 58) app featuring QR pairing, `AsyncStorage` auto-reconnect, Android gesture navigation support, and a tactile box-grid controller.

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

Releases are built and published automatically (Windows Setup `.exe` + Android `.apk`) via [release.yml](.github/workflows/release.yml) when pushing a `v*` tag. See [RELEASE.md](RELEASE.md) for release notes and publishing steps.
