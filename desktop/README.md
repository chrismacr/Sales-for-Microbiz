# Sales for Microbiz — Windows Installer

This folder packages the web app into a standalone Windows NSIS installer (`Sales-for-Microbiz-Setup-1.0.0.exe`) with Desktop and Start Menu shortcuts.

## Option 1: Build automatically with GitLab CI/CD (No Windows setup needed)
1. Push this project to your GitLab repository (`.gitlab-ci.yml` is already included).
2. Open **Build → Pipelines** in GitLab and click **Run pipeline** (or push a `v*` tag like `v1.0.0`, or click the manual play button on `build-windows-installer` after a push to your default branch).
3. When `build-windows-installer` finishes, download the `.exe` installer from the job's **Job artifacts**.

## Option 2: Build automatically with GitHub Actions (No Windows setup needed)
1. Push/sync this project to GitHub.
2. Open the **Actions** tab in your GitHub repository.
3. Select **Build Windows Installer** and click **Run workflow**.
4. When it finishes, download **Sales-for-Microbiz-Windows-Installer** (`.exe`) from the run's **Artifacts** section.

## Option 3: Build locally on Windows
1. Install Node.js 22+ on your Windows PC.
2. Double-click `desktop\build-windows.bat`.
3. Find the generated installer inside `desktop\release\`.

## Notes
- The desktop app serves the bundled build over `http://localhost:41731/` so your local IndexedDB/localStorage data persists across restarts and Google Sign-In / Google Drive popups work properly (`localhost` must be in Firebase Authentication → Authorized domains).
- The installer is unsigned, so Windows SmartScreen may show "More info → Run anyway" on first launch.
