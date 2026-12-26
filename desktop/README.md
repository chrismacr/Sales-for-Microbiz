# Sales for Microbiz — Windows Installer (Rust + Tauri v2)

The Windows desktop app is powered by **Tauri v2 (Rust)** and Windows' built-in **Microsoft Edge WebView2**, producing a compact standalone `.exe` NSIS installer (~5–10 MB) with Desktop and Start Menu shortcuts and fast native Rust file/network operations.

## Option 1: Build automatically with GitHub Actions (Recommended — No Windows setup needed)
1. Push/sync this project to GitHub.
2. Open the **Actions** tab in your GitHub repository.
3. Select **Build Windows Installer** and click **Run workflow** (or push a `v*` tag like `v1.0.1`).
4. When it finishes, download the `.exe` installer from the run's **Artifacts** or from **Releases** (which also powers the in-app **Check GitHub for Updates** button in Settings).

## Option 2: Build locally on Windows
1. Install **Node.js 22+** and **Rust** (`https://rustup.rs`, with Visual Studio C++ Build Tools).
2. Double-click `desktop\build-windows.bat` (or pass an explicit version like `desktop\build-windows.bat 1.0.2`).
3. Find the generated installer inside `src-tauri\target\release\bundle\nsis\`.

## Notes
- Runs 100% locally with no sign-in or cloud account required. Your inventory, product photos, cost history, overrides, and settings stay stored locally on your PC across restarts and updates.
- Native Rust commands handle local Microbiz `.dbf` folder reads, product image search/download, and GitHub update downloads without bundling Node.js or Chromium.
- Open the **Local Sync** tab to pick your Microbiz folder (e.g. `C:\Microbiz` or a Google Drive for Desktop folder) and auto-sync `.dbf` files straight from disk.
- The installer is unsigned, so Windows SmartScreen may show "More info → Run anyway" on first launch.
