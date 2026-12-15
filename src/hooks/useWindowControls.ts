import { useCallback, useEffect, useState } from "react";

type VxapoBridge = {
  invoke: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
  listen: (channel: string, cb: (payload: unknown) => void) => () => void;
};
const vxapoBridge = (): VxapoBridge | null =>
  typeof window !== "undefined" && "vxapo" in window
    ? (window as unknown as { vxapo: VxapoBridge }).vxapo
    : null;

export function useWindowControls() {
  const [isMax, setIsMax] = useState(false);

  useEffect(() => {
    let dispose: (() => void) | undefined;
    const bridge = vxapoBridge();
    if (!bridge) return;
    void bridge.invoke<boolean>("win_is_maximized").then(setIsMax).catch(() => {});
    dispose = bridge.listen("win-max-state", (v) => setIsMax(!!v));
    return () => dispose?.();
  }, []);

  const minimize = useCallback(() => {
    void vxapoBridge()?.invoke("win_minimize");
  }, []);

  const toggleMaximize = useCallback(async () => {
    const isMaxNow = await vxapoBridge()
      ?.invoke<boolean>("win_toggle_maximize")
      .catch(() => undefined);
    if (typeof isMaxNow === "boolean") setIsMax(isMaxNow);
  }, []);

  const close = useCallback(() => {
    void vxapoBridge()?.invoke("win_close");
  }, []);

  return { isMax, minimize, toggleMaximize, close };
}
