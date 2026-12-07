// 配置文件的原子落盘（主进程与测试共用）。
//
// 写入方是 App，读取方是音频引擎与 App 自己的轮询：后者以独占句柄读文件时，
// 同目录内的 rename 覆盖会拿到 EPERM。这类占用是瞬时的，重试即可穿过；
// 真正的权限问题（ACL 拒绝）重试若干次仍然失败，照常抛给上层。

/** 占用类错误码：重试有意义，与 ACL 无关。 */
const TRANSIENT = new Set(["EPERM", "EBUSY", "EACCES"]);

const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/**
 * 以「写临时文件 + 重命名」替换目标文件。
 *
 * 重命名在 Windows 上是原子操作，读者要么看到旧内容要么看到新内容。
 * 目标被占用时按固定间隔重试，超过上限后原样抛出最后一次错误。
 */
export function writeFileAtomic(fs, targetPath, content, options = {}) {
  const { tmpPath = `${targetPath}.tmp`, attempts = 20, intervalMs = 50 } = options;
  fs.writeFileSync(tmpPath, content, "utf8");
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      fs.renameSync(tmpPath, targetPath);
      return;
    } catch (e) {
      const code = e?.code;
      if (!TRANSIENT.has(code)) {
        dropQuietly(fs, tmpPath);
        throw e;
      }
      if (attempt === attempts) {
        dropQuietly(fs, tmpPath);
        throw e;
      }
      sleep(intervalMs);
    }
  }
}

/** 临时文件残留不影响下次写入，删除失败同样无害。 */
function dropQuietly(fs, p) {
  try {
    fs.unlinkSync(p);
  } catch {
    /* ignore */
  }
}
