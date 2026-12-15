# AGENTS.md — vxapo-app

本文件面向在本仓库工作的**人**与 **AI**。核心只有一条：**格式不由人决定。**

---

## 1. 仓库布局（**先看这条，容易踩**）

本仓是 **Electron + React** 应用：

- 前端在 `src/`（React/TS），构建产物 `dist/`、依赖 `node_modules/` 均不入库。
- 主进程在 `electron/`，入口 `electron/main.mjs`；preload 为 `electron/preload.cjs`。
- 随包二进制在 `resources/`（`vxapo-cli.exe`、`vxapo_driver.dll`），图标在 `icons/`。
  两个目录的内容由 `npm run release` 从 driver 与 cli 的构建产物拷入，本身不入库。
- 安装器脚本在 `build/installer.nsh`（阶段钩子与进度映射）与 `build/progress.nsh`（安装页进度条控制），由 electron-builder 通过 `buildResources` 引入。
- `npm run electron:build` 先运行 `scripts/patch-nsis-templates.mjs`，向 `app-builder-lib` 的 NSIS 模板注入进度阶段调用；补丁按 `app-builder-lib@26.15.3` 编写，升级 electron-builder 时同步更新脚本。

本仓不含 Rust 代码，也没有 Cargo 包。

---

## 2. 格式：没有前端格式化器

- 缩进与行尾由 `.editorconfig` 管。
- **本仓未引入 prettier 等前端格式化工具**，也不要为局部观感新增。
- `.vscode/settings.json` 已入库，只保留「保存即格式化」的总开关与行尾规则。

---

## 3. 提交前：必须通过注释纪律检查

```sh
node scripts/check-comments.mjs .
```

**新克隆的机器必须先执行一次**（hook 不随 clone 传播）：

```sh
git config core.hooksPath .githooks
```

之后 `.githooks/pre-commit` 会自动执行上述检查，未通过直接拒绝提交。

---

## 4. 质量基线

```sh
npm test                       # vitest：42 个测试文件 / 383 passed
npx tsc --noEmit               # 类型检查，退出码 0
node scripts/check-comments.mjs .   # 注释纪律
```

交互 hook 测试在 `src/hooks/*.test.tsx`（jsdom + 假定时器/假 rAF 时钟），覆盖
`useDragSort` / `useMarqueeSelection` / `useCurveHover` / `usePresetActions` 及
`useTheme` / `useGlassRing` / `useViewAnimation` 的状态机、事件时序与 DOM class/内联样式写入；
矩形与尺寸来自夹具，不验证真实浏览器布局、CSS 视觉效果或像素渲染。

模块边界：`src/lib/effects.ts` 与 `src/lib/toml.ts` 是 barrel，子模块分别在
`src/lib/effects/{defs,params,semantic}.ts` 与 `src/lib/toml/{parse,serialize,spec}.ts`。
新增实现放子模块并由 barrel 再导出，调用方保持从 `lib/effects` / `lib/toml` 引入。
`npm run check:protocol` 校验 `src/lib/generated` 与 `vxapo-cli/protocol` 生成结果一致
（11 个文件）。

构建与打包：

```sh
npm run build            # tsc + vite build，产出 dist/
npm run electron:build   # 再打 NSIS 安装包，产出 dist-electron/
npm run release          # driver + cli 重编 → 拷入 resources/ → 打包
```

直接运行 `electron-builder` 会跳过模板补丁：安装仍可完成且进度不回退，但 `installApplicationFiles` 内部没有阶段调用，进度会在 60% 附近停到收尾。进度条改动统一经 `npm run electron:build` 或 `npm run release` 构建。

---

## 5. 行尾与编辑器

- 行尾由 `.gitattributes` 统一为 **LF**（`*.cmd` / `*.bat` 例外保持 CRLF）。
- **注意**：本仓 `.gitignore` 是**混合编码**（主体 GBK，第 28 行起混有 UTF-8 行），且 `.vscode/*` 原本被忽略。
  已补 `!.vscode/settings.json` 例外；**改动该文件时必须按字节处理，不要当成 UTF-8 重写**，
  否则会破坏其中的中文注释。

---

## 6. 与 driver / cli 的关系

本仓不编译 Rust，**不依赖** `vxapo-driver` 或 `vxapo-cli` 的源码。两者以二进制形式进入
`resources/`：

- `vxapo-cli.exe` 由主进程以子进程方式调用，读它的 `--json` 输出。
- `vxapo_driver.dll` 由安装器 `regsvr32` 注册，供音频引擎加载。

三个仓库之间只通过**约定的数据契约**耦合（由 `vxapo-cli` 的 `protocol/` 子 crate
`vxapo-protocol` 定义，即 `--json` 输出结构）；前端的 `src/lib/generated/` 由该契约生成。

> 需要消费 driver/cli 的类型时，**不要**加 path 依赖，应经 `vxapo-protocol` 的契约。

---

## 7. 注释写作纪律

**注释只描述「现在是什么、为什么这样」，不描述「改过什么」。**

### 禁止

| 类别 | 例子 | 原因 |
|---|---|---|
| 修改过程 | 「改由 X 承载」「原样搬出」「踩过」「原来是 A，现改为 B」 | 属于提交信息，代码里是噪音 |
| 外部编号 | 「决策 4 阶段 A」「第 3 批」「Step 2」「UI 设计规范 05」 | 仓库内无定义可查 |
| 否定句式 | 「不能按窗口中心算」「无需提权」「不要用 X」 | 优先正向书面陈述 |
| 破折号 | 「……——……」 | 用句号或逗号断句 |
| 空话开场 | 「需要注意的是：」「这里说明一下：」 | 无信息量 |

### 改写示例

```
✗ 必须和 ResizeObserver 报的 contentRect.width 同一个盒模型。踩过：布局 effect 曾经用
  getBoundingClientRect().width（含 padding），两者差 36px，表现为坐标轴细微水平抖动。
✓ 必须和 ResizeObserver 报的 contentRect.width 同一个盒模型。getBoundingClientRect().width
  含 padding，两者差 36px，会导致坐标轴细微水平抖动。

✗ 选中集与工具栏联动改由 selectionStore 承载。
✓ 选中集与工具栏联动由 selectionStore 承载。

✗ 不能按窗口中心算。
✓ 按窗口中心算会偏，须用左右按钮簇的实际宽度。
```

### 例外

- **性能数据**（「实测 p50 从 3.5ms 涨到 14.4ms」）保留，这是依据不是过程。
- **约束说明**（「必须…否则…」）保留，这是规则。
- 分隔线注释与 `src/lib/generated/` 下的生成文件跳过检查。

### 检查

```sh
node scripts/check-comments.mjs .          # 全仓检查
node scripts/check-comments.mjs src/       # 只查某个目录
```

退出码 1 表示有违规。pre-commit 钩子会自动执行，未通过则拒绝提交。
