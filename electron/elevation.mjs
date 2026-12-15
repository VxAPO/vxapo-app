// 提权通道的脚本拼装与文本解码（纯函数，供主进程与测试共用）。
//
// 链路：Node 写 ps1 → VBS 以 runas 拉起 powershell 跑 ps1 → CLI。
// ps1 用 Start-Process 直连子进程并把两条流重定向到文件：PowerShell 的原生
// 重定向（`2>`）会把子进程 stderr 当错误记录加工，并按控制台代码页转码，
// 非 ASCII 文本因此变成乱码；Start-Process 原样透传字节。

/** PowerShell 单引号字符串：内部单引号写两遍。 */
export function psQuote(value) {
  return "'" + String(value).replace(/'/g, "''") + "'";
}

/** 单个参数的引号处理：含空白或双引号时整体加双引号，内部双引号写两遍。 */
export function psArg(value) {
  const text = String(value);
  if (!/[\s"]/.test(text)) return text;
  return '"' + text.replace(/"/g, '""') + '"';
}

/** 参数列表拼成 Start-Process 的 -ArgumentList 实参。 */
export function psArgList(args) {
  return args.map(psArg).join(" ");
}

/**
 * 生成提权 ps1。
 *
 * errPath 收到子进程 stderr 的原始字节（UTF-8）；donePath 收到退出码十进制文本。
 * pidPath 收到已提权 PowerShell 的进程号，超时后按它终止进程树。
 * 启动失败时把异常文本写进 errPath 并记退出码 1，让上层按同一条读回路径取错误。
 */
export function buildElevationPs1({ cli, args, outPath, errPath, donePath, pidPath }) {
  const argPart = args.length ? ` -ArgumentList ${psQuote(psArgList(args))}` : "";
  const redirect =
    ` -RedirectStandardOutput ${psQuote(outPath)} -RedirectStandardError ${psQuote(errPath)}`;
  const lines = [
    "$ErrorActionPreference = 'Stop'",
    pidPath ? `[System.IO.File]::WriteAllText(${psQuote(pidPath)}, "$PID")` : null,
    "try {",
    `  $p = Start-Process -FilePath ${psQuote(cli)}${argPart} -WindowStyle Hidden -Wait -PassThru${redirect}`,
    "  $code = $p.ExitCode",
    "} catch {",
    `  Set-Content -LiteralPath ${psQuote(errPath)} -Value $_.Exception.Message -Encoding utf8`,
    "  $code = 1",
    "}",
    `[System.IO.File]::WriteAllText(${psQuote(donePath)}, "$code")`,
    "exit $code",
    "",
  ].filter((l) => l !== null);
  return lines.join("\r\n");
}

/** VBScript 双引号字符串：内部双引号写两遍。 */
export function vbsQuote(value) {
  return '"' + String(value).replace(/"/g, '""') + '"';
}

/**
 * 生成以 runas 拉起 ps1 的 VBS 启动器。
 *
 * ShellExecute 不返回退出码，退出码与错误经文件回传；拉起失败时把 ShellExecute
 * 的返回值写进 outer 文件，供上层区分「脚本没跑起来」与「脚本跑了但失败」。
 */
export function buildElevationVbs({ ps1Path, outerPath }) {
  // ps1 路径可能含空格（用户 profile 目录），参数整体加引号后按 VBScript 规则加倍。
  const argText = `-NoProfile -ExecutionPolicy Bypass -File "${ps1Path}"`;
  return [
    "On Error Resume Next",
    'Set s = CreateObject("Shell.Application")',
    `r = s.ShellExecute("powershell.exe", ${vbsQuote(argText)}, "", "runas", 0)`,
    "If r <= 32 Then",
    "  Set fso = CreateObject(\"Scripting.FileSystemObject\")",
    `  fso.CreateTextFile(${vbsQuote(outerPath)}, True).Write CStr(r)`,
    "End If",
    "",
  ].join("\r\n");
}

/**
 * 按 BOM 判定文本编码。
 *
 * PowerShell 5.1 的 `Set-Content -Encoding utf8` 与旧重定向路径会写出 BOM，
 * 原生重定向则可能写出 UTF-16LE；两者都要能读回。
 */
export function decodeText(buf) {
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    return buf.toString("utf16le", 2);
  }
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    return buf.toString("utf8", 3);
  }
  return buf.toString("utf8");
}
