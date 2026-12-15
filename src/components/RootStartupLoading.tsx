import { memo, type ReactNode } from "react";
import { t } from "../lib/i18n/core";
import { useLang } from "../lib/i18n";

/** 启动标志：只绘制品牌 V SVG；软阴影由样式投射，呼吸动效由 SVG animate 驱动。 */
export const StartupLogoBadge = memo(function StartupLogoBadge() {
  return (
    <div className="startup-logo-badge">
      <svg
        className="startup-logo"
        viewBox="0 0 100 100"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        focusable="false"
      >
        <animate
          attributeName="opacity"
          begin="3s"
          dur="1.8s"
          repeatCount="indefinite"
          values="1;0.4;1"
        />
        <g clipPath="url(#vx-startup-clip)">
          <mask
            id="vx-startup-mask"
            style={{ maskType: "alpha" }}
            maskUnits="userSpaceOnUse"
            x="0"
            y="3"
            width="100"
            height="94"
          >
            <path
              d="M80.9045 3.68945C83.3142 3.72921 85.5419 4.99535 86.8059 7.0625L99.259 29.5508C100.247 31.3251 100.247 33.4425 99.259 35.2168L67.26 92.9541C66.151 94.9502 63.9634 96.2109 61.5842 96.2109L61.6047 96.2002L38.1653 96.3086C35.4433 96.377 33.2344 95.2243 32.1243 93.1387C32.1131 93.1201 32.1057 93.1104 32.1057 93.1104L0.725817 33.3291C-0.242021 31.4942 -0.242019 29.2958 0.725817 27.4609L13.1799 4.9541C14.013 3.51118 15.8447 3.50591 16.6809 4.9541L50.0285 66.585L68.8274 32.71L54.967 7.12012C53.9758 5.40298 54.9669 3.714 56.9123 3.71387L80.8889 3.68848C80.8889 3.68848 80.8944 3.68876 80.9045 3.68945Z"
              fill="#ffffff"
            />
          </mask>
          <g mask="url(#vx-startup-mask)">
            <path
              d="M32.728 93.9217C32.4566 93.7134 32.1057 93.1104 32.1057 93.1104L0.726184 33.3287C-0.241655 31.4938 -0.241655 29.296 0.726184 27.4611L13.1796 4.954C14.0127 3.51101 15.8445 3.50569 16.6807 4.95391L50.1231 66.7589L35.2849 93.5387L33.8266 94.5372C33.8266 94.5372 32.9994 94.13 32.728 93.9217Z"
              fill="#009AA2"
            />
            <path
              d="M56.9126 3.7143L80.889 3.68848C80.889 3.68848 81.5488 3.72947 81.9534 3.84183C82.3581 3.95419 83.7986 4.91425 83.7986 4.91425L83.6762 5.95811L68.8279 32.7119L54.9669 7.12035C53.9755 5.40309 54.9669 3.7143 56.9126 3.7143Z"
              fill="#009AA2"
            />
            <g filter="url(#vx-startup-shadow)">
              <path
                d="M61.6043 96.2004L38.1657 96.3088C35.3643 96.3794 33.1059 95.1563 32.0298 92.9541C32.8023 94.5351 34.6213 94.3798 35.3971 92.9541L83.0251 7.12535C83.9155 5.48944 82.7455 3.6362 80.61 3.69054C83.1317 3.62751 85.4902 4.91116 86.8055 7.06227L99.2593 29.5505C100.247 31.3249 100.247 33.442 99.2593 35.2164L67.2601 92.9541C66.1512 94.9503 63.9634 96.2105 61.5842 96.2105L61.6043 96.2004Z"
                fill="#33CCCC"
              />
            </g>
            <g style={{ mixBlendMode: "overlay" }} opacity="0.25">
              <path
                d="M80.9042 3.68945C83.314 3.72911 85.5416 4.99527 86.8056 7.0625L99.2597 29.5508C100.247 31.3251 100.248 33.4425 99.2597 35.2168L67.2597 92.9541C66.1507 94.9502 63.9631 96.2109 61.5839 96.2109L61.6044 96.2002L38.166 96.3086C35.4438 96.3772 33.2341 95.2245 32.124 93.1387C32.1129 93.1202 32.1054 93.1104 32.1054 93.1104L0.726505 33.3291C-0.241334 31.4942 -0.241334 29.2958 0.726505 27.4609L13.1796 4.9541C14.0127 3.51111 15.8444 3.50589 16.6806 4.9541L50.0292 66.5859L68.8271 32.71L54.9667 7.12012C53.9756 5.40295 54.9675 3.71387 56.913 3.71387L80.8886 3.68848C80.8886 3.68848 80.8943 3.68878 80.9042 3.68945Z"
                fill="url(#vx-startup-highlight)"
              />
            </g>
          </g>
        </g>
        <defs>
          <filter
            id="vx-startup-shadow"
            x="23.7298"
            y="-4.61165"
            width="84.5705"
            height="109.223"
            filterUnits="userSpaceOnUse"
            colorInterpolationFilters="sRGB"
          >
            <feFlood floodOpacity="0" result="BackgroundImageFix" />
            <feColorMatrix
              in="SourceAlpha"
              type="matrix"
              values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 127 0"
              result="hardAlpha"
            />
            <feOffset />
            <feGaussianBlur stdDeviation="4.15" />
            <feComposite in2="hardAlpha" operator="out" />
            <feColorMatrix
              type="matrix"
              values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0.25 0"
            />
            <feBlend mode="normal" in2="BackgroundImageFix" result="effect1_dropShadow_72_34" />
            <feBlend
              mode="normal"
              in="SourceGraphic"
              in2="effect1_dropShadow_72_34"
              result="shape"
            />
          </filter>
          <linearGradient
            id="vx-startup-highlight"
            x1="50.0006"
            y1="3.68848"
            x2="50.0006"
            y2="96.3115"
            gradientUnits="userSpaceOnUse"
          >
            <stop stopColor="white" />
            <stop offset="1" stopColor="white" stopOpacity="0" />
          </linearGradient>
          <clipPath id="vx-startup-clip">
            <rect width="100" height="100" fill="white" />
          </clipPath>
        </defs>
      </svg>
    </div>
  );
});

/** React 接管首屏至设备列表就绪前的全窗占位：主题实底承托，与 HTML 启动壳保持同一套视觉。 */
const RootStartupLoading = memo(function RootStartupLoading({
  label,
  children,
}: {
  label?: string;
  children?: ReactNode;
}) {
  useLang();
  return (
    <div
      className="root-startup-loading"
      role="status"
      aria-busy="true"
      aria-label={label ?? t("startup.loading")}
    >
      <StartupLogoBadge />
      {children}
    </div>
  );
});

export default RootStartupLoading;
