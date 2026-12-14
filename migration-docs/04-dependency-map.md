# 04 · 文件依赖与复用关系图

> 上游根：`liquid-glass-webgl-main/`（下文 `LG/` = `src/components/liquid-glass/`）
> Vue 根：`d:/TarimEDU/Developm/yuyue/server/miniapp`（下文 `V/` = `src/`）
> 依赖关系均由实际 `import` 语句提取，标注 `文件:行号`。

---

## 1. 上游依赖总图

```
                         ┌──────────────────────────────┐
                         │ LG/shaders/index.ts (barrel) │
                         └──────────────┬───────────────┘
        ┌───────────────────────────────┼──────────────────────────────┐
        │                               │                              │
  element.ts ──► sdf.ts          scene-bg.ts ──► sdf.ts          highlight.ts ──► sdf.ts
  element.ts ──► element-uniforms.ts                             inner-shadow.ts ─► sdf.ts
  element.ts ──► element-utils.ts                                shadow.ts ──────► sdf.ts
  (element-utils 内部生成 16-tap 高斯盘 GLSL)                     scene-fg.ts ────► sdf.ts
                                                                 kawase-blur.ts / separable-blur.ts
                                                                 （纯数学，零 import）

                         ┌──────────────────────────────┐
                         │ LG/renderer/index.ts (类)     │
                         │  + 22 个 methods 记录         │
                         └──────────────┬───────────────┘
                                        │
   ┌────────────┬────────────┬──────────┼───────────┬─────────────┬──────────────┐
   │            │            │          │           │             │              │
gl-utils   inner-shadow-  perf-monitor  shaders   continuous-   types.ts     spring.ts
            cache                                curve/mask
```

---

## 2. 上游文件级依赖表

### 2.1 `renderer/` 内部真实 import（非 `import type`）

| 文件 | 依赖 | 行号 |
|---|---|---|
| `renderer/index.ts` | `../shaders`（20 个符号）、`./gl-utils`、`./inner-shadow-cache`、`./perf-monitor` | `:3-41` |
| `renderer/index.ts` | 22 个 methods 记录 | `:1130-1151` |
| `renderer/methods-fbo.ts` | `../shaders`（`computeBlur1DTapCount`、`kawaseIterationsForRadius`） | `:2` |
| `renderer/methods-blur.ts` | `../shaders`、`./gl-utils`（`compileShader`） | `:2,12` |
| `renderer/methods-raster.ts` | `./gl-utils`（`wrapText`） | `:3` |
| `renderer/methods-render-glass-backdrop.ts` | `./gl-utils`（`easeIn`） | `:5` |
| `renderer/methods-render-glass-element-pass.ts` | `../shaders`、`./methods-render-glass-element-pass-toggle/context/indicator` | `:3,7` |
| `renderer/methods-render-glass-element-pass-indicator.ts` | `./spring`（`DP`） | `:4` |
| `renderer/methods-debug.ts` | `./continuous-mask`（`getMaskCacheEntries`） | `:19` |
| `renderer/methods-dispose.ts` | `./inner-shadow-cache`（`destroyCache`） | `:2` |
| `renderer/continuous-mask.ts` / `continuous-sdf.ts` / `inner-shadow-mask.ts` | `./continuous-curve` | `:28` / `:17` / `:27` |
| `renderer/continuous-curve.ts` | **零 import** | — |
| `renderer/types.ts` | `./velocity-tracker`（仅类型） | `:5` |
| `renderer/{spring,velocity-tracker,gl-utils,perf-monitor,inner-shadow-cache}.ts` | **零 import** | — |

> **所有 `methods-*.ts` 之间不互相 import 方法**，它们通过 `declare module './index'` 做类型增强、通过 `this.xxx()` 在运行时互相调用。因此**依赖图是"星形"而非"链式"**：`index.ts` 是唯一的装配点，移植时不能只搬部分 methods 文件（除非确认调用闭包）。

### 2.2 每个 methods 记录的"运行时被谁调用"

