Unicode true
RequestExecutionLevel user
ManifestDPIAware true
SetCompressor /SOLID lzma
SetCompressorDictSize 32
SetDatablockOptimize on

!include "MUI2.nsh"
!include "LogicLib.nsh"
!include "FileFunc.nsh"
!include "x64.nsh"
!include "Win\COM.nsh"

!define APP_ID "app.mdre.editor.windows"
!define PROGRAM "mdRE"
!define PROG_ID "mdRE.Tauri.Document"
!define INSTALL_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\mdRE-Tauri"
!define DOCUMENT_KEY "Software\Classes\${PROG_ID}"
!define UNINSTALLER "Uninstall mdRE.exe"
!define WEBVIEW_KEY "Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"
!define MUI_ICON "${STAGE}\resources\icons\icon.ico"
!define MUI_UNICON "${STAGE}\resources\icons\icon.ico"

Name "mdRE"
BrandingText "mdRE ${VERSION}"
OutFile "${OUTFILE}"
InstallDir "$LOCALAPPDATA\Programs\${PROGRAM}"
VIProductVersion "${PE_VERSION}"
VIAddVersionKey /LANG=1033 "ProductName" "mdRE"
VIAddVersionKey /LANG=1033 "FileDescription" "mdRE Setup"
VIAddVersionKey /LANG=1033 "FileVersion" "${VERSION}"
VIAddVersionKey /LANG=1033 "ProductVersion" "${VERSION}"
VIAddVersionKey /LANG=1033 "LegalCopyright" "mdRE contributors"

Var linkName
Var updateOnly

!define MUI_ABORTWARNING
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN "$INSTDIR\mdre.exe"
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_WELCOME
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_UNPAGE_FINISH
!insertmacro MUI_LANGUAGE "English"
!insertmacro MUI_LANGUAGE "SimpChinese"

LangString occupied ${LANG_ENGLISH} "Please choose an empty installation folder. No existing files were changed."
LangString occupied ${LANG_SIMPCHINESE} "请选择空的安装目录。没有更改已有文件。"
LangString running ${LANG_ENGLISH} "Close mdRE before continuing."
LangString running ${LANG_SIMPCHINESE} "请先退出 mdRE 再继续。"
LangString wrongVersion ${LANG_ENGLISH} "This version of mdRE requires 64-bit Windows."
LangString wrongVersion ${LANG_SIMPCHINESE} "此版本的 mdRE 需要 64 位 Windows。"
LangString noWebView ${LANG_ENGLISH} "mdRE requires Microsoft Edge WebView2 Runtime. Install the runtime and run setup again."
LangString noWebView ${LANG_SIMPCHINESE} "mdRE 需要 Microsoft Edge WebView2 运行时。请安装后重新运行安装程序。"
LangString removeData ${LANG_ENGLISH} "Do you want to delete mdRE user data?$\r$\n$APPDATA\mdre-tauri$\r$\nThis includes settings, images and unsaved drafts. The original mdRE profile will be kept."
LangString removeData ${LANG_SIMPCHINESE} "要删除 mdRE 用户数据吗？$\r$\n$APPDATA\mdre-tauri$\r$\n这包括设置、图片和未保存的草稿。旧版 mdRE 的资料将保留。"

