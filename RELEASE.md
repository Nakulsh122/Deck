# FreeDeck Release Guide

Use this guide whenever you publish or update a release on **[GitHub Releases](https://github.com/Nakulsh122/Deck/releases)**.

---

## 1. Release Artifacts

Each GitHub Release includes two assets:
* **`FreeDeck Setup x.x.x.exe`** — Windows NSIS installer (automatically configures the port `8080` firewall rule and system tray).
* **`FreeDeck-Android.apk`** — Android standalone APK.

---

## 2. How to Publish a New Release

1. Update the version number in:
   * `pc-server/package.json` (`"version"`)
   * `mobile-app/app.json` (`"expo.version"`)
2. Commit, push `master`, and push a matching `v*` tag:
   ```powershell
   git add -A
   git commit -m "Release v1.0.1"
   git push origin master
   git tag v1.0.1
   git push origin v1.0.1
   ```
3. GitHub Actions ([release.yml](.github/workflows/release.yml)) automatically builds both `FreeDeck Setup x.x.x.exe` and `FreeDeck-Android.apk` and attaches them to the release.

---

## 3. Copy-Paste GitHub Release Notes

```markdown
## FreeDeck v1.0.2

Control your Windows PC with one tap from your Android phone over local Wi-Fi — a zero-cost, wireless replacement for hardware Stream Decks.

### Downloads
* **Windows Installer:** `FreeDeck Setup 1.0.2.exe` (automatically opens TCP port `8080` in Windows Firewall)
* **Android App:** `FreeDeck-Android.apk` (install on Android; allow *Install unknown apps* if prompted)

### Features
* **Folder-Themed Deck Layout:** Ready-to-use **System** (`Alt + Tab` window switcher, browser tab switching, Show Desktop), **YouTube**, **Spotify**, and **Media** folders.
* **One-Tap PC Execution:** Execute keyboard shortcuts and media controls instantly via `@nut-tree-fork/nut-js`.
* **Add Folders & Shortcuts on Phone or PC:** Create custom folders and key combos directly on your phone (`+ New`) or in **Deck Studio** on PC with live two-way sync.
* **Seamless Auto-Reconnect:** Scan the QR code once—your phone remembers the PC and reconnects automatically on launch.
* **Optional Google Cloud Sync:** Sign in with Google on the PC app to back up and restore your shortcuts across devices.

### Quick Setup
1. Run `FreeDeck Setup 1.0.2.exe` on your Windows PC.
2. Install `FreeDeck-Android.apk` on your Android phone (same Wi-Fi as your PC).
3. Open FreeDeck on your phone → **Pair with PC** → scan the QR code on your PC screen.
```