| 记录 | 被 `this.` 调用的主要来源 |
|---|---|
| `fboMethods` | `methods-render.ts`、`methods-render-glass-*`、`methods-blur.ts`、`methods-wallpaper.ts` |
| `wallpaperMethods` | `context.tsx`（外部）、`methods-render.ts` |
| `elementMethods` | `context.tsx`（外部） |
| `animationMethods` | 全部 setter、`methods-dirty`、`methods-render` |
| `renderMethods` | `requestRender()` 的 rAF 回调（`methods-animation.ts:368-370`） |
| `blurMethods` | `methods-render-glass-backdrop.ts`、`methods-render.ts`、`methods-render-glass-post-passes*` |
| `dirtyTrackingMethods` | 所有 setter、`methods-render.ts` |
| `disposeMethods` | `context.tsx` 卸载（外部） |
| `debugMethods` | 调试覆盖层（不移植） |

---

## 3. `catalog/` 依赖（仅列出移植会用到的部分）

| 文件 | 依赖 | React 痕迹 | 用途 | 复用判定 |
|---|---|---|---|---|
| `catalog/types.ts` | 4 个运行时 re-export（`control-center-anim/palettes/constants/text-utils`） | 无 | `CatalogResult`/`CatalogState`/`HOME_SECTIONS` | 可复用 |
| `catalog/constants.ts` | `../renderer`（仅类型 `GlassHighlight`） | 无 | `DP/GLASS_PARAMS/DEFAULT_HIGHLIGHT/DEFAULT_SHADOW/FONT_FAMILY` | **P1 直接抄常量** |
| `catalog/palettes.ts` | `./constants`（`DP`） | 无 | `LIGHT_PALETTE/DARK_PALETTE` + 遗留别名（引用而非拷贝，注意污染） | 可复用 |
| `catalog/helpers-elements.ts` | `../renderer`（类型）+ `./constants` + `./palettes` | 无 | `makeButton/makeText/makePlainRect/makeGlassShape` | **可直接复用**（纯工厂） |
| `catalog/helpers-layout.ts` | `../renderer`（类型） | 无 | `applyVerticalCenter`（同步修正 hitRect/indicator 等） | 可复用 |
| `catalog/helpers-drag.ts` | `../renderer` 类型 + `react` | **有**（`MutableRefObject`） | 拖拽绑定 6 个函数 + 模块级 `dragStates` | 需改类型；P1 不需要 |
| `catalog/build-bottom-tabs.ts` | `./helpers`、`./types`、`react` | **有**（类型） | 底栏三层的**参数**（64/56/32/28dp、折射 24/10、blur 8/0） | **只抄参数**，不引代码 |
| `catalog/index.ts` | 18 个 `build-*`、`./i18n`、`./helpers` | **有**（`MutableRefObject`） | 演示站路由 switch | **不移植** |
| `catalog/i18n.ts` | 无 | 无 | 文案表 | 不需要 |
| `catalog/text-utils.ts` | `./constants` | 无（DOM canvas 测量） | `measureTextWidth` | 可选复用 |

---

## 4. 上游 → Vue 的落位映射

| 上游 | 去向 | 说明 |
|---|---|---|
| `LG/shaders/**`（12） | `V/liquid-glass/vendor/shaders/` | 逐字节复制 |
| `LG/renderer/**`（44） | `V/liquid-glass/vendor/renderer/` | 逐字节复制（`index.ts` 的 `'use client'` 保留） |
| `LG/LICENSE` | `V/liquid-glass/vendor/LICENSE` | AGPL-3.0 必须随源码保留 |
| `LG/catalog/{constants,palettes,helpers-elements,helpers-layout,types}.ts` | `V/liquid-glass/vendor/catalog/` | 仅这 5 个；其余 30 个不搬 |
| `LG/context.tsx` + `context/*` | **不搬** | 由 `V/liquid-glass/adapter/*` 重写 |
| `LG/catalog.tsx`、`perf-monitor-overlay*`、`*-debug-overlay*`、`settings-import-export.tsx`、`text-glass-advanced-panel.tsx` | **不搬** | React 组件 |
| `LG/shapes/continuous-corners.ts`、`renderer/continuous-sdf.ts`、`renderer/stroke-mask.ts` | **不搬** | 死代码（`01` §15） |
| `src/app/**`、`src/components/ui/**`、`prisma/`、`db/`、`mini-services/` | **不搬** | Next/演示站基础设施 |

---

## 5. Vue 侧现有依赖图

