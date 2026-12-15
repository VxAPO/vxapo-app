# 安装器不调用 vxapo-cli、不依赖 pwsh，只用 sc/taskkill/regsvr32/icacls。
# 安装提权由 RequestExecutionLevel admin 交给 Windows（见 installer.nsi）。
# 下面 icacls 把 ProgramData 授权给 INTERACTIVE，标准用户才能改设备 config。
# 安装页进度条由 progress.nsh 接管，各阶段用 0..1000 的千分比写总进度。
!include "progress.nsh"
!include "x64.nsh"

# 紧邻 MUI_PAGE_INSTFILES 的 hook：给安装页挂 SHOW 回调，接管进度条控件。
!macro customPageAfterChangeDir
  !define MUI_PAGE_CUSTOMFUNCTION_SHOW vxapoInstFilesShow
!macroend

!define VXAPO_DATA_ROOT "C:\ProgramData\VxAPO"
!define VXAPO_DLL "$INSTDIR\resources\vxapo_driver.dll"
!define VXAPO_DLL_BAK "$INSTDIR\resources\vxapo_driver.dll.old"

Var vxapoHasOld

# 释放驱动 DLL 映像：结束 audiodg 后按 400ms 间隔重试 12 次，
# 每轮以可写打开验证映像已释放。${tag} 给同名宏多次展开时的标签去重。
!macro VXAPO_RELEASE_DRIVER tag
  !ifndef BUILD_UNINSTALLER
    !insertmacro vxapoProgress 42
  !endif
  nsExec::Exec 'taskkill /F /IM audiodg.exe'
  Pop $R0
  StrCpy $R1 0
  vxapo_rel_loop_${tag}:
    IntOp $R1 $R1 + 1
    !ifndef BUILD_UNINSTALLER
      IntOp $R0 $R1 + 42
      !insertmacro vxapoProgress $R0
    !endif
    Sleep 400
    IfFileExists "${VXAPO_DLL}" 0 vxapo_rel_done_${tag}
    ClearErrors
    FileOpen $R2 "${VXAPO_DLL}" "a"
    IfErrors 0 vxapo_rel_close_${tag}
    IntCmp $R1 12 vxapo_rel_done_${tag} vxapo_rel_loop_${tag} vxapo_rel_loop_${tag}
  vxapo_rel_close_${tag}:
    FileClose $R2
  vxapo_rel_done_${tag}:
!macroend

!macro VXAPO_RESTART_AUDIO
  nsExec::ExecToStack 'sc stop Audiosrv'
  Pop $R0 ; 返回码
  Pop $R1 ; 输出
  StrCmp $R0 "0" vxapo_audio_stop_ok
    DetailPrint "sc stop Audiosrv 退出码 $R0：$R1"
  vxapo_audio_stop_ok:
  !ifndef BUILD_UNINSTALLER
    !insertmacro vxapoProgress 870
  !endif
  nsExec::ExecToStack 'sc start Audiosrv'
  Pop $R0 ; 返回码
  Pop $R1 ; 输出
  StrCmp $R0 "0" vxapo_audio_start_ok
    DetailPrint "sc start Audiosrv 退出码 $R0：$R1"
  vxapo_audio_start_ok:
  !ifndef BUILD_UNINSTALLER
    !insertmacro vxapoProgress 900
  !endif
!macroend

!macro VXAPO_DELETE_BAK
  Delete "${VXAPO_DLL_BAK}"
  IfFileExists "${VXAPO_DLL_BAK}" 0 +2
    Delete /REBOOTOK "${VXAPO_DLL_BAK}"
  IfFileExists "${VXAPO_DLL_BAK}" 0 vxapo_bak_gone
    DetailPrint "旧驱动 DLL 占用中，已登记重启后删除：${VXAPO_DLL_BAK}"
  vxapo_bak_gone:
!macroend

!macro VXAPO_CLEAR_STALE_BAK
  IfFileExists "${VXAPO_DLL_BAK}" 0 +2
    Delete /REBOOTOK "${VXAPO_DLL_BAK}"
!macroend

# 注册/反注册 64 位驱动 DLL：32 位 NSIS 直接调 regsvr32 会解析到 SysWOW64 下的
# 32 位版本，加载 64 位 DLL 失败；关闭 WOW64 文件系统重定向后解析到 System32 的
# 64 位 regsvr32。退出码经 ExecToStack 取回，非 0 写入安装日志供排障。
!macro VXAPO_REGSVR tag mode
  ${DisableX64FSRedirection}
  ${If} "${mode}" == "u"
    nsExec::ExecToStack 'regsvr32 /s /u "${VXAPO_DLL}"'
  ${Else}
    nsExec::ExecToStack 'regsvr32 /s "${VXAPO_DLL}"'
  ${EndIf}
  Pop $R9 ; 返回码
  Pop $R8 ; 输出
  ${EnableX64FSRedirection}
  StrCmp $R9 "0" vxapo_regsvr_ok_${tag}
    DetailPrint "regsvr32 (${mode}) ${VXAPO_DLL} 退出码 $R9：$R8"
  vxapo_regsvr_ok_${tag}:
!macroend

!ifndef BUILD_UNINSTALLER
Var /GLOBAL vxapoUpgrade