Function .onInit
  ${IfNot} ${RunningX64}
    MessageBox MB_OK|MB_ICONSTOP "$(wrongVersion)" /SD IDOK
    Abort
  ${EndIf}
  ; The Evergreen client is registered in the 32-bit machine view or for this user.
  ; https://learn.microsoft.com/microsoft-edge/webview2/concepts/distribution
  SetRegView 32
  ReadRegStr $0 HKLM "${WEBVIEW_KEY}" "pv"
  SetRegView 64
  ${If} $0 == ""
  ${OrIf} $0 == "0.0.0.0"
    ReadRegStr $0 HKCU "${WEBVIEW_KEY}" "pv"
  ${EndIf}
  ${If} $0 == ""
  ${OrIf} $0 == "0.0.0.0"
    ReadEnvStr $1 WEBVIEW2_BROWSER_EXECUTABLE_FOLDER
    ${If} $1 == ""
    ${OrIfNot} ${FileExists} "$1\msedgewebview2.exe"
      MessageBox MB_OK|MB_ICONSTOP "$(noWebView)" /SD IDOK
      Abort
    ${EndIf}
  ${EndIf}
  SetShellVarContext current
  ; The verified installer runs from a unique staging directory below mdRE.
  ; Never fall back to a normal installation if its update plan is missing.
  ${GetParameters} $0
  ClearErrors
  ${GetOptions} $0 "/MDREUPDATE" $1
  ${IfNot} ${Errors}
    IfSilent +2
    Abort
    IfFileExists "$EXEDIR\plan.json" +2
    Abort
    StrCpy $updateOnly "1"
    InitPluginsDir
  ${EndIf}
  ReadRegStr $0 HKCU "${INSTALL_KEY}" "InstallLocation"
  ${If} $0 != ""
    StrCpy $INSTDIR "$0"
  ${EndIf}
FunctionEnd

!macro requireClosed
  IfFileExists "$INSTDIR\mdre.exe" 0 ready
  retryOpen:
  System::Call 'kernel32::CreateFileW(w "$INSTDIR\mdre.exe", i 0x40000000, i 0, p 0, i 3, i 0, p 0) p .r0'
  ${If} $0 == -1
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$(running)" /SD IDCANCEL IDRETRY retryOpen
    Abort
  ${EndIf}
  System::Call 'kernel32::CloseHandle(p r0)'
  ready:
!macroend

!macro association EXT
  WriteRegNone HKCU "Software\Classes\${EXT}\OpenWithProgids" "${PROG_ID}"
!macroend

!macro un.association EXT
  DeleteRegValue HKCU "Software\Classes\${EXT}\OpenWithProgids" "${PROG_ID}"
!macroend

!macro extensions OP
  !insertmacro ${OP} ".md"
  !insertmacro ${OP} ".markdown"
  !insertmacro ${OP} ".mmd"
  !insertmacro ${OP} ".mdown"
  !insertmacro ${OP} ".mdtxt"
  !insertmacro ${OP} ".mdtext"
  !insertmacro ${OP} ".mdx"
!macroend

!macro createAppLink FOLDER KEY
  ; Do not replace existing shortcuts, including a user-created link
  ; that already has the fallback name. Existing links survive updates.
  ${IfNot} ${FileExists} "${FOLDER}\$linkName.lnk"
    ClearErrors
    CreateShortCut "${FOLDER}\$linkName.lnk" "$INSTDIR\mdre.exe"
    ${IfNot} ${Errors}
      WriteINIStr "$INSTDIR\mdre-install.ini" "Links" "${KEY}" "1"
    ${EndIf}
  ${EndIf}
!macroend

!macro un.removeAppLink FOLDER KEY
  ReadINIStr $4 "$INSTDIR\mdre-install.ini" "Links" "${KEY}"
  ${If} $4 == "1"
  ${AndIf} ${FileExists} "${FOLDER}\$linkName.lnk"
    ; Read the target without invoking the shortcut or resolving moved files.
    StrCpy $0 0
    !insertmacro ComHlpr_CreateInProcInstance ${CLSID_ShellLink} ${IID_IShellLink} r0 ""
    ${If} $0 P<> 0
      StrCpy $1 0
      ${IUnknown::QueryInterface} $0 '("${IID_IPersistFile}",.r1)'
      ${If} $1 P<> 0
        ${IPersistFile::Load} $1 '("${FOLDER}\$linkName.lnk",0).r2'
        ${If} $2 == 0
          ${IShellLink::GetPath} $0 '(.r3,${NSIS_MAX_STRLEN},0,4).r2'
          ${If} $2 == 0
          ${AndIf} $3 == "$INSTDIR\mdre.exe"
            ${IShellLink::GetArguments} $0 '(.r3,${NSIS_MAX_STRLEN}).r2'
            ${If} $2 == 0
            ${AndIf} $3 == ""
              Delete "${FOLDER}\$linkName.lnk"
            ${EndIf}
          ${EndIf}
        ${EndIf}
        ${IUnknown::Release} $1 ""
      ${EndIf}
      ${IUnknown::Release} $0 ""
    ${EndIf}
  ${EndIf}
