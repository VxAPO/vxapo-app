// scripts/sync-driver-schema.mjs 的输入校验测试（不依赖已构建的 cli）。
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = path.dirname(fileURLToPath(import.meta.url));
const script = path.join(here, "..", "scripts", "sync-driver-schema.mjs");

function run(args: string[], env: Record<string, string | undefined> = {}) {
  return spawnSync(process.execPath, [script, ...args], {
    encoding: "utf8",
    env: { ...process.env, ...env },
  });
}

describe("sync-driver-schema.mjs 参数校验", () => {
  it("VXAPO_CLI 指向不存在的文件时报可读错误并以 1 退出", () => {
    const r = run([], { VXAPO_CLI: "C:\\definitely-missing\\vxapo-cli.exe" });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("VXAPO_CLI 指向的文件不存在");
  });

  it("--check 且无法取得 schema 时以非 0 退出（不静默通过）", () => {
    const r = run(["--check"], { VXAPO_CLI: "C:\\definitely-missing\\vxapo-cli.exe" });
    expect(r.status).toBe(1);
  });
});
