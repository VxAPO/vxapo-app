import type { SVGProps } from "react";

export type WindowGlyphKind = "minimize" | "maximize" | "restore" | "close";

interface WindowGlyphProps extends Omit<SVGProps<SVGSVGElement>, "children"> {
  kind: WindowGlyphKind;
  size?: number;
}

/** 窗口控制图标：同一 16 格、1.35 线宽、圆头圆角。 */
export function WindowGlyph({ kind, size = 16, ...rest }: WindowGlyphProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.35}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...rest}
    >
      {kind === "minimize" && <path d="M3.25 8h9.5" />}
      {kind === "maximize" && <rect x="3.25" y="3.25" width="9.5" height="9.5" rx="1.1" />}
      {kind === "restore" && (
        <>
          <rect x="3.25" y="5.75" width="7" height="7" rx="1.1" />
          <path d="M5.75 3.25h5.9a1.1 1.1 0 0 1 1.1 1.1v5.9" />
        </>
      )}
      {kind === "close" && <path d="M3.25 3.25l9.5 9.5M12.75 3.25l-9.5 9.5" />}
    </svg>
  );
}