!macroend

Section "mdRE"
  ${If} $updateOnly == "1"
    SetOutPath "$PLUGINSDIR\payload"
    Goto extract
  ${EndIf}
  ; Permit an update only in this edition's own registered directory.
  ; An unrelated directory must be empty, including any legacy installation.
  ReadRegStr $1 HKCU "${INSTALL_KEY}" "InstallLocation"
  ${If} $1 != ""
  ${AndIf} $1 == $INSTDIR
    ReadINIStr $2 "$INSTDIR\mdre-install.ini" "mdRE" "Application"
    StrCmp $2 "${APP_ID}" update
  ${EndIf}
  FindFirst $0 $1 "$INSTDIR\*"
  enumerate:
    StrCmp $1 "" empty
    StrCmp $1 "." skip
    StrCmp $1 ".." skip
    FindClose $0
    MessageBox MB_OK|MB_ICONSTOP "$(occupied)" /SD IDOK
    Abort
  skip:
    FindNext $0 $1
    Goto enumerate
  empty:
    FindClose $0
  update:
  !insertmacro requireClosed
  SetOutPath "$INSTDIR"
  extract:
  ClearErrors
  File /r "${STAGE}\*"
  ${If} $updateOnly == "1"
    IfErrors failed
    ExecWait '"$PLUGINSDIR\payload\mdre.exe" --mdre-apply-update "$EXEDIR"' $0
    IfErrors failed
    StrCmp $0 "0" +2
    failed:
    Abort
    ; Portable updates never register an installation or create shortcuts.
    ${GetParent} "$EXEDIR" $INSTDIR
    ReadRegStr $1 HKCU "${INSTALL_KEY}" "InstallLocation"
    ReadINIStr $2 "$INSTDIR\mdre-install.ini" "mdRE" "Application"
    ${If} $1 == $INSTDIR
    ${AndIf} $2 == "${APP_ID}"
      WriteUninstaller "$INSTDIR\${UNINSTALLER}"
      WriteRegStr HKCU "${INSTALL_KEY}" "DisplayVersion" "${VERSION}"
      WriteRegDWORD HKCU "${INSTALL_KEY}" "EstimatedSize" ${SIZE_KIB}
    ${EndIf}
    Goto doneUpdate
  ${EndIf}
  WriteINIStr "$INSTDIR\mdre-install.ini" "mdRE" "Application" "${APP_ID}"
  WriteUninstaller "$INSTDIR\${UNINSTALLER}"

  ReadINIStr $linkName "$INSTDIR\mdre-install.ini" "mdRE" "Link"
  ${If} $linkName != "mdRE"
  ${AndIf} $linkName != "mdRE (Tauri)"
    StrCpy $linkName "mdRE"
    IfFileExists "$DESKTOP\mdRE.lnk" independent
    IfFileExists "$SMPROGRAMS\mdRE.lnk" independent unique
    independent:
      StrCpy $linkName "mdRE (Tauri)"
    unique:
    WriteINIStr "$INSTDIR\mdre-install.ini" "mdRE" "Link" "$linkName"
  ${EndIf}
  !insertmacro createAppLink "$DESKTOP" "Desktop"
  !insertmacro createAppLink "$SMPROGRAMS" "StartMenu"
  WriteRegStr HKCU "${INSTALL_KEY}" "DisplayName" "$linkName"
  WriteRegStr HKCU "${INSTALL_KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${INSTALL_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${INSTALL_KEY}" "DisplayIcon" "$INSTDIR\mdre.exe,0"
  WriteRegStr HKCU "${INSTALL_KEY}" "UninstallString" '"$INSTDIR\${UNINSTALLER}"'
  WriteRegStr HKCU "${INSTALL_KEY}" "QuietUninstallString" '"$INSTDIR\${UNINSTALLER}" /S'
  WriteRegDWORD HKCU "${INSTALL_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${INSTALL_KEY}" "NoRepair" 1
  WriteRegDWORD HKCU "${INSTALL_KEY}" "EstimatedSize" ${SIZE_KIB}

  WriteRegStr HKCU "${DOCUMENT_KEY}" "" "mdRE Markdown Document"
  WriteRegStr HKCU "${DOCUMENT_KEY}\DefaultIcon" "" "$INSTDIR\resources\icons\md.ico,0"
  WriteRegStr HKCU "${DOCUMENT_KEY}\shell\open\command" "" '"$INSTDIR\mdre.exe" "%1"'
  WriteRegStr HKCU "${DOCUMENT_KEY}\Application" "AppUserModelID" "${APP_ID}"
  !insertmacro extensions association
  System::Call 'shell32::SHChangeNotify(i, i, p, p) v (0x08000000, 0, 0, 0)'
  doneUpdate:
