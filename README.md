# FreeDeck — Remote PC Shortcut Deck

FreeDeck turns your Android phone into a low-latency, folder-themed shortcut deck for your Windows PC over local Wi-Fi.

---

## Download (GitHub Releases)

Download both apps directly from the **[Releases](https://github.com/Nakulsh122/Deck/releases)** page:

1. **PC Server (Windows):**
   * `FreeDeck Setup x.x.x.exe` — Windows installer (automatically configures the port `8080` firewall rule and system tray).
   * `FreeDeck x.x.x.exe` — Portable standalone executable (no install required).
2. **Mobile App (Android):**
   * `FreeDeck-Android.apk` — Install on your Android phone (enable *Install unknown apps* if prompted).

---

## Quick Start

1. Launch **FreeDeck** on your Windows PC. It opens directly on the **Pair Device** tab with a QR code and runs in the system tray.
2. Open **FreeDeck** on your Android phone (connected to the same Wi-Fi network) and tap **Pair with PC**.
3. Scan the QR code shown on your PC (or switch to **Manual IP** to enter the IP, port `8080`, and secret).
4. **Seamless Auto-Reconnect:** Your phone remembers the paired PC and automatically reconnects when you reopen the app.

---

## Features

* **Themed Folder Box Layout:** Ready-to-use **System** (`Alt + Tab` window switcher, browser tab navigation, Show Desktop), **YouTube**, **Spotify**, and **Media** folders out of the box.
* **One-Tap Execution:** Tap any tile on your phone to execute keyboard shortcuts and media controls instantly on your PC via `@nut-tree-fork/nut-js`.
* **Add Folders & Shortcuts Anywhere:** Create new custom folders and button combos directly from the mobile app (`+ New`) or the PC **Deck Studio** tab—changes sync live in both directions and persist locally on the PC.
* **Optional Cloud Sync:** Optionally sign in with Google on the PC app to back up your shortcut layout to Firebase Firestore.

---

## Development

### PC Server (`pc-server/`)
```powershell
cd pc-server
npm install
npm run dev       # Run Electron + Vite in dev mode
npm run dist:win  # Build Windows NSIS installer & portable .exe into pc-server/release/
```

### Mobile App (`mobile-app/`)
```powershell
cd mobile-app
npm install
npx expo start    # Run in Expo Go (SDK 58)
```

---

## Publishing a Release to GitHub

The workflow in [release.yml](.github/workflows/release.yml) automatically builds the Windows installer, Windows portable `.exe`, and Android APK and attaches all three to a GitHub Release whenever you push a version tag (or trigger it manually from **Actions → Build & Publish FreeDeck Release**):

```powershell
git tag v1.0.0
git push origin v1.0.0
```
