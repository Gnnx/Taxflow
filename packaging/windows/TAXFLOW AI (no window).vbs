' TAXFLOW AI — start without a console window.
' Double-click it (or the Desktop shortcut) and the app opens in your browser.
' To stop the server, run "STOP TAXFLOW AI.cmd".
Option Explicit

Dim fso, shell, root, nodeExe, launcher, answer

Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")

root = fso.GetParentFolderName(WScript.ScriptFullName)
nodeExe = root & "\runtime\node.exe"
launcher = root & "\launch.mjs"

If Not fso.FileExists(nodeExe) Then
  MsgBox "The runtime folder is missing." & vbCrLf & vbCrLf & _
         "Extract the ZIP again, keeping every folder.", 16, "TAXFLOW AI"
  WScript.Quit 1
End If

If Not fso.FileExists(launcher) Then
  MsgBox "launch.mjs is missing." & vbCrLf & vbCrLf & _
         "Extract the ZIP again.", 16, "TAXFLOW AI"
  WScript.Quit 1
End If

shell.CurrentDirectory = root

' 0 = hidden window, False = do not wait; the browser opens by itself once ready.
shell.Run """" & nodeExe & """ """ & launcher & """", 0, False

answer = MsgBox("TAXFLOW AI is starting." & vbCrLf & vbCrLf & _
                "Your browser opens by itself in about 20 seconds." & vbCrLf & _
                "Sign in with besnik.gashi@example.com / Taxflow!2026" & vbCrLf & vbCrLf & _
                "Start it again next time from the same shortcut.", 64, "TAXFLOW AI")
