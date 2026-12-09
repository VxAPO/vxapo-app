/**
 * 一键 release：driver DLL + cli EXE 重编 → 拷入 app resources → electron-builder 打安装包。
 *
 * 用法（vxapo-app 下）：`npm run release`
 *
 * 分步等价物：
 *   1. cd ../vxapo-driver && cargo build --release
 *   2. cd ../vxapo-cli    && cargo build --release
 *   3. 拷 target/<triple>/release/{vxapo_driver.dll, vxapo-cli.exe} → resources/
 *   4. npm run electron:build（其 npm run build 自带 TEMP 重定向）
 *
 * 产物查找按「三重 target 目录优先、退回 target/release」的顺序，
 * 兼容两个仓的 .cargo/config.toml 指定默认 target 与未指定的情况。
 */
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const APP_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ROOT = resolve(APP_DIR, "..");
const TRIPLE = "x86_64-pc-windows-msvc";
const startedAt = Date.now();

function run(cmdline, cwd) {
  console.log(`\n> [${cwd.replace(ROOT, ".")}] ${cmdline}`);
  const r = spawnSync(cmdline, { cwd, stdio: "inherit", shell: true });
  if (r.status !== 0) {
    console.error(`\n✗ 失败：${cmdline}（exit ${r.status}），release 中止`);
    process.exit(r.status ?? 1);
  }
}

function findArtifact(repo, name) {
  for (const p of [
    join(ROOT, repo, "target", TRIPLE, "release", name),
    join(ROOT, repo, "target", "release", name),
  ]) {
    if (existsSync(p)) return p;
  }
  return null;
}

// 1/2) 两个 Rust 组件重编（各自仓内跑，尊重各自的 .cargo/config）。
run("cargo build --release", join(ROOT, "vxapo-driver"));
run("cargo build --release", join(ROOT, "vxapo-cli"));

// 3) 拷贝进 app resources（package.json 的 build.extraResources 引用这两个路径）。
//
// 占用语义：本机 APO 注册（CLSID→DLL）指向的就是这个 resources
// 下的 vxapo_driver.dll（register.rs 分支 A：exe 同级存在 DLL 即优先注册它），
// 音频端点活跃时 **audiodg 会映射它** → EBUSY。持有者是音频引擎，关应用没用。
// 处置：① 内容没变（构建未改动）直接跳过，多数 release 都走这条路径；
//      ② 内容变了且持续 EBUSY → 给出真实出路（切注册/停音频端点）。
import { createHash } from "node:crypto";

function syncSleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}
function copyWithRetry(src, dest) {
  // 内容一致就跳过：驱动/CLI 未重新编译时完全不碰目标文件
  try {
    const a = createHash("sha1").update(readFileSync(src)).digest("hex");
    const b = createHash("sha1").update(readFileSync(dest)).digest("hex");
    if (a === b) return "skip-identical";
  } catch {
    /* dest 不存在等情况走拷贝 */
  }
  for (let attempt = 1; attempt <= 15; attempt++) {
    try {
      copyFileSync(src, dest);
      return;
    } catch (e) {
      if (e.code !== "EBUSY" && e.code !== "EPERM") throw e;
      if (attempt === 15) {
        console.error(
          `\n✗ ${dest} 被持续占用：音频引擎(audiodg)正在加载开发目录的驱动 DLL——` +
            `CLSID 注册指向本文件（register.rs 的 exe 同级优先），活跃音频端点会一直持有它。\n` +
            `  出路任选：\n` +
            `  A. 暂停/切换占用该 APO 的音频输出设备后重试；\n` +
            `  B. 管理员重启音频服务腾出模块：Restart-Service Audiosrv（随后立刻重跑）；\n` +
            `  C. 治本：安装一次 NSIS 包并运行其 register，把 CLSID 绑定切到安装目录，` +
            `开发目录从此不再被音频引擎持有。`,
        );
        process.exit(1);
      }
      syncSleep(500);
    }
  }
}
const resDir = join(APP_DIR, "resources");
mkdirSync(resDir, { recursive: true });
for (const [repo, file] of [
  ["vxapo-driver", "vxapo_driver.dll"],
  ["vxapo-cli", "vxapo-cli.exe"],
]) {
  const src = findArtifact(repo, file);
  if (!src) {
    console.error(
      `✗ 找不到 ${repo} 的构建产物 ${file}（target 下没有 release 输出？）`,
    );
    process.exit(1);
  }
  const r = copyWithRetry(src, join(resDir, file));
  if (r === "skip-identical") {
    console.log(`✓ resources/${file} 内容未变，跳过拷贝`);
  } else {
    console.log(
      `✓ resources/${file} ← ${repo}（构建于 ${statSync(src).mtime.toISOString()}）`,
    );
  }
}

