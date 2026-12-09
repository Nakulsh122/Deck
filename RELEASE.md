# FreeDeck Release Guide

Use this guide whenever you publish or update a release on **[GitHub Releases](https://github.com/Nakulsh122/Deck/releases)**.

---

## 1. Where the Release Files Come From

### Windows PC Server (`.exe`)
Built locally into `pc-server/release/` by running:
```powershell
cd pc-server
npm run dist:win
```
Files to attach from `pc-server/release/`:
* `FreeDeck Setup 1.0.0.exe` — Windows installer (configures port `8080` firewall rule automatically)
* `FreeDeck 1.0.0.exe` — Portable standalone `.exe` (no installation needed)

### Android Mobile App (`.apk`)
Since Java/Gradle is not installed locally on Windows, get the `.apk` using **either** method below:

* **Option A — GitHub Actions (Recommended, automatic):**
  1. Push a version tag (e.g. `git push origin v1.0.0`) **or** open **GitHub → Actions → Build & Publish FreeDeck Release → Run workflow** and enter the tag (`v1.0.0`).
  2. Wait for the workflow to finish. It builds `FreeDeck-Android.apk` (alongside the Windows `.exe` files) and attaches it directly to the GitHub Release.
  3. *(Or download the `android-mobile-app` artifact from the GitHub Actions run and upload `FreeDeck-Android.apk` manually to your release.)*

* **Option B — Expo EAS Build (Manual upload):**
  ```powershell
  cd mobile-app
  npx eas-cli build -p android --profile preview
  ```
  When EAS finishes, download the `.apk` from the link printed in the terminal, optionally rename it to `FreeDeck-Android.apk`, and drag-and-drop it into the GitHub Release assets.

---

## 2. Copy-Paste GitHub Release Notes (`v1.0.0`)

```markdown
## FreeDeck v1.0.0

Control your Windows PC with one tap from your Android phone over local Wi-Fi.

### Downloads
* **Windows Installer (Recommended):** `FreeDeck Setup 1.0.0.exe` (automatically opens TCP port `8080` in Windows Firewall)
* **Windows Portable:** `FreeDeck 1.0.0.exe` (no installation required)
* **Android App:** `FreeDeck-Android.apk` (install on Android; allow *Install unknown apps* if prompted)

### What's Included
* **Folder-Themed Deck Layout:** Ready-to-use **System** (`Alt + Tab` window switcher, browser tab switching, Show Desktop), **YouTube**, **Spotify**, and **Media** folders.
* **One-Tap PC Execution:** Execute keyboard shortcuts and media controls instantly via `@nut-tree-fork/nut-js`.
* **Add Folders & Shortcuts on Phone or PC:** Create custom folders and key combos directly on your phone (`+ New`) or in **Deck Studio** on PC with live two-way sync.
* **Seamless Auto-Reconnect:** Scan the QR code once—your phone remembers the PC and reconnects automatically on launch.
* **Optional Google Cloud Sync:** Sign in with Google on the PC app to back up and restore your shortcuts across devices.

### Quick Setup
1. Run `FreeDeck Setup 1.0.0.exe` (or `FreeDeck 1.0.0.exe`) on your Windows PC.
2. Install `FreeDeck-Android.apk` on your Android phone (same Wi-Fi as your PC).
3. Open FreeDeck on your phone → **Pair with PC** → scan the QR code on your PC screen.
```
