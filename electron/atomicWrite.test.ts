import { describe, expect, it } from "vitest";
import { writeFileAtomic } from "./atomicWrite.mjs";

/** 用内存文件系统模拟 rename 的占用与权限错误。 */
function makeFs(failures: string[]) {
  const calls: string[] = [];
  let renameCount = 0;
  return {
    calls,
    get renameCount() {
      return renameCount;
    },
    writeFileSync(path: string, data: string) {
      calls.push(`write:${path}:${data}`);
    },
    renameSync(from: string, to: string) {
      renameCount += 1;
      const code = failures[renameCount - 1];
      if (code) {
        throw Object.assign(new Error(code), { code });
      }
      calls.push(`rename:${from}->${to}`);
    },
    unlinkSync(path: string) {
      calls.push(`unlink:${path}`);
    },
  };
}

describe("配置原子落盘", () => {
  it("先写临时文件再重命名覆盖目标", () => {
    const fs = makeFs([]);
    writeFileAtomic(fs as never, "C:\\cfg\\config.toml", "version = 1");
    expect(fs.calls).toEqual([
      "write:C:\\cfg\\config.toml.tmp:version = 1",
      "rename:C:\\cfg\\config.toml.tmp->C:\\cfg\\config.toml",
    ]);
  });

  it("目标被占用时重试，占用消失后成功", () => {
    const fs = makeFs(["EPERM", "EBUSY"]);
    writeFileAtomic(fs as never, "C:\\cfg\\config.toml", "x", { intervalMs: 1 });
    expect(fs.renameCount).toBe(3);
    expect(fs.calls).toContain("rename:C:\\cfg\\config.toml.tmp->C:\\cfg\\config.toml");
  });

  it("非占用类错误立即抛出，并清掉临时文件", () => {
    const fs = makeFs(["ENOENT"]);
    expect(() => writeFileAtomic(fs as never, "C:\\cfg\\config.toml", "x")).toThrow();
    expect(fs.renameCount).toBe(1);
    expect(fs.calls).toContain("unlink:C:\\cfg\\config.toml.tmp");
  });

  it("占用持续到上限时抛最后一次错误", () => {
    const fs = makeFs(["EPERM", "EPERM", "EPERM"]);
    expect(() =>
      writeFileAtomic(fs as never, "C:\\cfg\\config.toml", "x", {
        attempts: 3,
        intervalMs: 1,
      }),
    ).toThrow();
    expect(fs.renameCount).toBe(3);
    expect(fs.calls).toContain("unlink:C:\\cfg\\config.toml.tmp");
  });
});