// 4) 打包（vite 阶段的 TEMP 重定向已在 package.json build 里内置）。
//
// 打包前清掉上一次的暂存目录：electron-builder 解压 Electron 后把 `win-unpacked.tmp`
// 改名成 `win-unpacked`，目标目录已存在或残留目录被占用时改名失败（EPERM），
// 报错位置指向改名而不是占用，容易误判成权限问题。
const staging = join(APP_DIR, "dist-electron");
for (const dir of ["win-unpacked.tmp", "win-unpacked"]) {
  const target = join(staging, dir);
  if (!existsSync(target)) continue;
  let removed = false;
  for (let attempt = 1; attempt <= 10 && !removed; attempt++) {
    try {
      rmSync(target, { recursive: true, force: true });
      removed = true;
    } catch (e) {
      if (e.code !== "EBUSY" && e.code !== "EPERM") throw e;
      if (attempt === 10) {
        console.error(
          `\n✗ 无法清理 ${target}（持续被占用）：退出正在运行的 VxAPO 或 electron 进程后重试。`,
        );
        process.exit(1);
      }
      syncSleep(500);
    }
  }
  console.log(`✓ 清理暂存目录 dist-electron/${dir}`);
}

// electron-builder 把解压结果写进 `win-unpacked.tmp`，完成后改名为 `win-unpacked`。
// 刚写出的目录正被实时扫描时，这个改名会拿到 EPERM；等一会儿由本脚本补做同样的
// 改名可以稳定通过，之后重跑打包即可产出安装包。
function renameStagingDir() {
  const tmp = join(staging, "win-unpacked.tmp");
  const final = join(staging, "win-unpacked");
  console.log(
    `  暂存目录状态：tmp=${existsSync(tmp)} final=${existsSync(final)}`,
  );
  if (!existsSync(tmp)) {
    // 没有可改名的暂存结果，下一次打包从干净状态开始。
    return false;
  }
  for (let attempt = 1; attempt <= 60; attempt++) {
    try {
      if (existsSync(final)) rmSync(final, { recursive: true, force: true });
      renameSync(tmp, final);
      console.log("✓ 补做暂存目录改名");
      return true;
    } catch (e) {
      if (e.code !== "EBUSY" && e.code !== "EPERM" && e.code !== "ENOTEMPTY") {
        throw e;
      }
      syncSleep(500);
    }
  }
  console.error("✗ 暂存目录持续无法改名");
  return false;
}

const BUILD_ATTEMPTS = 3;
for (let attempt = 1; attempt <= BUILD_ATTEMPTS; attempt++) {
  const r = spawnSync("npm run electron:build", {
    cwd: APP_DIR,
    stdio: "inherit",
    shell: true,
  });
  if (r.status === 0) break;
  if (attempt === BUILD_ATTEMPTS) {
    console.error(`\n✗ 失败：npm run electron:build（exit ${r.status}），release 中止`);
    process.exit(r.status ?? 1);
  }
  console.error("\n! 打包失败，处理暂存目录后重试");
  renameStagingDir();
}

// 前端重建守卫：cmd 的 `if` 会吞掉整行 && 链，条件为假时 tsc/vite 被静默跳过、
// 会把旧 dist 打进包。dist 必须是本次生成的。
const distMtime = statSync(join(APP_DIR, "dist", "index.html")).mtimeMs;
if (distMtime < startedAt) {
  console.error(
    `\n✗ dist/index.html 未在本次 release 期间重建（${new Date(distMtime).toISOString()}）——` +
      "前端编译被跳过，包里会是旧前端。检查 package.json build 脚本。",
  );
  process.exit(1);
}

const version = JSON.parse(
  readFileSync(join(APP_DIR, "package.json"), "utf8"),
).version;
const installer = join(
  APP_DIR,
  "dist-electron",
  `VxAPO Setup ${version}.exe`,
);
if (!existsSync(installer)) {
  console.error(`\n✗ 打包完成但找不到安装包：${installer}`);
  process.exit(1);
}
console.log(`\n✓ release 完成：${installer}`);
