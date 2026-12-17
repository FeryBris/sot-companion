; SoT Companion's Windows installer hooks (tauri.conf.json > bundle >
; windows > nsis > installerHooks).
;
; Until 0.1.27 the app was "SoTLauncher": its own install folder, Start menu
; entry and uninstall entry. The new name installs next to it, so before
; installing, the old one is uninstalled silently - otherwise both would be
; there, and both would sync. Its settings and sign-in stay (the uninstaller
; keeps app data unless asked); SoT Companion copies them on its first start.
!macro NSIS_HOOK_PREINSTALL
  ReadRegStr $R0 HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\SoTLauncher" "UninstallString"
  ${If} $R0 != ""
    ReadRegStr $R1 HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\SoTLauncher" "InstallLocation"
    ${If} $R1 == ""
      ; "C:\...\SoTLauncher\uninstall.exe" - the folder is the path without the file.
      StrCpy $R1 $R0 "" 1
      StrCpy $R1 $R1 -15
    ${EndIf}
    ; Wait for the old process to be gone (the updater closes it), then
    ; uninstall in place (_?=) so ExecWait really waits.
    Sleep 1500
    ExecWait '$R0 /S _?=$R1'
    Delete "$R1\uninstall.exe"
    RMDir "$R1"
  ${EndIf}
!macroend
