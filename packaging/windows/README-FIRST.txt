TAXFLOW AI — portable Windows app
=================================

Nothing to install. Node.js, npm and the AI service are not needed: the Node
runtime, the built app and its dependencies are already inside this folder.


START IT
--------
Double-click:   TAXFLOW AI.cmd

A black window opens, the app starts, and your browser opens by itself at
http://localhost:3000. Keep that window open while you use the app; closing it
(or pressing Ctrl-C) stops TAXFLOW AI.

Log in with:

    besnik.gashi@example.com        Taxflow!2026     owner (full access)
    lirije.berisha@example.com      Taxflow!2026     senior accountant
    arta.krasniqi@example.com       Taxflow!2026     citizen
    officer@prishtina.gov.example   Taxflow!2026     municipality officer
    auditor@atk.gov.example         Taxflow!2026     tax administration
    admin@taxflow.example           Taxflow!2026     platform admin

The first start creates the demo database and takes about 20 seconds. Later
starts take 5–10 seconds.


NICE-TO-HAVE, ONE TIME
----------------------
- ADD DESKTOP SHORTCUT.cmd   puts a "TAXFLOW AI" icon on your Desktop and in the
                             Start menu, so you start it like any other app.
- TAXFLOW AI (no window).vbs starts the app without the black window (Windows
                             shows a small confirmation box instead). Stop it
                             afterwards with STOP TAXFLOW AI.cmd.


IF WINDOWS ASKS
---------------
- "Windows protected your PC" / SmartScreen: this app is unsigned. Click
  "More info" -> "Run anyway". It only runs locally on your own machine.
- "Do you want to allow this app to communicate with the network": not needed.
  The app listens on 127.0.0.1 only, so you can click Cancel or deny it.
- Antivirus may briefly mention the .vbs file. The .cmd above is the plain path.


WHERE THINGS LIVE
-----------------
data\pgdata             your database (delete this folder for a fresh demo)
data\documents          uploaded documents
data\taxflow.log        the full log — look here when something goes wrong
data\secrets.json       generated login keys for this install
data\url.txt            the address the app is using

To reset to the demo data: close TAXFLOW AI, delete the "data" folder, start
again.


IF IT DOES NOT START
--------------------
1. Open data\taxflow.log and read the last lines.
2. "Port 3000 is busy" cannot happen — the app moves to the next free port and
   prints the address it chose.
3. If you moved this folder into "C:\Program Files", move it somewhere you can
   write to (Desktop, Documents, C:\TAXFLOW) — the app must be able to write its
   data folder next to itself.
4. Extract the ZIP with "Extract All". Running TAXFLOW AI.cmd straight from
   inside the ZIP window does not work — Windows only exposes a few files there.


Created from https://github.com/Gnnx/Taxflow (see VERSION.txt).
