; Windows stores this ProgId when users choose mdRE in "Open with".
!define MDRE_PROGID "mdRE.Document"

!macro mdreAssociateExtension EXT
  WriteRegNone SHELL_CONTEXT "Software\Classes\${EXT}\OpenWithProgids" "${MDRE_PROGID}"
!macroend

!macro mdreUnassociateExtension EXT
  DeleteRegValue SHELL_CONTEXT "Software\Classes\${EXT}\OpenWithProgids" "${MDRE_PROGID}"
!macroend

!macro customInstall
  !insertmacro mdreAssociateExtension ".md"
  !insertmacro mdreAssociateExtension ".markdown"
  !insertmacro mdreAssociateExtension ".mmd"
  !insertmacro mdreAssociateExtension ".mdown"
  !insertmacro mdreAssociateExtension ".mdtxt"
  !insertmacro mdreAssociateExtension ".mdtext"
  !insertmacro mdreAssociateExtension ".mdx"

  WriteRegStr SHELL_CONTEXT "Software\Classes\${MDRE_PROGID}" \
    "" "mdRE Markdown Document"
  WriteRegStr SHELL_CONTEXT "Software\Classes\${MDRE_PROGID}\DefaultIcon" \
    "" "$INSTDIR\resources\icons\md.ico,0"
  WriteRegStr SHELL_CONTEXT "Software\Classes\${MDRE_PROGID}\shell\open\command" \
    "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"'

  ; Explorer serves file types from a cache that a fresh install otherwise
  ; keeps until the next sign-in.
  System::Call 'shell32::SHChangeNotify(i, i, i, i) v (0x08000000, 0, 0, 0)'
!macroend

!macro customUnInstall
  ; The uninstaller also runs before reinstalling or upgrading mdRE.
  ${ifNot} ${isUpdated}
    !insertmacro mdreUnassociateExtension ".md"
    !insertmacro mdreUnassociateExtension ".markdown"
    !insertmacro mdreUnassociateExtension ".mmd"
    !insertmacro mdreUnassociateExtension ".mdown"
    !insertmacro mdreUnassociateExtension ".mdtxt"
    !insertmacro mdreUnassociateExtension ".mdtext"
    !insertmacro mdreUnassociateExtension ".mdx"
    DeleteRegKey SHELL_CONTEXT "Software\Classes\${MDRE_PROGID}"

    MessageBox MB_YESNO "Do you want to delete mdRE user data?" /SD IDNO IDNO SkipRemoval
      ${if} $installMode == "all"
        SetShellVarContext current
      ${endIf}
      RMDir /r "$APPDATA\mdre"
      ${if} $installMode == "all"
        SetShellVarContext all
      ${endIf}
    SkipRemoval:
  ${endIf}
!macroend
