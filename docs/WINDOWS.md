# Running TAXFLOW AI on Windows

## Option A — the app, with nothing else to install (recommended)

1. Open <https://github.com/Gnnx/Taxflow/releases/latest> and download
   **`taxflow-ai-<version>-windows-x64.zip`** (~105 MB — it carries its own Node runtime).
2. Right-click the ZIP → **Extract All**. Extract it somewhere you can write to:
   Desktop, Documents, `C:\TAXFLOW`. Not `C:\Program Files`.
3. **Install it (recommended):** double-click **`INSTALL.cmd`**. It copies the app to
   `%LOCALAPPDATA%\Programs\TAXFLOW AI`, creates a Desktop and a Start-menu shortcut and
   registers a normal *Apps & features* entry — per user, no administrator rights. After
   that, start it like any other program: Windows key → type `TAXFLOW AI` → Enter.
   Remove it from *Settings → Apps → Installed apps*, or with `UNINSTALL.cmd` in the
   installed folder (it asks before deleting your data).
4. **Or run it where it is:** double-click **`TAXFLOW AI.cmd`**. The window that opens is
   the app's log; your browser opens by itself at <http://localhost:3000> in about 20
   seconds (longer the very first time, while the demo database is created).
   **`ADD DESKTOP SHORTCUT.cmd`** then puts an icon on the Desktop and in the Start menu
   that starts this folder directly.

Sign in with `besnik.gashi@example.com` / `Taxflow!2026` (the other five demo logins are
listed in `README-FIRST.txt` inside the folder).

| Inside the folder | What it is |
| --- | --- |
| `TAXFLOW AI.cmd` | starts everything, opens the browser |
| `TAXFLOW AI (no window).vbs` | same, without the black window; stop it with `STOP TAXFLOW AI.cmd` |
| `INSTALL.cmd` | installs for the current user: shortcuts + *Apps & features* entry |
| `UNINSTALL.cmd` | removes it again; asks before deleting `data\` |
| `ADD DESKTOP SHORTCUT.cmd` | Desktop + Start-menu icon for the folder you are in |
| `STOP TAXFLOW AI.cmd` | stops the no-window variant |
| `data\` | your database, uploaded documents, log and generated keys |
| `runtime\node.exe` | the Node runtime — this is why nothing needs installing |
| `README-FIRST.txt` | the same instructions, offline |

Things to expect:

- **SmartScreen / "Windows protected your PC"** — the launchers are unsigned. *More info*
  → *Run anyway*; nothing leaves your machine.
- **Firewall prompt** — the app listens on `127.0.0.1` only, so you can deny it.
- **Antivirus may mention the `.vbs`** — use `TAXFLOW AI.cmd` if it does.
- **Reset the demo data** — close the app and delete the `data` folder.
- **The app moved to another port** — it picks the next free port and prints the address;
  `data\url.txt` always holds the current one.

## Option B — from source

Everything in this repository now runs from `npm` on Windows — no bash, no WSL, no
Git Bash, no Docker required. If a terminal told you `'bash' is not recognized` or
`npm.ps1 cannot be loaded`, that was the old launcher; it is gone.

## One-time setup

1. **Node 20 or newer** — install the LTS build from <https://nodejs.org>. During setup,
   leave *"Add to PATH"* checked. Then open a **new** terminal (existing ones keep the old
   PATH) and check:

   ```powershell
   node --version      # v20.x or v22.x
   npm --version
   ```

2. **Git** (only needed to clone and to cut releases) — <https://git-scm.com/download/win>.

3. **Python 3.10+** (only for the AI service) — <https://www.python.org/downloads/windows>.
   Tick **"Add python.exe to PATH"** in the installer. Without Python the app still runs;
   the assistant and extraction simply use the manual path (`AI_ENABLED=false`).

## Start the app

In PowerShell (no administrator rights needed — an admin shell is what usually blocks
`npm.ps1`, see below):

```powershell
git clone https://github.com/Gnnx/Taxflow.git
cd Taxflow
npm install
npm run dev
```

`git clone` takes the repository **URL** — that is the only `git` command with an address in
it. `git pull` with nothing after it only means "download the newest commits for the folder I
am standing in", so it needs to run inside the `Taxflow` folder that `git clone` created.

Wait for this banner, then open <http://localhost:3000>:

```
  TAXFLOW AI is running
  ──────────────────────
  Web        http://localhost:3000
  Network    http://192.168.1.24:3000   (phone / other devices on the same Wi-Fi)
  API        http://localhost:4000/health
  AI service http://localhost:8000/healthz

  Sign in with  besnik.gashi@example.com  /  Taxflow!2026
  Press Ctrl-C in this window to stop.
