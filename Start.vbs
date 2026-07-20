Set WshShell = CreateObject("WScript.Shell")
' Pornește serverul Node.js complet invizibil în fundal
WshShell.Run "node server.js", 0, False

' Așteaptă o secundă ca serverul să pornească, apoi deschide browserul
Wscript.Sleep 1000
WshShell.Run "cmd /c start http://localhost:3011", 0, False