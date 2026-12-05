import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig(async () => ({
  plugins: [react(), tailwindcss()],
  clearScreen: false,
  // 打包后用 file:// 加载 dist，绝对路径(/assets/…)会白屏；应用无客户端路由。
  base: "./",
  build: {
    // 桌面应用按单入口拆包，提高阈值以避开 500KB 警告
    chunkSizeWarningLimit: 700,
    rollupOptions: {
      output: {
        manualChunks: {
          react: ["react", "react-dom"],
          motion: ["framer-motion"],
        },
      },
    },
  },
  server: {
    port: 1420,
    strictPort: true,
    // 两个目录都是 Electron profile：锁文件与缓存被占用，watch 命中会 EBUSY 退出
    watch: { ignored: ["**/vapo-bench-profile/**", "**/.dev-user-data/**"] },
  },
}));