```
V/index.html
 └ V/main.js
    ├ V/router/index.js ──► V/stores/booking.js ──► V/lib/api.js
    │                  └──► V/lib/notice.js
    ├ V/styles/main.css
    └ V/App.vue
       ├ V/components/TabBar.vue ──► V/components/AppIcon.vue
       ├ V/components/ToastHost.vue
       └ <router-view>
           ├ V/views/HomeView.vue ──► NoticeBar, EmptyState, AppIcon, store, time, toast
           ├ V/views/BookView.vue ──► TopBar, SeatMap, BottomSheet, NoticeBar, EmptyState, store, time, library(SLOTS)
           ├ V/views/DetailView.vue ──► TopBar, ConfirmDialog, toast, store
           ├ V/views/CheckInView.vue ──► TopBar, AppIcon
           ├ V/views/MineView.vue ──► TopBar, BottomSheet, ConfirmDialog, EmptyState, AppIcon, store
           └ V/views/LoginView.vue ──► AppIcon, toast, api
```

依赖特征（对移植有利）：

- **无循环依赖**：`store → api` 单向；视图只读 store
- **无全局事件总线**：仅 `window` 的 `reader-expired` 自定义事件（`router/index.js:87`）
- **无 provide/inject 现有用法** → 引入 `GLASS_KEY` 不会冲突
- **无 Suspense/异步组件** → 生命周期可预测

---

## 6. 移植后新增依赖图

```
V/main.js
 └ V/App.vue
    ├ V/liquid-glass/components/LiquidGlassSurface.vue      ← 全局唯一 canvas
    │    └ adapter/use-liquid-glass-canvas.js
    │         ├ adapter/render-context.js  (provide)
    │         ├ adapter/use-glass-elements.js
    │         ├ adapter/wallpaper-source.js  (调用 vendor 的 loadWallpaperFromSource)
    │         └ vendor/renderer/index.ts ──► 22 methods ──► vendor/shaders/**
    ├ V/liquid-glass/components/LiquidGlassTabBar.vue        ← §P1
    │    ├ adapter/use-glass-elements.js
    │    ├ presets/tabbar.js
    │    └ adapter/scene-texture.js
    └ V/views/*.vue（P2 起局部注入 useGlassElements）
```

**新增文件预计 12 个**（adapter 6 + presets 2 + components 2 + feature-flag 1 + VENDOR.md），vendor 56 个（renderer 44 + shaders 12 + catalog 5 − 重叠计数按实际复制为准）。

---

## 7. 复用矩阵（按目录汇总）

| 路径 | 文件数 | 状态 | 备注 |
|---|---|---|---|
| `LG/shaders/` | 12 | 🟢 原样复用 | 零依赖 |
| `LG/renderer/` | 44 | 🟢 原样复用 | 首行 `'use client'` 无副作用 |
| `LG/catalog/` | 35 | 🟡 部分复用（5 个）/ 抄参数（1 个）/ 不搬（29 个） | 见 §3 |
| `LG/context/` + `context.tsx` | 7 | 🔴 重写 | 1755 行 → 约 600 行 JS |
| `LG/perf-monitor-overlay*` | 6 | 🔴 不搬 | 调试用 |
| `LG/*debug-overlay*` | 6 | 🔴 不搬 | 调试用 |
| `LG/shapes/` + 2 个死文件 | 3 | ⚫ 丢弃 | 死代码 |
| `src/app/`、`src/components/ui/` | — | ⚫ 丢弃 | Next 基础设施 |
| `V/views/*.vue` | 6 | 🟡 局部改造 | P2 起逐步接入玻璃 |
| `V/components/*.vue` | 9 | 🟡 局部改造 | `TabBar.vue` 在 P1 被替换 |
| `V/stores/booking.js`、`lib/api.js` | 5 | 🟢 不动 | 与渲染无关 |

图例：🟢 原样复用　🟡 需适配/局部改造　🔴 重写　⚫ 不移植

---

## 8. 依赖层面的三个"坑位"

1. **星形装配**：`renderer/index.ts:1130-1151` 一次性 import 全部 22 个 methods。任何缺失的文件都会在**模块加载时**抛错（`Object.assign` 的实参为 `undefined` 会静默跳过，但方法调用时才 `TypeError`）。移植时**整体复制**，不要挑文件。
2. **`methods-render-glass-element-pass.ts` 的隐藏子依赖**：它 import 了 3 个同名前缀文件（`-toggle/-context/-indicator`），这 3 个文件不在 `index.ts` 的 import 列表里，容易被漏掉（共约 800 行）。
3. **`catalog/palettes.ts:157-165` 的遗留别名直接引用 `LIGHT_PALETTE` 内部数组**（非拷贝），任何就地修改会污染全局调色板。移植时若复用 palette，需 `structuredClone`。
