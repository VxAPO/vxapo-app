#!/usr/bin/env node
// 构建前给 electron-builder 的 NSIS 模板注入单调进度阶段调用。
// 模板来自 node_modules/app-builder-lib；脚本校验版本并核对锚点，模板变化时中止构建。
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const APP_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TEMPLATES_DIR = path.join(APP_DIR, "node_modules", "app-builder-lib", "templates", "nsis");
const TARGET_VERSION = "26.15.3";
const checkOnly = process.argv.includes("--check");

function fail(message) {
  console.error(message);
  process.exit(1);
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (error) {
    fail(`无法读取 ${file}: ${error.message}`);
  }
}

const packageFile = path.join(APP_DIR, "node_modules", "app-builder-lib", "package.json");
if (!fs.existsSync(packageFile)) {
  fail("缺少 node_modules/app-builder-lib，先执行 npm install。");
}
const appBuilderVersion = readJson(packageFile).version;
if (appBuilderVersion !== TARGET_VERSION) {
  fail(
    `app-builder-lib 版本为 ${appBuilderVersion}，NSIS 模板补丁按 ${TARGET_VERSION} 编写。` +
      "\n先对照新模板更新 scripts/patch-nsis-templates.mjs，再执行构建。",
  );
}

const edits = [
  {
    file: "include/extractAppPackage.nsh",
    changes: [
      {
        anchor: `  !insertmacro identify_package
  !insertmacro compute_files_for_current_arch
`,
        replacement: `  !insertmacro identify_package
  !insertmacro vxapoProgress 140
  !insertmacro vxapoStatus 3
  !insertmacro compute_files_for_current_arch
  !insertmacro vxapoProgress 160
`,
      },
      {
        anchor: `  SetOutPath "$PLUGINSDIR\\7z-out"
  Nsis7z::Extract "\${FILE}"
  Pop $R0
  SetOutPath $R0

  # Retry counter
`,
        replacement: `  SetOutPath "$PLUGINSDIR\\7z-out"
  !insertmacro vxapoExtractWithCallback "\${FILE}"
  Pop $R0
  SetOutPath $R0
  !insertmacro vxapoStatus 4
  !insertmacro vxapoProgress 620

  # Retry counter
`,
      },
      {
        anchor: `    Nsis7z::Extract "\${FILE}"
    Goto DoneExtract7za
`,
        replacement: `    !insertmacro vxapoExtractWithCallback "\${FILE}"
    Goto DoneExtract7za
`,
      },
      {
        anchor: `  DoneExtract7za:
!macroend
`,
        replacement: `  DoneExtract7za:
    !insertmacro vxapoProgress 740
!macroend
`,
      },
    ],
  },
  {
    file: "installSection.nsh",
    changes: [
      {
        anchor: `!insertmacro uninstallOldVersion SHELL_CONTEXT
!insertmacro handleUninstallResult SHELL_CONTEXT
`,
        replacement: `!insertmacro vxapoProgress 60
!insertmacro uninstallOldVersion SHELL_CONTEXT
!insertmacro handleUninstallResult SHELL_CONTEXT
`,
      },
      {
        anchor: `\${if} $installMode == "all"
  !insertmacro uninstallOldVersion HKEY_CURRENT_USER
  !insertmacro handleUninstallResult HKEY_CURRENT_USER
\${endIf}

SetOutPath $INSTDIR
`,
        replacement: `\${if} $installMode == "all"
  !insertmacro uninstallOldVersion HKEY_CURRENT_USER
  !insertmacro handleUninstallResult HKEY_CURRENT_USER
\${endIf}
!insertmacro vxapoProgress 140

SetOutPath $INSTDIR
`,
      },
      {
        anchor: `!insertmacro installApplicationFiles
!insertmacro registryAddInstallInfo
`,
        replacement: `!insertmacro installApplicationFiles
!insertmacro vxapoProgress 840
!insertmacro vxapoStatus 5
!insertmacro registryAddInstallInfo
`,
      },
    ],
  },
];

let applied = 0;
let already = 0;
let missing = 0;

function writeFileAtomic(file, data) {
  const temp = `${file}.vxapo-tmp`;
  fs.writeFileSync(temp, data, "utf8");
  fs.renameSync(temp, file);
}

for (const edit of edits) {
  const file = path.join(TEMPLATES_DIR, edit.file);
  if (!fs.existsSync(file)) {
    fail(`缺少模板文件 ${file}`);
  }
  const original = fs.readFileSync(file, "utf8");
  let text = original;
  for (const change of edit.changes) {
    if (text.includes(change.replacement)) {
      already += 1;
      continue;
    }
    if (checkOnly) {
      missing += 1;
      continue;
    }
    const count = text.split(change.anchor).length - 1;
    if (count !== 1) {
      fail(`${edit.file} 锚点匹配 ${count} 次（预期 1 次）：\n${change.anchor}`);
    }
    text = text.replace(change.anchor, change.replacement);
    applied += 1;
  }
  if (!checkOnly && text !== original) {
    writeFileAtomic(file, text);
  }
}

if (checkOnly && missing > 0) {
  fail(`NSIS 模板缺少 ${missing} 处补丁，执行 npm run patch:nsis。`);
}
if (checkOnly) {
  console.log(`NSIS 模板补丁完整：${already} 处。`);
} else {
  console.log(`NSIS 模板补丁：应用 ${applied} 处，已存在 ${already} 处。`);
}
