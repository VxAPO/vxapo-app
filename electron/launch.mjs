// 启动 Electron，以标准用户身份运行。
// 打包版 exe 与开发态 electron.exe 都是 asInvoker，直接 spawn 即可。
// 需要管理员的 CLI 子命令由 main.mjs 在失败时单独 runas 拉起。
// 用法：node electron/launch.mjs [--borderless]
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const exe = path.join(
  __dirname,
  "..",
  "node_modules",
  "electron",
  "dist",
  "electron.exe",
);
const appDir = path.join(__dirname, "..");
const main = path.join(__dirname, "main.mjs");
const borderless = process.argv.includes("--borderless");

if (!fs.existsSync(exe)) {
  console.error("找不到 electron.exe（node_modules/electron/dist）");
  process.exit(1);
}

// 开发态的 userData 落在仓库内：默认位置（%APPDATA%）对 Electron 主进程只读，
// 单实例锁建不出来，主进程会直接退出，窗口不出现。
const devUserData = path.join(appDir, ".dev-user-data");
const args = borderless ? ["--no-sandbox", "--borderless", main] : ["--no-sandbox", main];
const child = spawn(exe, args, {
  cwd: appDir,
  windowsHide: true,
  stdio: "inherit",
  env: { ...process.env, VXAPO_USER_DATA: process.env.VXAPO_USER_DATA || devUserData },
});
child.on("error", (e) => {
  console.error(`启动 electron.exe 失败：${e.message}`);
  process.exit(1);
});
child.on("exit", (code) => process.exit(code ?? 0));
