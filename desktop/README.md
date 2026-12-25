# Sales for Microbiz — Windows Installer

This folder packages the web app into a standalone Windows NSIS installer (`Sales-for-Microbiz-Setup-1.0.0.exe`) with Desktop and Start Menu shortcuts.

## Option 1: Build automatically with GitLab CI/CD (No Windows setup needed)
1. Push this project to your GitLab repository (`.gitlab-ci.yml` is already included), or enable the automatic GitHub-to-GitLab sync workflow below.
2. Open **Build → Pipelines** in GitLab and click **Run pipeline** (or push a `v*` tag like `v1.0.0`, or click the manual play button on `build-windows-installer` after a push to your default branch).
3. When `build-windows-installer` finishes, download the `.exe` installer from the job's **Job artifacts**.

### Optional: Auto-Sync from GitHub to GitLab (Free)
1. In GitLab, create a Project Access Token (**Settings → Access tokens**) with the **Maintainer** role and **`write_repository`** scope (or use a Personal Access Token with `write_repository`).
2. In your GitHub repo, open **Settings → Secrets and variables → Actions → New repository secret** and add:
   - `GITLAB_REPO_URL` — your GitLab repo HTTPS URL (e.g. `https://gitlab.com/your-user/your-repo.git`)
   - `GITLAB_TOKEN` — the GitLab access token from step 1
3. Every push to GitHub (or clicking **Actions → Sync to GitLab → Run workflow**) will automatically push your branch and tags to GitLab.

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
- The desktop app runs 100% locally with no sign-in or cloud account required, serving the bundled build over `http://localhost:41731/` so your local IndexedDB/localStorage data persists across restarts and updates.
- Open the **Local Sync** tab to pick your Microbiz folder (e.g. `C:\Microbiz` or a Google Drive for Desktop folder) and auto-sync `.dbf` files straight from disk.
- The installer is unsigned, so Windows SmartScreen may show "More info → Run anyway" on first launch.
