TAXFLOW AI — the website build
==============================

This folder is the whole application: the web app, the API and the database.
It is already built and the dependencies are already installed, so there is
nothing to compile and nothing to `npm install` before it runs.

You need: a machine or a host with **Node.js 20 or newer** (nodejs.org), and a
place for the data folder that survives restarts (see "Where the data lives").

Start it
--------

  Linux / macOS / any host shell:
      ./START.sh                       # or: node server.mjs

  Windows (with Node installed):
      double-click START-WINDOWS.cmd   # or: node server.mjs

  Then open http://localhost:3000 — sign in with
      admin@taxflow.example / Taxflow!2026       (platform administrator)
      besnik.gashi@example.com / Taxflow!2026    (business owner, full demo data)

The port comes from $PORT (default 3000). A host that injects PORT (Render,
Railway, Fly, Cloud Run, Plesk) needs no change: run `node server.mjs` as the
start command.

What runs
---------

`server.mjs` is the only process you start. It launches the API on a private
local port (4100), waits until it answers its health check, then serves the web
app on $PORT. The browser talks to one origin only; the web app forwards /v1/*
to the API server-side, so there is no CORS setup and no token in the browser.

The Python AI service is optional. It is not included here; the app starts
without it and every manual path (documents, computations, declarations)
still works. Screens that need the assistant say so.

Where the data lives
--------------------

By default everything is written under apps/api/.data:

    apps/api/.data/pgdata       the database (embedded PostgreSQL, PGlite)
    apps/api/.data/documents    uploaded files

That folder must persist. On a host with an ephemeral filesystem it is wiped on
every deploy — attach a persistent disk/volume there, or point the app at a
real PostgreSQL with DATABASE_URL. Only one process may open the PGlite folder,
so run a single instance (no horizontal scaling) unless you use DATABASE_URL.

Settings (environment variables)
--------------------------------

START.sh writes a .env with fresh secrets on first start and exports it.
.env.example in this folder lists every variable; the ones that matter:

    PORT                  the port the host exposes            (default 3000)
    JWT_ACCESS_SECRET     >= 32 chars, or sessions die on restart
    JWT_REFRESH_SECRET    >= 32 chars, same
    DATABASE_URL          postgres://user:pass@host/db  (optional)
    SEED_DEMO_DATA        true on a fresh database -> demo accounts below
    STORAGE_DIR           where uploads go
    AI_ENABLED            false unless you run the Python service

The demo accounts and their password (Taxflow!2026) are public knowledge — they
are seeded so the app is usable on first start. Treat a fresh deployment as a
demo, or sign in as the administrator and change the passwords you keep.

Putting it on the internet
--------------------------

Simplest: upload this folder (or the .zip) to any host that runs a Node app —
Render, Railway, Fly.io, a VPS, Plesk/cPanel with "Setup Node.js App" — with

    start command   node server.mjs
    Node version    20 or newer
    storage         persistent disk mounted anywhere, STORAGE_DIR/PGLITE_DATA_DIR
                    pointed at it

A git-connected host can build the repository itself instead of taking this zip.
Render does it from the blueprint in `render.yaml`: New -> Blueprint -> the
repository -> Apply.

This is a Node server, not a folder of static pages. Netlify, Vercel, Cloudflare
Pages, GitHub Pages and "upload and publish" website builders cannot run it:
they serve files or short-lived functions, with no long-lived process, no
writable disk and no database. Uploading there gives you a broken site, not a
hosted app.

Full instructions, including Docker and the multi-service PostgreSQL layout:
https://github.com/Gnnx/Taxflow/blob/main/docs/DEPLOY.md

Signing in does not work
------------------------

Open     <your site>/health     and read the JSON. It answers three questions
in one screen:

  * `api.status`      "healthy" means the API and database are up.
  * `database.accounts`  the number of user accounts. If it is 0, the demo data
                      never seeded: the data folder was not writable, or the
                      host wipes it on every restart. Attach a persistent disk
                      (or set DATABASE_URL) and restart; the seed fills an empty
                      database automatically.
  * `version`          what is actually deployed (currently 1.3.2).

The password for every seeded account is  Taxflow!2026  — including
admin@taxflow.example. If the login form says the combination was not accepted,
the account exists with a different password (someone changed it, or the site
ran an older build): reset the data folder to get the demo accounts back, or
sign in as the administrator.

If the form instead says the browser did not keep the session cookie, the site
is being served over plain http://. Browsers throw away `Secure` cookies that
arrive over http, so the session cannot survive the redirect. Two fixes, either
works:

  * serve the site over https:// (every host above does this by default — use
    the https address it gives you, not http); or
  * keep it on http:// and start with COOKIE_SECURE=false in .env, which marks
    the cookies non-Secure. Only do this on a network you trust.

The app decides this per request, from the `x-forwarded-proto` header your
host's proxy sends. COOKIE_SECURE=true / false overrides it when a host hides
that header.

Security in one paragraph
-------------------------

Run it behind HTTPS (every host above gives you that for free). Set your own
JWT_ACCESS_SECRET / JWT_REFRESH_SECRET. Do not expose the private API port
(4100) to the internet: the web app is the only public entry point. Change the
seeded passwords before you let anyone else in.
