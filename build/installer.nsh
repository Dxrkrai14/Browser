; Registers the browser with Windows so it can be chosen under Settings > Default apps.
; Everything is per user (HKCU) and is removed again by the uninstaller.
!macro customInstall
  WriteRegStr HKCU "Software\Classes\CustomBrowserHTML" "" "Web page"
  WriteRegStr HKCU "Software\Classes\CustomBrowserHTML" "FriendlyTypeName" "Web page"
  WriteRegStr HKCU "Software\Classes\CustomBrowserHTML\DefaultIcon" "" "$INSTDIR\${APP_EXECUTABLE_FILENAME},0"
  WriteRegStr HKCU "Software\Classes\CustomBrowserHTML\shell\open\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"'
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\CustomBrowser" "" "Browser"
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\CustomBrowser\DefaultIcon" "" "$INSTDIR\${APP_EXECUTABLE_FILENAME},0"
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\CustomBrowser\shell\open\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}"'
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\CustomBrowser\Capabilities" "ApplicationName" "Browser"
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\CustomBrowser\Capabilities" "ApplicationDescription" "A private, configurable web browser"
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\CustomBrowser\Capabilities" "ApplicationIcon" "$INSTDIR\${APP_EXECUTABLE_FILENAME},0"
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\CustomBrowser\Capabilities\StartMenu" "StartMenuInternet" "CustomBrowser"
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\CustomBrowser\Capabilities\URLAssociations" "http" "CustomBrowserHTML"
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\CustomBrowser\Capabilities\URLAssociations" "https" "CustomBrowserHTML"
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\CustomBrowser\Capabilities\FileAssociations" ".htm" "CustomBrowserHTML"
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\CustomBrowser\Capabilities\FileAssociations" ".html" "CustomBrowserHTML"
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\CustomBrowser\Capabilities\FileAssociations" ".pdf" "CustomBrowserHTML"
  WriteRegStr HKCU "Software\RegisteredApplications" "Browser" "Software\Clients\StartMenuInternet\CustomBrowser\Capabilities"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend
!macro customUnInstall
  DeleteRegKey HKCU "Software\Classes\CustomBrowserHTML"
  DeleteRegKey HKCU "Software\Clients\StartMenuInternet\CustomBrowser"
  DeleteRegValue HKCU "Software\RegisteredApplications" "Browser"
  ${ifNot} ${isUpdated}
    ${ifNot} ${Silent}
      MessageBox MB_YESNO|MB_DEFBUTTON2|MB_ICONQUESTION "Also delete your browser bookmarks, history and settings from this computer?" IDNO keep
      RMDir /r "$APPDATA\CustomBrowser"
      keep:
    ${endIf}
  ${endIf}
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend
