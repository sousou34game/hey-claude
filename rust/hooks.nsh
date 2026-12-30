; Hey Claude 2 (Rust) remplace l'ancienne version Electron : elle est désinstallée sans rien demander, AVANT
; l'installation (ses raccourcis portent le même nom). Réglages, historique et code téléphone
; (%APPDATA%\claude-barre) sont gardés.
!macro NSIS_HOOK_PREINSTALL
  IfFileExists "$LOCALAPPDATA\Programs\claude-barre\Uninstall Hey Claude.exe" 0 hc_pas_electron
    nsExec::Exec 'taskkill /IM "Hey Claude.exe" /F'
    Pop $0
    Sleep 800
    ExecWait '"$LOCALAPPDATA\Programs\claude-barre\Uninstall Hey Claude.exe" /S _?=$LOCALAPPDATA\Programs\claude-barre'
    Delete "$LOCALAPPDATA\Programs\claude-barre\Uninstall Hey Claude.exe"
    RMDir /r "$LOCALAPPDATA\Programs\claude-barre"
  hc_pas_electron:
  ; les voix sont sur le relais (Railway) : les anciens sons ne restent pas sur le disque
  RMDir /r "$INSTDIR\plugins\pilote\hooks\voix"
  Delete "$INSTDIR\plugins\pilote\hooks\parole.py"
!macroend

!macro NSIS_HOOK_POSTINSTALL
  ; installation silencieuse (mise à jour automatique) : on relance Hey Claude tout de suite
  IfSilent 0 hc_fin
    Exec '"$INSTDIR\hey-claude.exe"'
  hc_fin:
!macroend
