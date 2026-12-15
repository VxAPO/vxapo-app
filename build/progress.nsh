# 安装页进度控制：接管 MUI InstFiles 页的原生进度条，按安装总进度单调推进。
# 页面显示后把进度条与状态文本的控件 ID 分别改为 1099 / 1098，使 NSIS 的指令计数和
# Nsis7z 插件按 1004 / 1006 查找的写入落空，随后只由本文件的函数推进进度条。
# 进度值为千分比（0..1000），控件位置按 0..30000 换算。
# 分段：准备 2..6，旧版卸载 6..14，写入归档 14..16，解压 16..62，
# 复制到安装目录 62..74，备份安装包与卸载器 74..84，收尾与驱动注册 84..100。
# 阶段调用由 scripts/patch-nsis-templates.mjs 注入 electron-builder 模板。

!ifndef VXAPO_PROGRESS_NSH
!define VXAPO_PROGRESS_NSH

!define VXAPO_WM_SETTEXT 0x000C
!define VXAPO_PBM_SETPOS 0x0402

!macro vxapoProgress VALUE
  Push ${VALUE}
  Call vxapoSetProgress
!macroend

!macro vxapoStatus CODE
  Push ${CODE}
  Call vxapoSetStatus
!macroend

!macro vxapoExtractWithCallback FILE
  GetFunctionAddress $R9 vxapoExtractProgress
  Nsis7z::ExtractWithCallback "${FILE}" $R9
!macroend

!ifndef BUILD_UNINSTALLER

Var /GLOBAL vxapoBarHwnd
Var /GLOBAL vxapoStatusHwnd
Var /GLOBAL vxapoProgress
Var /GLOBAL vxapoCbCompleted
Var /GLOBAL vxapoCbTotal

!ifndef ONE_CLICK
Function vxapoInstFilesShow
  StrCpy $vxapoBarHwnd 0
  StrCpy $vxapoStatusHwnd 0
  StrCpy $vxapoProgress 0
  IfSilent vxapo_show_done

  FindWindow $0 "#32770" "" $HWNDPARENT
  StrCmp $0 0 vxapo_show_done
  GetDlgItem $vxapoBarHwnd $0 1004
  GetDlgItem $vxapoStatusHwnd $0 1006
  StrCmp $vxapoBarHwnd 0 vxapo_show_done

  # NSIS 安装线程与 Nsis7z 插件都按固定 ID 查找控件；改 ID 后两者取不到句柄。
  System::Call 'user32::SetWindowLongW(p $vxapoBarHwnd, i -12, i 1099)'
  StrCmp $vxapoStatusHwnd 0 vxapo_show_no_status
    System::Call 'user32::SetWindowLongW(p $vxapoStatusHwnd, i -12, i 1098)'
  vxapo_show_no_status:

  # 控件范围保持 MUI 初始化的 0..30000，位置按千分比乘 30 写入。
  SendMessage $vxapoBarHwnd ${VXAPO_PBM_SETPOS} 0 0
  !insertmacro vxapoStatus 1

  vxapo_show_done:
FunctionEnd
!endif

Function vxapoSetProgress
  Exch $0
  Push $1
  StrCmp $vxapoBarHwnd "" vxapo_progress_done
  StrCmp $vxapoBarHwnd "0" vxapo_progress_done

  IntCmp $0 0 vxapo_progress_zero vxapo_progress_negative vxapo_progress_positive
  vxapo_progress_negative:
    Goto vxapo_progress_done
  vxapo_progress_zero:
    StrCpy $0 0
    Goto vxapo_progress_compare
  vxapo_progress_positive:
    IntCmp $0 1000 vxapo_progress_compare vxapo_progress_compare vxapo_progress_cap
  vxapo_progress_cap:
    StrCpy $0 1000

  vxapo_progress_compare:
    IntCmp $0 $vxapoProgress vxapo_progress_done vxapo_progress_done vxapo_progress_advance
  vxapo_progress_advance:
    StrCpy $vxapoProgress $0
    IntOp $1 $0 * 30
    SendMessage $vxapoBarHwnd ${VXAPO_PBM_SETPOS} $1 0

  vxapo_progress_done:
    Pop $1
    Pop $0
FunctionEnd

Function vxapoSetStatus
  Exch $0
  Push $1
  StrCmp $vxapoStatusHwnd "" vxapo_status_done
  StrCmp $vxapoStatusHwnd "0" vxapo_status_done

  IntCmp $LANGUAGE 2052 vxapo_status_zh vxapo_status_en vxapo_status_zh

  vxapo_status_zh:
    StrCmp $0 2 vxapo_status_zh_remove
    StrCmp $0 3 vxapo_status_zh_extract
    StrCmp $0 4 vxapo_status_zh_copy
    StrCmp $0 5 vxapo_status_zh_finish
    StrCpy $1 "正在安装 VxAPO，请稍候…"
    Goto vxapo_status_apply
    vxapo_status_zh_remove:
      StrCpy $1 "正在移除旧版本，请稍候…"
      Goto vxapo_status_apply
    vxapo_status_zh_extract:
      StrCpy $1 "正在解压应用文件，请稍候…"
      Goto vxapo_status_apply
    vxapo_status_zh_copy:
      StrCpy $1 "正在复制应用文件，请稍候…"
      Goto vxapo_status_apply
    vxapo_status_zh_finish:
      StrCpy $1 "正在完成安装，请稍候…"
      Goto vxapo_status_apply

  vxapo_status_en:
    StrCmp $0 2 vxapo_status_en_remove
    StrCmp $0 3 vxapo_status_en_extract
    StrCmp $0 4 vxapo_status_en_copy
    StrCmp $0 5 vxapo_status_en_finish
    StrCpy $1 "Installing VxAPO, please wait..."
    Goto vxapo_status_apply
    vxapo_status_en_remove:
      StrCpy $1 "Removing the previous version, please wait..."
      Goto vxapo_status_apply
    vxapo_status_en_extract:
      StrCpy $1 "Extracting application files, please wait..."
      Goto vxapo_status_apply
    vxapo_status_en_copy:
      StrCpy $1 "Copying application files, please wait..."
      Goto vxapo_status_apply
    vxapo_status_en_finish:
      StrCpy $1 "Finishing installation, please wait..."
      Goto vxapo_status_apply

  vxapo_status_apply:
    SendMessage $vxapoStatusHwnd ${VXAPO_WM_SETTEXT} 0 "STR:$1"

  vxapo_status_done:
    Pop $1
    Pop $0
FunctionEnd

Function vxapoExtractProgress
  Pop $vxapoCbCompleted
  Pop $vxapoCbTotal
  Push $0
  Push $1
  StrCmp $vxapoCbTotal "" vxapo_extract_done
  StrCmp $vxapoCbTotal "0" vxapo_extract_done

  # Nsis7z 回调先压 total 再压 completed；映射到 160..620 千分比。
  System::Int64Op $vxapoCbCompleted * 460
  Pop $0
  System::Int64Op $0 / $vxapoCbTotal
  Pop $0
  IntOp $0 $0 + 160
  IntCmp $0 620 vxapo_extract_apply vxapo_extract_apply vxapo_extract_cap
  vxapo_extract_cap:
    StrCpy $0 620
  vxapo_extract_apply:
    Push $0
    Call vxapoSetProgress

  vxapo_extract_done:
    Pop $1
    Pop $0
FunctionEnd

!endif

!endif