Function vxapoRenameDriver
  StrCpy $vxapoHasOld "0"
  IfFileExists "${VXAPO_DLL}" 0 vxapo_ren_done
  !insertmacro VXAPO_CLEAR_STALE_BAK
  ClearErrors
  Rename "${VXAPO_DLL}" "${VXAPO_DLL_BAK}"
  IfErrors vxapo_ren_done
  StrCpy $vxapoHasOld "1"
  vxapo_ren_done:
FunctionEnd

!macro customCheckAppRunning
  !ifndef BUILD_UNINSTALLER
    !insertmacro vxapoProgress 20
    !insertmacro vxapoStatus 1
    ReadRegStr $vxapoUpgrade SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" "UninstallString"
    StrCmp $vxapoUpgrade "" 0 vxapo_upgrade_found
    ReadRegStr $vxapoUpgrade HKEY_CURRENT_USER "${UNINSTALL_REGISTRY_KEY}" "UninstallString"
    vxapo_upgrade_found:
  !endif
  nsExec::Exec 'taskkill /F /IM "${APP_EXECUTABLE_FILENAME}"'
  Pop $R0
  !ifndef BUILD_UNINSTALLER
    !insertmacro vxapoProgress 28
  !endif
  nsExec::Exec 'taskkill /F /IM vxapo-cli.exe'
  Pop $R0
  !ifndef BUILD_UNINSTALLER
    !insertmacro vxapoProgress 34
  !endif
  Sleep 600
  !ifndef BUILD_UNINSTALLER
    !insertmacro vxapoProgress 40
  !endif
  !insertmacro VXAPO_RELEASE_DRIVER preinstall
  Call vxapoRenameDriver
  !ifndef BUILD_UNINSTALLER
    !insertmacro vxapoProgress 60
    StrCmp $vxapoUpgrade "" vxapo_upgrade_done
      !insertmacro vxapoStatus 2
    vxapo_upgrade_done:
  !endif
!macroend
!else
Function un.vxapoRenameDriver
  StrCpy $vxapoHasOld "0"
  IfFileExists "${VXAPO_DLL}" 0 vxapo_unren_done
  !insertmacro VXAPO_CLEAR_STALE_BAK
  ClearErrors
  Rename "${VXAPO_DLL}" "${VXAPO_DLL_BAK}"
  IfErrors vxapo_unren_done
  StrCpy $vxapoHasOld "1"
  vxapo_unren_done:
FunctionEnd
!endif

!macro customInstall
  !insertmacro vxapoStatus 5
  !insertmacro vxapoProgress 840
  IfFileExists "${PROJECT_DIR}\resources\vxapo_driver.dll" vxapo_dll_present
    DetailPrint "缺少驱动 DLL：${PROJECT_DIR}\resources\vxapo_driver.dll（先执行 npm run release 准备资源）"
    Abort "缺少 vxapo_driver.dll"
  vxapo_dll_present:
  SetOutPath "$INSTDIR\resources"
  SetOverwrite on
  File "/oname=vxapo_driver.dll" "${PROJECT_DIR}\resources\vxapo_driver.dll"
  !insertmacro vxapoProgress 860
  SetOutPath "$INSTDIR"

  !insertmacro VXAPO_RESTART_AUDIO
  !insertmacro VXAPO_DELETE_BAK
  !insertmacro vxapoProgress 910

  !insertmacro VXAPO_REGSVR install register
  !insertmacro vxapoProgress 930

  CreateDirectory "${VXAPO_DATA_ROOT}"
  nsExec::Exec 'icacls "${VXAPO_DATA_ROOT}" /grant *S-1-5-4:(OI)(CI)M /Q'
  Pop $R9
  !insertmacro vxapoProgress 950
  nsExec::Exec 'icacls "${VXAPO_DATA_ROOT}\*\config.toml" /grant *S-1-5-4:M /Q'
  Pop $R9
  !insertmacro vxapoProgress 965
  IfFileExists "${VXAPO_DATA_ROOT}\lang.txt" vxapo_lang_done
    StrCpy $0 "en"
    IntCmp $LANGUAGE 2052 0 0 +2
    StrCpy $0 "zh"
    FileOpen $1 "${VXAPO_DATA_ROOT}\lang.txt" w
    FileWrite $1 $0
    FileClose $1
  vxapo_lang_done:
  !insertmacro vxapoProgress 980
  !insertmacro vxapoProgress 1000
  # 平滑进度条动画约 0.6s 走到满格，留足时间再切完成页。
  IfSilent vxapo_install_done
    Sleep 700
  vxapo_install_done:
!macroend

!macro customUnInstall
  nsExec::Exec 'taskkill /F /IM vxapo-cli.exe'
  Pop $R0
  !insertmacro VXAPO_RELEASE_DRIVER preuninstall
  !insertmacro VXAPO_REGSVR uninstall u
  Call un.vxapoRenameDriver
  StrCmp $vxapoHasOld "1" 0 vxapo_un_done
    !insertmacro VXAPO_RESTART_AUDIO
    !insertmacro VXAPO_DELETE_BAK
  vxapo_un_done:
  Delete "${VXAPO_DATA_ROOT}\lang.txt"
!macroend
