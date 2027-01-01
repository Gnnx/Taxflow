TAXFLOW AI 1.3.1 - Windows app
==============================

Nothing else needs to be installed: Node.js, npm and the AI service are inside
this folder. There are two ways to run it - pick one.


WAY 1 - INSTALL IT (recommended)
--------------------------------
1. Right-click the downloaded ZIP and choose "Extract All".
   (Double-clicking things inside the ZIP window does not work.)
2. Open the extracted folder and double-click:   INSTALL.cmd
3. It copies the app to your user folder, puts a "TAXFLOW AI" icon on the
   Desktop and in the Start menu, and adds it to Settings > Apps so it can be
   uninstalled normally. It takes a minute; no administrator password is needed.

From then on: press the Windows key, type  TAXFLOW AI , press Enter.
Or double-click the Desktop icon.

To remove it: Settings > Apps > Installed apps > TAXFLOW AI > Uninstall
(or run UNINSTALL.cmd in the installed folder). It asks before deleting your data.


WAY 2 - NO INSTALL, RUN IT FROM THIS FOLDER
-------------------------------------------
Double-click:   TAXFLOW AI.cmd

A black window opens (that is the app's log - keep it open), the app starts and
your browser opens by itself at http://localhost:3000. Closing the window, or
pressing Ctrl-C, stops TAXFLOW AI.

Optional, once: ADD DESKTOP SHORTCUT.cmd puts an icon on the Desktop and in the
Start menu that starts this folder directly.


LOG IN
------
    besnik.gashi@example.com        Taxflow!2026     owner (full access)
    lirije.berisha@example.com      Taxflow!2026     senior accountant
    arta.krasniqi@example.com       Taxflow!2026     citizen
    officer@prishtina.gov.example   Taxflow!2026     municipality officer
    auditor@atk.gov.example         Taxflow!2026     tax administration
    admin@taxflow.example           Taxflow!2026     platform admin

The first start creates the demo database and takes about 20 seconds. Later
starts take 5-10 seconds.


TRYING A NEW CORPORATE (the password change)
---------------------------------------------
1. Sign in as admin@taxflow.example, open "Platform" and press "+ New corporate".
2. Fill in the owner's email and copy the temporary password it shows once.
3. Open a private window, sign in as that owner with the temporary password.
4. The screen asks only for the NEW password - the temporary one is not needed
   again - and the workspace opens after you save it.


IF WINDOWS ASKS
---------------
- "Windows protected your PC" / SmartScreen: this app is unsigned. Click
  "More info" -> "Run anyway". It only runs locally on your own machine.
- "Do you want to allow this app to communicate with the network": not needed.
  The app listens on 127.0.0.1 only, so you can click Cancel or deny it.
- Antivirus may briefly mention the .vbs file. The .cmd files are the plain path.


WHERE THINGS LIVE
-----------------
Installed:  %LOCALAPPDATA%\Programs\TAXFLOW AI
Portable:   this folder
In both:    data\pgdata       your database (delete to get the demo data back)
            data\documents    uploaded documents
            data\taxflow.log  the full log - look here when something goes wrong
            data\secrets.json generated login keys for this install
            data\url.txt      the address the app is using


IF IT DOES NOT START
--------------------
1. Open data\taxflow.log and read the last lines.
2. "Port 3000 is busy" cannot happen: the app moves to the next free port and
   writes the address it chose into data\url.txt.
3. Do not run it from inside the ZIP window, and do not put it in
   "C:\Program Files" - the app must be able to write its data folder.
4. The installer only needs the files in this folder; if the copy step fails,
   run TAXFLOW AI.cmd here instead - the app works either way.


Created from https://github.com/Gnnx/Taxflow (see VERSION.txt).
