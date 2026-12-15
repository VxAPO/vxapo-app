// CLI 子进程超时与生命周期测试（electron/cliRunner.mjs）。
import { EventEmitter } from "node:events";
import type { ChildProcess } from "node:child_process";
import { PassThrough } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import {
  killTree,
  processAlive,
  runCliProcess,
  runCliStreamProcess,
  stopElevation,
} from "./cliRunner.mjs";

/** 最小 ChildProcess 替身：stdout 用 PassThrough 喂真实 readline，stderr 收数据。 */
type FakeChild = EventEmitter & {
  pid: number;
  stdout: PassThrough;
  stderr: EventEmitter;
};

function fakeChild(): FakeChild {
  const ch = new EventEmitter() as FakeChild;
  ch.pid = 4242;
  ch.stdout = new PassThrough();
  ch.stderr = new EventEmitter();
  return ch;
}

/** 测试替身按 ChildProcess 传给被测函数。 */
const asChild = (ch: FakeChild) => ch as unknown as ChildProcess;

describe("runCliProcess", () => {
  it("正常退出收集 stdout 与 stderr", async () => {
    const ch = fakeChild();
    const p = runCliProcess({ cli: "cli", args: ["x"], spawnImpl: () => asChild(ch), timeoutMs: 5000 });
    ch.stdout.write("out");
    ch.stderr.emit("data", "err");
    ch.emit("close", 0);
    await expect(p).resolves.toMatchObject({ code: 0, out: "out", err: "err", timedOut: false });
  });

  it("超时终止进程树并返回 timedOut（含已收到输出）", async () => {
    vi.useFakeTimers();
    try {
      const ch = fakeChild();
      const kill = vi.fn();
      const p = runCliProcess({ cli: "cli", args: [], spawnImpl: () => asChild(ch), kill, timeoutMs: 1000 });
      ch.stdout.write("partial");
      await vi.advanceTimersByTimeAsync(1000);
      const r = await p;
      expect(r.timedOut).toBe(true);
      expect(r.out).toBe("partial");
      expect(kill).toHaveBeenCalledWith(4242);
    } finally {
      vi.useRealTimers();
    }
  });

  it("spawn 抛错时返回 spawnErr，不挂起", async () => {
    const p = runCliProcess({
      cli: "missing",
      args: [],
      spawnImpl: () => {
        throw new Error("ENOENT");
      },
      timeoutMs: 1000,
    });
    await expect(p).resolves.toMatchObject({ spawnErr: expect.any(Error) });
  });

  it("真实进程：超时后进程树被终止且不再存活", async () => {
    // 真实超时用例：给足余量，避免并行测试时机器繁忙造成假失败
    const r = await runCliProcess({
      cli: process.execPath,
      args: ["-e", "setTimeout(() => {}, 30000)"],
      timeoutMs: 1500,
    });
    expect(r.timedOut).toBe(true);
    await vi.waitFor(() => expect(processAlive(r.pid)).toBe(false), { timeout: 5000 });
  });
});

describe("runCliStreamProcess", () => {
  it("逐行回调 JSON 事件，close 后返回汇总", async () => {
    const ch = fakeChild();
    const events: unknown[] = [];
    const p = runCliStreamProcess({
      cli: "cli",
      args: [],
      onEvent: (e) => events.push(e),
      spawnImpl: () => asChild(ch),
      timeoutMs: 5000,
    });
    ch.stdout.write('{"event":"phase","phase":"stopping"}\n');
    ch.stdout.write("not json\n");
    ch.stdout.write('{"event":"complete","success":true}\n');
    ch.stdout.end();
    ch.emit("close", 0);
    const r = await p;
    expect(r).toMatchObject({ code: 0, timedOut: false });
    expect(events).toEqual([
      { event: "phase", phase: "stopping" },
      { event: "complete", success: true },
    ]);
  });

  it("只输出一行不退出：超时后终止并返回 timedOut", async () => {
    vi.useFakeTimers();
    try {
      const ch = fakeChild();
      const kill = vi.fn();
      const events: unknown[] = [];
      const p = runCliStreamProcess({
        cli: "cli",
        args: [],
        onEvent: (e) => events.push(e),
        spawnImpl: () => asChild(ch),
        kill,
        timeoutMs: 1000,
      });
      ch.stdout.write('{"event":"phase","phase":"writing"}\n');
      await vi.advanceTimersByTimeAsync(1000);
      const r = await p;
      expect(r.timedOut).toBe(true);
      expect(kill).toHaveBeenCalledWith(4242);
      expect(events).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("stopElevation", () => {
  it("终止 wscript 与 pid 文件里的提权进程", () => {
    const kill = vi.fn();
    const fsImpl = { readFileSync: () => " 7777\r\n" };
    stopElevation({ pid: 111 }, "pid.txt", fsImpl, kill);
    expect(kill).toHaveBeenNthCalledWith(1, 111);
    expect(kill).toHaveBeenNthCalledWith(2, 7777);
  });

  it("pid 文件缺失时只终止 wscript", () => {
    const kill = vi.fn();
    const fsImpl = {
      readFileSync: () => {
        throw new Error("ENOENT");
      },
    };
    stopElevation({ pid: 111 }, "pid.txt", fsImpl, kill);
    expect(kill).toHaveBeenCalledTimes(1);
    expect(kill).toHaveBeenCalledWith(111);
  });
});

describe("killTree", () => {
  it("对无 pid 不调用 taskkill", () => {
    const sp = vi.fn();
    killTree(undefined, sp);
    expect(sp).not.toHaveBeenCalled();
  });

  it("调用 taskkill /T /F /PID", () => {
    const sp = vi.fn();
    killTree(123, sp);
    expect(sp).toHaveBeenCalledWith("taskkill", ["/T", "/F", "/PID", "123"], expect.any(Object));
  });
});