SectionEnd

Function un.onInit
  SetRegView 64
  SetShellVarContext current
  ReadINIStr $0 "$INSTDIR\mdre-install.ini" "mdRE" "Application"
  ReadRegStr $1 HKCU "${INSTALL_KEY}" "InstallLocation"
  ${If} $0 != "${APP_ID}"
  ${OrIf} $1 != $INSTDIR
    Abort
  ${EndIf}
FunctionEnd

Function un.offerProfileRemoval
  ; No unattended removal, custom profile, original profile or junction.
  IfSilent done
  StrCpy $0 "$APPDATA\mdre-tauri"
  IfFileExists "$0\mdre-windows.json" 0 done
  System::Call 'kernel32::GetFileAttributesW(w r0) i .r1'
  IntOp $1 $1 & 0x400
  IntCmp $1 0 0 done done
  MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "$(removeData)" /SD IDNO IDNO done
  ; SHFileOperation takes a double-NUL terminated path and FOF_ALLOWUNDO.
  ; Let Explorer show its own confirmation if recycling is not possible.
  System::Call '*(&w${NSIS_MAX_STRLEN} r0, &i2 0) p .r1'
  System::Call '*(p $HWNDPARENT, i 3, p r1, p 0, &i2 0x40, i 0, p 0, p 0) p .r2'
  System::Call 'shell32::SHFileOperationW(p r2) i .r3'
  System::Free $2
  System::Free $1
  done:
FunctionEnd

Section "Uninstall"
  !insertmacro requireClosed
  ReadINIStr $linkName "$INSTDIR\mdre-install.ini" "mdRE" "Link"
  ${If} $linkName == "mdRE"
  ${OrIf} $linkName == "mdRE (Tauri)"
    !insertmacro un.removeAppLink "$SMPROGRAMS" "StartMenu"
    !insertmacro un.removeAppLink "$DESKTOP" "Desktop"
  ${EndIf}
  !insertmacro extensions un.association
  DeleteRegKey HKCU "${DOCUMENT_KEY}"
  DeleteRegKey HKCU "${INSTALL_KEY}"
  System::Call 'shell32::SHChangeNotify(i, i, p, p) v (0x08000000, 0, 0, 0)'
  ; Only files present at build time are eligible for uninstallation.
  ; RMDir without /r preserves user-created files and portable profiles.
  !include "${DELETE_LIST}"
  Delete "$INSTDIR\mdre-install.ini"
  Delete "$INSTDIR\${UNINSTALLER}"
  RMDir "$INSTDIR"
  Call un.offerProfileRemoval
SectionEnd
