#!/usr/bin/env node
// 校验 app 侧生成的契约类型与 vxapo-cli/protocol 一致。
// 做法：在临时目录重新生成 protocol 的 TS 绑定，与 vxapo-app/src/lib/generated 逐文件比对。
// 用法：node scripts/check-protocol-bindings.mjs
// 环境变量：CARGO（默认 cargo）、VXAPO_CLI_DIR（默认 ../vxapo-cli）。
// 任一生成文件缺失或内容不同即退出码 1。
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const appRoot = resolve(here, "..");
const cliDir = resolve(process.env.VXAPO_CLI_DIR ?? join(appRoot, "..", "vxapo-cli"));
const cargo = process.env.CARGO ?? "cargo";
const generated = join(appRoot, "src", "lib", "generated");
const temp = mkdtempSync(join(tmpdir(), "vxapo-protocol-"));
let failed = false;
try {
  execFileSync(cargo, ["test", "-p", "vxapo-protocol", "export_bindings"], {
    cwd: cliDir,
    env: { ...process.env, TS_RS_EXPORT_DIR: temp },
    stdio: "pipe",
  });
  const want = readdirSync(temp).filter((f) => f.endsWith(".ts"));
  const have = readdirSync(generated).filter((f) => f.endsWith(".ts") && f !== "index.ts");
  for (const f of want) {
    const a = readFileSync(join(temp, f), "utf8");
    const target = join(generated, f);
    if (!existsSync(target)) {
      console.error("✗ 缺少生成文件：" + f);
      failed = true;
      continue;
    }
    const b = readFileSync(target, "utf8");
    if (a !== b) {
      console.error("✗ 生成文件不一致：" + f + "（在 vxapo-cli 重新生成后同步到 src/lib/generated）");
      failed = true;
    }
  }
  for (const f of have) {
    if (!want.includes(f)) {
      console.error("✗ app 侧多余生成文件：" + f);
      failed = true;
    }
  }
} catch (e) {
  console.error("✗ 重新生成绑定失败：" + (e.stderr?.toString() || e.message || e));
  failed = true;
} finally {
  rmSync(temp, { recursive: true, force: true });
}
if (failed) {
  console.error("协议生成物与 vxapo-cli/protocol 不一致。");
  process.exit(1);
}
console.log("✓ 协议生成物与 vxapo-cli/protocol 一致（" + readdirSync(generated).filter((f) => f.endsWith(".ts") && f !== "index.ts").length + " 个文件）");
