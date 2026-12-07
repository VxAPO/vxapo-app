// electron/atomicWrite.mjs 的类型声明。

export interface AtomicWriteFs {
  writeFileSync(path: string, data: string, encoding: "utf8"): void;
  renameSync(oldPath: string, newPath: string): void;
  unlinkSync(path: string): void;
}

export interface AtomicWriteOptions {
  tmpPath?: string;
  attempts?: number;
  intervalMs?: number;
}

export function writeFileAtomic(
  fs: AtomicWriteFs,
  targetPath: string,
  content: string,
  options?: AtomicWriteOptions,
): void;