```

`npm run dev` compiles the API, creates `services/ai/.venv` with the Windows layout
(`.venv\Scripts\python.exe`), installs the Python dependencies once, then starts the API,
the AI service and the Next.js dev server. Ctrl-C stops all three.

First run takes 2–5 minutes (npm and pip downloads). Later starts take a few seconds.

## Common commands

```powershell
npm run dev            # everything, with hot reload
npm run dev:api        # only the API (compiles, then runs on :4000)
npm run dev:web        # only the web app on :3000
npm run dev:ai         # only the AI service on :8000
npm test               # 117 API tests
npm run reset:demo     # wipe the demo database (stop the API first)
npm run build          # production build of API + web
npm start              # run the production build on one port (:3000)
npm run bundle         # zip for uploading to a web host  -> artifacts\
npm run release -- patch "what changed"   # tag + push + GitHub release
```

Changing ports, if something already uses 3000/4000/8000:

```powershell
$env:WEB_PORT=3001; $env:API_PORT=4001; npm run dev
```

## Errors you are likely to hit, and the fix

| Message | Cause | Fix |
| --- | --- | --- |
| `fatal: not a git repository (or any of the parent directories): .git` | `git pull` ran in a folder that is not a clone — the user folder, Downloads, or a folder you made from the ZIP | `cd` into the clone first: `cd $HOME\Taxflow`, or clone it: `git clone https://github.com/Gnnx/Taxflow.git` |
| `git pull` prints `Already up to date.` | nothing to download — this is success, not an error | just run `npm install` and `npm run dev` |
| `There is no tracking information for the current branch` | the clone is on a branch with no upstream | `git pull origin main` |
| `git pull` prints `error: Your local changes ... would be overwritten` | files were edited in place | `git stash` then `git pull`, or delete the folder and clone again |
| `'git' is not recognized as an internal or external command` | Git for Windows is not installed or not on PATH | install it from <https://git-scm.com/download/win>, then open a new terminal — or skip git entirely and use the ZIP |
| `'bash' is not recognized as an internal or external command` | an old checkout ran `bash scripts/dev.sh` | `git pull origin main` — `npm run dev` is now pure Node |
| `npm.ps1 cannot be loaded because running scripts is disabled on this system` | PowerShell execution policy | run `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`, or use `npm.cmd run dev` |
| `'npm' is not recognized...` | Node not on PATH, or the terminal predates the install | reopen the terminal; reinstall Node with *Add to PATH* |
| `'node' is not recognized...` | same as above | same |
| `EACCES`/`EPERM` during `npm install` | the shell is **administrator** and npm's cache is in another profile | run in a normal terminal, not as admin |
| `EADDRINUSE :::3000` (or 4000/8000) | another process holds the port | the launcher tells you which port; close that app or set `$env:WEB_PORT` |
| `Python was not found` / `python is not recognized` | Python missing from PATH | install Python with *Add python.exe to PATH*, or `$env:AI_ENABLED="false"; npm run dev` |
| `error: Microsoft Visual C++ 14.0 ... required` while installing Python packages | very old Python / missing build tools | install the latest Python 3.12 — the pinned requirements have wheels |
| `EPERM: operation not permitted, open ...\.data\pgdata` | the API is running in another window | Ctrl-C that window, or close it in Task Manager, then `npm run reset:demo` |
| app loads but every page says *not authenticated* / the console shows `ECONNREFUSED 127.0.0.1:4000` | API not running or on another port | `npm run dev` starts it; check <http://localhost:4000/health> |
| Windows Defender Firewall prompt | the dev server listens on `0.0.0.0` so a phone on your Wi-Fi can connect | allow it for *Private* networks; it is not needed for localhost use |

## Do I even need git?

No. If you only want to run the app, the ZIP from a release page is enough:

1. Download `taxflow-ai-x.y.z.zip` from <https://github.com/Gnnx/Taxflow/releases/latest>.
2. Extract it (right-click → *Extract All*). The extracted folder is **not** a git repository,
   so `git pull` inside it always fails with `not a git repository` — use the ZIP only for
   running, not for updating.
3. `cd` into the extracted folder and run `npm install`, then `npm run dev`.

To get newer versions you download a newer ZIP, or you switch to a clone:

```powershell
cd $HOME
git clone https://github.com/Gnnx/Taxflow.git
```

Git, not the ZIP, is what makes `git pull` work later.

## Where your data lives

- Database: `apps\api\.data\pgdata` (embedded PostgreSQL — no server to install)
- Uploaded documents: `apps\api\.data\documents`
- Nothing else is written outside the repository, and none of it is committed.

To start over: stop the app, then `npm run reset:demo` and `npm run dev`.

## Notes for production on Windows

`npm run build` then `npm start` serves the whole platform on one port — the same thing a
host runs (`server.mjs`). It is fine for a demo or an internal server; for a public site
use a Linux host, see [`DEPLOY.md`](DEPLOY.md).
