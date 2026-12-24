; Uninstalling also removes Agentcut from Claude Code and Codex. An update runs the old uninstaller too:
; the agents stay connected then.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    nsExec::Exec '"$INSTDIR\resources\node\node.exe" "$INSTDIR\resources\helper\node_modules\agentcut\dist\studio\cli.js" disconnect'
    Pop $0
  ${endIf}
!macroend
