' Runs start.bat with no console window. Stop the server from the app's header.
' To autorun at sign-in, put a shortcut to this file in the folder that opens with Win+R "shell:startup".
Set shell = CreateObject("WScript.Shell")
shell.Run """" & Replace(WScript.ScriptFullName, WScript.ScriptName, "start.bat") & """", 0, False
