# 安装器不调用 vxapo-cli、不依赖 pwsh，只用 sc/taskkill/regsvr32/icacls。
# 安装提权由 RequestExecutionLevel admin 交给 Windows（见 installer.nsi）。
# 下面 icacls 把 ProgramData 授权给 INTERACTIVE，标准用户才能改设备 config。
!define VXAPO_DATA_ROOT "C:\ProgramData\VxAPO"
!define VXAPO_DLL "$INSTDIR\resources\vxapo_driver.dll"
!define VXAPO_DLL_BAK "$INSTDIR\resources\vxapo_driver.dll.old"

Var vxapoHasOld

# 释放驱动 DLL 映像：结束 audiodg 后按 400ms 间隔重试 12 次，
# 每轮以可写打开验证映像已释放。${tag} 给同名宏多次展开时的标签去重。
!macro VXAPO_RELEASE_DRIVER tag
  nsExec::Exec 'taskkill /F /IM audiodg.exe'
  Pop $R0
  StrCpy $R1 0
  vxapo_rel_loop_${tag}:
    IntOp $R1 $R1 + 1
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
  nsExec::Exec 'sc stop Audiosrv'
  Pop $R0
  nsExec::Exec 'sc start Audiosrv'
  Pop $R0
!macroend

!macro VXAPO_DELETE_BAK
  Delete "${VXAPO_DLL_BAK}"
  IfFileExists "${VXAPO_DLL_BAK}" 0 +2
    Delete /REBOOTOK "${VXAPO_DLL_BAK}"
!macroend

!macro VXAPO_CLEAR_STALE_BAK
  IfFileExists "${VXAPO_DLL_BAK}" 0 +2
    Delete /REBOOTOK "${VXAPO_DLL_BAK}"
!macroend

!ifndef BUILD_UNINSTALLER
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
  nsExec::Exec 'taskkill /F /IM "${APP_EXECUTABLE_FILENAME}"'
  Pop $R0
  nsExec::Exec 'taskkill /F /IM vxapo-cli.exe'
  Pop $R0
  Sleep 600
  !insertmacro VXAPO_RELEASE_DRIVER preinstall
  Call vxapoRenameDriver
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
  SetOutPath "$INSTDIR\resources"
  SetOverwrite on
  File "/oname=vxapo_driver.dll" "${PROJECT_DIR}\resources\vxapo_driver.dll"
  SetOutPath "$INSTDIR"

  !insertmacro VXAPO_RESTART_AUDIO
  !insertmacro VXAPO_DELETE_BAK

  nsExec::Exec 'regsvr32 /s "${VXAPO_DLL}"'
  Pop $R9

  CreateDirectory "${VXAPO_DATA_ROOT}"
  nsExec::Exec 'icacls "${VXAPO_DATA_ROOT}" /grant *S-1-5-4:(OI)(CI)M /Q'
  Pop $R9
  nsExec::Exec 'icacls "${VXAPO_DATA_ROOT}\*\config.toml" /grant *S-1-5-4:M /Q'
  Pop $R9
  IfFileExists "${VXAPO_DATA_ROOT}\lang.txt" vxapo_lang_done
    StrCpy $0 "en"
    IntCmp $LANGUAGE 2052 0 0 +2
    StrCpy $0 "zh"
    FileOpen $1 "${VXAPO_DATA_ROOT}\lang.txt" w
    FileWrite $1 $0
    FileClose $1
  vxapo_lang_done:
!macroend

!macro customUnInstall
  nsExec::Exec 'taskkill /F /IM vxapo-cli.exe'
  Pop $R0
  !insertmacro VXAPO_RELEASE_DRIVER preuninstall
  nsExec::Exec 'regsvr32 /s /u "${VXAPO_DLL}"'
  Pop $R9
  Call un.vxapoRenameDriver
  StrCmp $vxapoHasOld "1" 0 vxapo_un_done
    !insertmacro VXAPO_RESTART_AUDIO
    !insertmacro VXAPO_DELETE_BAK
  vxapo_un_done:
  Delete "${VXAPO_DATA_ROOT}\lang.txt"
!macroend
