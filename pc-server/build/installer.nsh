!macro customInstall
  nsExec::ExecToLog 'netsh advfirewall firewall delete rule name="FreeDeck PC Server Port 8080"'
  nsExec::ExecToLog 'netsh advfirewall firewall add rule name="FreeDeck PC Server Port 8080" dir=in action=allow protocol=TCP localport=8080'
!macroend

!macro customUnInstall
  nsExec::ExecToLog 'netsh advfirewall firewall delete rule name="FreeDeck PC Server Port 8080"'
!macroend
