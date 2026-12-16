# 03 · 移植方案

> 输入：`01-upstream-audit.md`（上游源码）、`02-vue-audit.md`（目标项目）
> 目标：在**保留 Vue 3 业务架构**的前提下，把上游 Liquid Glass WebGL 的渲染能力移植进 miniapp，实现玻璃对**真实页面内容**的实时折射。
> 硬约束（来自任务）：不迁移 React、不重写 Renderer、原样复用 Shader/Renderer/Shapes/Spring/VelocityTracker/Framebuffer、只重写宿主层、渐进式迁移。

> **第二轮修订（2026-12-14）**：本文与 `06-p0-validation-plan.md` 同步修正三处——
> ① 纹理注入从"原型外挂 `setWallpaperImage()`"改为"最小修改 vendor：抽出上传函数 + 新增 `loadWallpaperFromSource()`"，理由与对比表见 `06` §3.3；
> ② "真实页面折射"改为 A（图片/Canvas 测试纹理）/ B（DOM 采集）/ C（WebGL 自绘场景）三分，**最终目标是 C，B 仅为可选过渡**，见 §5；
> ③ 许可证结论由"必须 AGPL"改为"需按实际整合方式、分发方式与网络服务方式评估"，见 `05` R-01。
> 第一轮的源码分析（`01` / `02` / `04`）未作删改。

> **第三/四轮更新（2026-12-14）**：
> - **P0 已完成并验收通过**，实施记录见 `07-p0-acceptance-record.md`；本文 §7 的 P0 阶段已标记完成。
> - 新增 Vue Adapter 硬性约束：**场景内容变化时必须显式处理 `backdropBlurCache` 失效**（见 §3.1 第 9 条），这是 P0 实测发现的上游行为。
> - P1（底部导航玻璃化）的前置检查与元素配置见 `08-p1-tabbar-implementation-plan.md`；P1–P4 的原有规划保持不变。

> **第五/八轮更新（2026-12-14）**：
> - P1-1（静态玻璃底栏）、P1-2（路由联动）已完成并验收（提交 `5f6618c`、`c96ab82`、`51367b1`、`5e02e4f`；记录见 `qa/p1-1-*`、`qa/p1-2-*`）。
> - **P1-3（全局 Glass Stage 架构审计）**见 `10-p1-3-global-glass-stage-architecture.md`：明确 `GlassRendererHost`、中央元素注册表、460px 舞台 DOM 位置、原生滚动坐标、Scene FBO S1–S4 路线、底栏迁移与显存预算。**该文档只做审计，尚未实现。**
> - §6.1 中"全屏 `inset:0` 的 `<LiquidGlassSurface>`"是第一轮设想，已按已确认决策 1（最大 460px 居中舞台）修正；以 `10` §6 为准（原文保留作历史）。

> **第九轮更新（2026-12-14）**：
> - **P1-3 架构决策收尾完成**：`10` §0 正式写入 D1–D5——最终架构为单 Canvas / 单 WebGL Context / 单 Renderer / 单 `GlassRendererHost` / 统一元素注册表 / 统一 Scene FBO；F-4 方向为 **F4-B 家族**（页面主要视觉表面逐步入 Scene，DOM 文字/图标留上层且不参与折射；F4-C 仅过渡、不是最终架构）；toggle 状态采用最小化按组清理接口（D4）；R-26 保留并在 S3 前完成复现验证（D5）；新增 §15 S1 前置检查清单。
> - **S1 尚未开始**；本轮未编写任何源码，也未迁移页面背景/组件。此前各阶段结论（P0/P1-1/P1-2）保留不变。
>
> **第十一～十三轮更新（2026-12-14）**：S1 全部完成并**正式关闭**——S1-A 全局 Host/Stage（`d288e82`）、S1-B 元素注册表（`855435b`）、S1-C 视口/滚动/服务/数据所有权（`567b078`）、S1-D R-26 缓存滚动判定修复。实现记录见 `11` / `12` / `13` / `14` 号文档与 `qa/s1-a…s1-d` 记录；vendor 补丁共 4 个（S2 纹理注入、S8 dummyTex、S1-B removeToggleGroup、S1-D 帧级滚动标志），全部登记于 `vendor/VENDOR.md`。
> 下一阶段为 **S2**：把页面背景、卡片、面板等主要视觉表面逐步放入 Scene。S2 开始前需先定位 `05` R-31（`setBackgroundColor` 路径下非玻璃表面首帧后不再重绘）与 R-21（scene 缓存 key 无内容版本）。本页其余原始规划保留；S2/S3 本轮未开始。
>
> **第十四轮更新（2026-12-14）**：S2 前置渲染正确性修复完成（**S1-E**）：R-21（场景内容变化与缓存失效一致性）与 R-31（solid 背景路径 plain-rect 只画首帧）均已定位根因并修复，R-26 回归通过 → **S2 前置门禁通过**。实现记录见 `15-s2-preflight-render-correctness.md` 与 `qa/s1-e-preflight-render-correctness.txt`；vendor 新增两个最小补丁（`VENDOR-PATCH-S1E-R31.diff` / `VENDOR-PATCH-S1E-R21.diff`，登记于 `vendor/VENDOR.md` §3.5/§3.6）。**S2 页面视觉迁移本轮未开始**，下一轮授权后进行。
>
> **第十五轮更新（2026-12-14）**：按审查意见补齐场景签名覆盖范围（**S1-F**）：非玻璃表面签名改为整份配置的规范化序列化，并新增“表面脏标记”“驱动表面的 toggle 组动画”两条运行期通道；19 个字段用例逐项验证，R-26 与静止命中回归通过。实现记录见 `16-scene-signature-coverage.md`，补丁 `vendor/VENDOR-PATCH-S1F.diff`，登记于 `vendor/VENDOR.md` §3.7。**S2 前置门禁维持通过；S2 本身仍未开始**，下一轮授权后即可开始页面背景/卡片/面板迁移。
>
> **第十六轮更新（2026-12-14）**：**S2-A 完成** —— 首页 `.quick-stats.card`（今日空闲座位 / 开放区域 / 天可预约）的视觉表面改由全局 Stage 绘制：两个 owner（`home:quick-stats:scene` layer=scene 背景表面、`home:quick-stats:glass` layer=page-glass 玻璃体），玻璃 `independentBackdrop:false` 采样 renderer 内部 Scene FBO；DOM 保留文字并位于画布之上；Stage 画布改为透明（`alpha:true`）只绘制玻璃区域。新增 vendor 最小补丁 S2-A（`VENDOR.md` §3.8 / `VENDOR-PATCH-S2A.diff`）。实现记录见 `17-s2-a-home-card-migration.md`，验收与截图见 `qa/s2-a-home-card-tests.txt`、`qa/s2-a-home-*.png`。**S2-B（其它表面/卡片）本轮未开始**，等待下一轮授权。
>
> **第十七轮更新（2026-12-15）**：**S2-B 完成** —— 首页 Hero 的真实 CSS 渐变背景（`radial-gradient(120% 90% at 88% 0%, rgba(226,163,60,.34), transparent 55%)` + `linear-gradient(150deg, #119a8c 0%, #0f766e 46%, #0b5751 100%)`）迁入全局 WebGL Scene：新增 owner `home:hero:scene`（layer=scene，2 个 `plain-rect`：linear 底层 + radial 叠加层）；S2-A 卡片保留，卡片 backdrop 顶部裁剪到 Hero 底部、Scene 顺序为 Hero 渐变 → 卡片场景表面 → 卡片玻璃；玻璃通过内部 Scene FBO 采样 Hero 渐变。新增 vendor 最小补丁 S2-B（`VENDOR.md` §3.9 / `VENDOR-PATCH-S2B.diff`：`plain-rect` 可选 linear/radial `gradient` 与逐角 `cornerRadii`，默认 solid 行为不变）；实现记录与验收见 `18-s2-b-hero-background-migration.md`、`qa/s2-b-hero-background-tests.txt`、`qa/s2-b-hero-*.png`。**S2-C 及其它页面/卡片/TabBar 本轮未开始**。
>
> **第十七轮补充修复**：首页↔选座路由往返后 Hero/玻璃丢失（透明分支 `renderBackground()` 未解绑纹理单元 0 导致 feedback loop，plain-rect draw 被 WebGL 丢弃）；已在 `methods-render-background.ts` 透明分支清屏前解绑单元 0 修复（`VENDOR.md` §3.10 / `VENDOR-PATCH-S2B-ROUTE-RETURN.diff`，提交 `c3d570e`），记录见 `qa/s2-b-route-return-regression.txt`。
>
> **第十八轮更新（2026-12-15）**：**S2-C 完成** —— 首页第二张真实业务卡片 `.next-card.card`（“下一场”预约卡片）迁移为上游 `glass-shape` 透明液态玻璃（高透明 surfaceColor、lens 折射、blur/saturation/depth/chromatic、白色 rim highlight、内外阴影），显式 `independentBackdrop:false` 采样内部 Scene FBO；未选择「选择区域」（外层无稳定视觉表面、内部为动态列表/错误占位）。新增 owners `home:next-card:scene` / `home:next-card:glass`，Scene 顺序 Hero→quick-stats backdrop→next-card backdrop→quick-stats glass→next-card glass；`use-glass-scene-card.js` 支持完整 glass 参数（S2-A 默认不变）、组件 ref `$el`、条件卡片生命周期与双 owner 部分注册失败回滚清理。本轮未新增 vendor 补丁。实现记录见 `19-s2-c-home-glass-card-migration.md`，验收与截图见 `qa/s2-c-home-glass-card-tests.txt`、`qa/s2-c-*.png`。**S2-D / 其它页面 / TabBar 未开始**。
>
> **全局视觉更新（2026-12-15，Sunset Ivory 全站背景）**：新增全局 **Sunset Ivory（日落鱼肚白）** 暖白渐变背景体系 —— `global:sunset-ivory-background` owner（layer `scene`，seq=1，App/Stage 生命周期常驻，路由切换不注销/不重复注册），由 3 个现有 `plain-rect` 渐变元素组成（暖白底 `#F5F5F0` + 右上淡杏色 `#F2D9B8` 径向光晕 + 左下淡香槟金 `#E9C69D` 径向光晕），复用 S2-B gradient Shader，无新增纹理/FBO/vendor 补丁。`GlassStage.vue` 负责注册与尺寸更新、卸载前释放；`main.css` 提供同参数 Sunset Ivory CSS 回退并将 `.page` 提升至 Stage 之上（z2）；HomeView 对 quick-stats/next-card 设置 `includeBackdrop:false` 移除旧的扁平 `#f4f6f3` backdrop，让玻璃采样全局 Scene 背景。实现与验收见 `20-global-sunset-ivory-background.md`、`qa/sunset-ivory-background-tests.txt`、`qa/sunset-ivory-*.png`。**未迁移新卡片/页面，未开始 S3/TabBar 迁移**。

---

## 0. 一句话方案

**把上游 `renderer/` + `shaders/` 放进 Vue 工程（Vite 原生转译 `.ts`，仅对 `methods-wallpaper.ts` 打一处可审查的 patch），用一层 ~600 行的 Vue Adapter 替代 `context.tsx` + `context/*`；页面视觉按"先离屏 Canvas 纹理、后 renderer 自绘"的顺序逐步迁入 WebGL 场景，玻璃最终采样的是 renderer 自己绘制的纹理。**

---

## 1. 复用 / 修改 / 重写 三分法

### 1.1 可以原样复用（`methods-wallpaper.ts` 除 1 处 patch 外逐字节）

| 上游路径 | 文件数 | 行数 | 依据 |
|---|---|---|---|
| `src/components/liquid-glass/shaders/` | 12 | 3 252 | 纯 GLSL 字符串 + 纯数学，零 React/DOM import（`01` §13） |
| `src/components/liquid-glass/renderer/*.ts`（除 `index.ts` 首行 `'use client'`） | 43 | 11 600+ | 仅 `'use client'` 字符串；22 个 methods 包通过 `Object.assign` 合并（`index.ts:1153`）。**例外：`methods-wallpaper.ts` 需 1 处 patch，见 §1.2** |
| `renderer/types.ts` | 1 | 775 | 纯类型（运行时零输出） |
| `renderer/{spring,velocity-tracker,gl-utils,continuous-curve,continuous-mask,inner-shadow-cache,inner-shadow-mask,perf-monitor}.ts` | 8 | ~1 500 | 纯数学/工具 |
| `catalog/helpers-elements.ts`、`helpers-layout.ts`、`constants.ts`、`palettes.ts`、`types.ts` | 5 | ~1 100 | 纯工厂函数 + 常量（`01` §13.1） |

**vendor 判定标准**：文件中不出现 `react` / `next` 的**运行时** import，且不出现 JSX。`'use client'` 作为字符串保留（无副作用）。

### 1.2 必须修改（最小侵入；只对 `methods-wallpaper.ts` 打 patch）

| 需要的能力 | 上游现状 | 处理方式 | 侵入度 |
|---|---|---|---|
| **注入非 URL 的纹理源**（离屏 Canvas / ImageBitmap / 页面采集位图） | `loadWallpaper(src:string)` 内部 `new Image()` 加载后走 `:38-66` 的上传与状态更新（`methods-wallpaper.ts:29`） | **改 vendor（1 处 patch）**：把 `:38-66` 抽成模块级 `uploadWallpaper(r, source, w, h)`，原 `loadWallpaper` 变薄，新增 `loadWallpaperFromSource(source, w?, h?)`。**不采用原型外挂**（会复制 10 项状态，易漏且上游字段变更时静默失配）。完整对比见 `06` §3.3 | 中（约 35 行，其中 25 行为搬运） |
| **把 DOM 滚动同步给 renderer** | renderer 自持 `scrollY`，`setScrollY` 已公开（`methods-scroll.ts`） | Adapter 监听 `window.scroll` → `renderer.setScrollY(window.scrollY - canvasTop)` | 0 |
| **DPR 上限与画布尺寸** | `resize()` 内 `dpr = min(devicePixelRatio, 3)`，`dpr` 外部可写（`methods-wallpaper.ts:267-280`） | Adapter 在首次 `resize()` 前写 `renderer.dpr` | 0 |
| **CSS 尺寸来源** | 由 React `ResizeObserver` + `getBoundingClientRect()` 驱动（`context.tsx:118-131`） | Adapter 用同款 `ResizeObserver` | 0 |
| **`useSeparableBlur` 字段语义** | 已退化为 no-op，真正判据是 `shouldUseSeparableBlur()`（`methods-render-glass-backdrop.ts:37-65`） | 不在配置里使用该字段 | 0 |
| **`catalog` 的 `MutableRefObject` 类型** | `React.MutableRefObject<T\|null>`（11 处） | 只在需要复用 catalog 时改为 `{current:T\|null}`；P1/P2 阶段不引入 catalog | 低 |
| **TS 文件在 JS 工程中被 import** | — | Vite/esbuild 原生支持（`02` §8）；**不引入 tsconfig、不加类型检查** | 0 |

> **原则（第二轮修订）**：上游代码**尽量**保持逐字节不变；唯一的例外是纹理注入——它必须改动 `methods-wallpaper.ts` 的一处实现，因为"用原型外挂复制上传逻辑"属于未经验证的重复实现，正确性风险高于 patch 成本。所有 patch 必须记入 `vendor/VENDOR.md` 的 `git diff`，升级上游时按 patch 重放。

### 1.3 必须重新实现（宿主层，无法复用）

| 上游文件 | 行数 | 重写理由 | Vue 侧对应物 |
|---|---|---|---|
| `context.tsx` | 348 | React 组件 + 5 个 `useEffect` + JSX canvas | `components/LiquidGlassSurface.vue` + `adapter/useLiquidGlassCanvas.js` |
| `context/pointer-handlers.ts` | 512 | `useCallback` + `React.PointerEvent` + `MutableRefObject` | `adapter/glassPointer.js`（纯函数 + 事件委托） |
| `context/velocity.ts` | 64 | 仅 `localPos` 依赖 `React.PointerEvent` 类型 | 可直接改类型后用；或内联 3 行 |
| `context/use-renderer-prop-sync.ts` | 227 | 11 个独立 `useEffect` | `watch()` 集合 |
| `context/debug-overlay.ts` + 6 个 `*.tsx` 覆盖层 | ~1 500 | React 组件 + Canvas2D 调试绘制 | **P0–P2 全部不移植**（调试用，非功能） |
| `catalog/index.ts` + 18 个 `build-*.ts` | ~3 000 | 属于上游 demo 的信息架构（18 个演示页） | 只把 `build-bottom-tabs.ts` 的**参数**抄成常量，不引入代码 |
| `perf-monitor-overlay.tsx` 等 | ~1 100 | React 组件 | 不移植（保留 `renderer.perfMonitor` 数据源） |

---

## 2. 目录规划

```
miniapp/
├── src/
│   ├── liquid-glass/                       # 新增：技术层
│   │   ├── vendor/                         # ← 上游代码 + 1 处已记录 patch
│   │   │   ├── LICENSE                     # AGPL-3.0（必须保留）
│   │   │   ├── shaders/                    # 12 个文件（逐字节）
│   │   │   ├── renderer/                   # 44 个文件（methods-wallpaper.ts 有 patch）
│   │   │   └── VENDOR.md                   # 来源 commit / patch diff / 同步方法
│   │   ├── adapter/
│   │   │   ├── render-context.js           # 单例 + provide/inject 键
│   │   │   ├── use-liquid-glass-canvas.js  # 生命周期（init/resize/dispose）
│   │   │   ├── use-glass-elements.js       # 注册表 → setElements
│   │   │   ├── glass-pointer.js            # 指针手势（移植 pointer-handlers）
│   │   │   ├── wallpaper-source.js         # 纹理源：调用 loadWallpaperFromSource（不再外挂原型）
│   │   │   └── scene-texture.js            # 页面内容 → 纹理（见 §5，P2 起才用）
│   │   ├── presets/
│   │   │   ├── tabbar.js                   # 底栏几何/参数（抄 build-bottom-tabs 常量）
│   │   │   ├── card.js                     # 卡片/浮层通用参数
│   │   │   └── p0-elements.js              # P0 实验最小元素（见 06 §4）
│   │   └── components/
│   │       ├── LiquidGlassSurface.vue      # <canvas> 容器（可选 overlay 槽）
│   │       ├── LiquidGlassLabCanvas.vue    # P0 实验容器
│   │       └── LiquidGlassTabBar.vue       # 阶段 P1 产物
│   ├── components/ …                       # 现有组件不动
│   └── views/ …                            # 现有页面逐步接入（+ GlassLabView.vue）
└── migration-docs/                         # 本文档集
```

`vendor/` 的 44+12 个文件可以直接从审计副本复制：

```
.audit-upstream/liquid-glass-webgl-main/src/components/liquid-glass/{renderer,shaders}/
```

---

## 3. Vue Adapter 的职责（与上游一一对应）

| 上游职责 | 上游实现 | Vue Adapter | 关键差异 |
|---|---|---|---|
| 创建 / 销毁 renderer | `useEffect(...,[wallpaperSrc])`（`context.tsx:97-200`） | `onMounted/onBeforeUnmount` + `ResizeObserver` | 依赖数组改为显式 `watch` |
| 画布尺寸 | `getBoundingClientRect()` → `style.width/height` → `renderer.resize()` | 同款，抽到 `useLiquidGlassCanvas` | 无 |
| 壁纸加载 | `renderer.loadWallpaper(src).then(...)` + `onReady` | 同款 + `loadWallpaperFromSource()` 分支（§5.4） | 新增纹理源 |
| 元素列表推送 | `useEffect(()=>{ r.setElements(elements) },[elements])`（`context.tsx:262`） | `watch(() => elements, ...)`，`deep:false`（依赖数组引用替换） | **必须换新数组引用**，否则 `setButtons` 的 diff 不触发 |
| 内容高度 | `setContentHeight`（`context.tsx:267`） | 同款 | 仅自管滚动时需要 |
| 滚动重置 | `setScrollY(0)`（`context.tsx:274`） | `onBeforeRouteLeave` 或 `watch(route)` | 无 |
| toggle 目标 | `toggleTargets` effect（`context.tsx:283`） | `watch(targets)`，跳过 `draggingGroups` | 需移植 `draggingGroups`（或 P1 不用 toggle） |
| tab 目标 | `tabTargets` effect（`context.tsx:294`） | `watch` → `setTabSelected` | P1 必需 |
| 指针手势 | `useGestureHandlers`（512 行） | `glassPointer.js`：`pointerdown/move/up/cancel/leave` 事件委托到 canvas | 去掉 React 事件对象，直接读 `clientX/clientY` |
| prop 同步 | 11 个 `useEffect` | 1 个 `watchEffect` + 11 个 `watch` | 无 |
| 调试覆盖层 | 6 个组件 + rAF 循环 | **不移植**；需要时单独做 | 无 |

### 3.1 生命周期契约（Vue 侧必须先满足的 9 条）

1. `canvas` 与 `container` 必须在 `onMounted` 后可见（有非零尺寸），否则 `resize(0,0)` 会创建 0×0 FBO
2. `renderer.dpr` 必须在**首次** `resize()` 前赋值（`resize` 只在 `dpr<=0` 时写默认值，`methods-wallpaper.ts:271-276`）
3. `blurDownsample` / `blurTapCap` 必须在**首次** `resize()` 前赋值（FBO 尺寸在 `resizeFBOs` 里确定）
4. `setElements` 之后**不需要**额外调用 `setInteractiveValue`——`setButtons` 新建的 `ElementState` 里 `interactiveValue` 为 0（`methods-elements.ts:175`），但 `pressProgress` 是独立字段；只有 toggle / slider / tab 这类确实需要同步交互目标值的元素才调用 `setInteractiveValue`（P0 的按压按钮不需要）。
5. 元素 `id` 必须**跨帧稳定**（`buttonStates` / `elFboCache` / `fgTextures` 都以 id 为键）
6. 删除元素 = 从数组移除（渲染器会清 `buttonStates`/`fgTextures`/`elFboCache`），**不要**保留 id 复用给不同元素
7. `unmount` 必须调用 `dispose()`（156 行，释放约 20 类 FBO/program/texture；S8 起含 `dummyTex`）
8. 同一页面只允许**一个** `LiquidGlassSurface`（单 canvas 模型，`01` §0）
9. **场景内容变化必须显式处理 `backdropBlurCache` 失效**（P0 实测，`07` §6「P0 发现的缓存语义」）：
   - 非独立（`independentBackdrop:false`）且 `blurRadius >= 0.5` 的玻璃走场景模糊缓存，key 为 `scene_<id>_<radius>`，**不包含场景内容版本**（`methods-render-glass-backdrop.ts:394-430`）；
   - `setElements()` 改变非玻璃元素（颜色/文字/几何）后，缓存不会自动失效 → 玻璃仍显示旧背景；
   - Adapter 必须在场景变更后调用 `renderer.clearBackdropBlurCache()`，再 `requestRender()`；或对持续变化的场景设 `useBlurCache=false`；
   - 独立（`independentBackdrop:true`）玻璃走 `wallpaper_<radius>` 缓存，只在纹理替换 / resize 时失效（`loadWallpaperFromSource` 内部已清）。
   - 反例：`isBottomTabIndicator`、`isToggleKnob` 被 `shouldUseSeparableBlur()` 硬排除（`methods-render-glass-backdrop.ts:49`），永远走内联模糊，不涉及该缓存。

---

## 4. 玻璃元素的注册 / 更新 / 注销

### 4.1 注册表设计

```js
// adapter/use-glass-elements.js
export function useGlassElements(rendererRef, scope = 'global') {
  const items = shallowRef([])              // 必须是"换引用"式更新
  const interactions = new Map()            // id -> {onTap,onDrag,...}

  function register(config, handlers = {}) {
    const id = config.id ?? `lg-${scope}-${counter++}`
    const el = { ...config, id }
    items.value = [...items.value, el]      // 换引用 → 触发 watch
    if (Object.keys(handlers).length) interactions.set(id, handlers)
    return id
  }

  function update(id, patch) {
    items.value = items.value.map(e => e.id === id ? { ...e, ...patch } : e)
  }

  function unregister(id) {
    items.value = items.value.filter(e => e.id !== id)
    interactions.delete(id)
  }

  watch(items, (v) => rendererRef.value?.setElements(v), { flush: 'sync' })
  onBeforeUnmount(() => { items.value = []; interactions.clear() })

  return { items, interactions, register, update, unregister }
}
```

**更新语义（复用上游的三级 dirty 机制，不要自己造脏标记）**

| 变更类型 | 是否需要重建元素 | 上游行为 | 建议 |
|---|---|---|---|
| `rect.x/y`（位移/滚动） | 否 | elFboCache 的 `ex0/ey0Top` 检查自动 miss（`methods-elements.ts:29-40` 注释） | 直接 `update` |
| `cornerRadius / blurRadius / tintColor / refraction* / shadow / highlight` | 否 | `elementCacheSignature` 变化 → `markElementDirty`（`:207-215`） | 直接 `update` |
| `label / text.content / text.color / icon` | 否 | `fgDirtyIds` → 重光栅前景（`:105-160`） | 直接 `update` |
| `kind` 变化 | 是 | 无特殊处理 | 先 unregister 再 register |
| 元素增删 | 是 | id diff（`:82-167`） | 用 register/unregister |

> **反模式警告**：不要每次 `watch` 都重建整个数组引用以外的"深拷贝"，也不要给所有元素换新 id；否则每帧都是 cache miss（上游注释明确记录了"每次 state 变化把每个元素标脏导致 SDF 冻结"的历史 bug，`methods-elements.ts:96-104`）。

### 4.2 注销

- 页面级：`onBeforeUnmount` 里 `unregister` 全部本页元素；`LiquidGlassSurface` 若随页面销毁则 `dispose()`
- 全局底栏：常驻，不随路由注销（P1 架构）

---

## 5. 真实页面内容作为 WebGL 场景纹理（核心难点）

### 5.1 准确的能力边界（第二轮修正）

- **WebGL 无法在着色器里直接读取任意 HTML DOM 元素的实时像素**——没有这样的 API。
- 但可以通过 **DOM 采集**（`html2canvas` / `modern-screenshot` / SVG `foreignObject`）把页面渲染成位图后上传，从而**近似**实现实时折射（有延迟、有成本）。
- 也可以把页面视觉内容**迁移到 WebGL 场景**，让玻璃直接采样 renderer 自己绘制的纹理——无采集开销，是本项目的最终形态。
- 上游 renderer **没有任何 DOM 捕获能力**：`grep` 全目录没有 `html2canvas` / `foreignObject` / `toDataURL`，`loadWallpaper()` 只接受 URL（`methods-wallpaper.ts:29-64`）；canvas 模型是"自绘一切"（`index.ts:64-69`）。
- 因此"真实页面折射" = **向 renderer 提供纹理源**（新增能力）+ **逐步把页面视觉迁进场景**（架构演进），而不是"读取 DOM"。

### 5.2 三种纹理来源（A / B / C）

| 分类 | 含义 | 可行性 | 成本 | 架构地位 |
|---|---|---|---|---|
| **A 图片 / Canvas 测试纹理** | 离屏 Canvas 或图片作为 `wallpaperTexture` | ✅ 已有实现路径 | 极低 | P0 验证手段 |
| **B DOM 页面采集** | 截图后上传，可定时刷新 | ⚠️ 可行，但有延迟与跨域代价 | 中（15–80 ms/次） | **可选过渡，不作为最终架构的必要依赖** |
| **C WebGL 自绘场景** | `plain-rect` / `progressive-blur` / `text` / 渐变纹理由 renderer 绘制，玻璃采样场景 FBO | ✅ 架构最干净 | 零采集开销 | **最终目标** |

> 采样路径在源码里是显式分支：`independentBackdrop:true` → `uWallpaperSampler` + `coverUv`（`element-utils.ts:184-207`）；否则 → `uBackdrop = curTex` + `sceneUv`（`element-pass:65`、`element-utils.ts:127-129`）。P0 必须两条都测（`06` §4.3）。

### 5.3 实现手段对照（第一轮的 T1–T4 表述并入此表）

| 手段 | 实现 | 归类 | 成本 | 适用阶段 |
|---|---|---|---|---|
| **离屏背景** | 页面背景（渐变/图片）用 Canvas2D 画一次 → 注入纹理；`independentBackdrop:true` 采样它 | A | <5 ms 一次 | **P1 首选** |
| **场景自绘** | renderer 的 `plain-rect` / `progressive-blur` / `text` 画页面视觉，玻璃采样场景 | **C** | 0 采集 | P0 起验证，P2+ 主用 |
| **路由级快照** | `modern-screenshot` 截 `.app-shell` → 注入；滚动时背景是冻结图 | B | 15–80 ms/次 | 可选，仅当必须折射"含 DOM 文字的背景"时 |
| **每帧捕获** | 每帧截图 | B（极端） | 10–30 ms/帧 | **排除** |

> **结论**：不存在"每帧真实 DOM 折射"的可行做法；但"DOM 采集 + 定时刷新"是可用的过渡手段，而**最终形态是 C（自绘场景）**，不依赖任何采集。

### 5.4 注入 API（第二轮修订：最小修改 vendor，不采用原型外挂）

方案对比（完整分析见 `06` §3.3）：

| 方案 | 做法 | 改动面 | 状态更新完整性 | 结论 |
|---|---|---|---|---|
| M1 | 改 `loadWallpaper` 签名接受 `string \| TexImageSource` | ~10 行 | 完整 | 备选 |
| **M2** | 抽出模块级 `uploadWallpaper(r, source, w, h)` + 新增 `loadWallpaperFromSource(source, w?, h?)` | ~35 行（25 行搬运） | **完整（单一实现）** | **推荐** |
| M3 | `Object.assign` 原型外挂 `setWallpaperImage()` | 0 改动，~40 行新增 | 靠复制，10 项状态易漏 | 不推荐（仅应急） |
| M4 | Adapter 直接改 renderer 字段 | 0 改动 | 靠外部复述状态 | 不推荐 |

M2 的接口语义（设计，不实现）：

```ts
loadWallpaper(src: string): Promise<void>                    // 原样保留
loadWallpaperFromSource(source: TexImageSource, w?, h?): void // 新增：同步上传，内部已 requestRender
```

**必须同时更新的 10 项状态**（`methods-wallpaper.ts:38-66`）：旧纹理释放 → `UNPACK_FLIP_Y_WEBGL=false` → `texImage2D`（6 参数重载，接受 Canvas/ImageBitmap/ImageData）→ POT/NPOT 过滤分支 → `wallpaperTexture` / `wallpaperSize` / `wallpaperReady` → `clearBackdropBlurCache()` → `wallpaperVersion++` → `markAllDirty()` → `requestRender()`。漏任一项的后果见 `06` §3.1。

**调用职责（第三轮 S0 修订）**：
- `loadWallpaperFromSource()` 内部负责全部状态更新**并调用 `requestRender()`**；调用方只调用一次，**不得再补调 `requestRender()`**
- 上传前必须校验源的有效宽高，`width > 0 && height > 0` 才继续；否则抛错且不修改任何现有状态（不能先删旧纹理再发现源无效）
- A / B / C 的通道关系见 `06` §1.1：A、B 走本注入接口；**C 不经本接口**，玻璃直接采样 renderer 自绘场景 FBO

### 5.5 如何逐步减少 DOM 采集依赖

| 阶段 | 纹理来源 | DOM 角色 | 采集频率 |
|---|---|---|---|
| P0 | A（离屏 Canvas 测试图案） | 仅 canvas，无业务 DOM | **0（无采集）** |
| P1 | A（离屏渐变） | 完整 DOM，玻璃只覆盖固定层 | 0 |
| P2 | A + C（卡片背景 `plain-rect` 自绘） | 文字/输入在 DOM，叠在 canvas 上 | 0 |
| P3 | C 为主 | 只剩交互控件与语义标签 | 0 |
| P4 | C | DOM 仅承载 a11y/表单 | 0 |

**两个具体动作**：
1. 把页面里的"大面积视觉"（hero 渐变、卡片底色、分隔线）从 CSS 迁到 renderer 的 `plain-rect` / `progressive-blur`（这两个 kind 的上游实现不依赖任何 DOM，`methods-render-nonglass-plain-rect.ts`）
2. 把 `backdrop-filter` 的 7 处（`02` §9.1）逐个换成玻璃元素；每换一处就删一段 CSS，形成"可回滚"的清单

> 注：B（DOM 采集）在任何阶段都**不是必需项**——只有当某块内容短期无法用 renderer 重绘、又必须被折射时，才临时启用。

---

## 6. 让多个玻璃元素共用 Renderer

上游模型天然支持：**一个 canvas + 一个数组 + 数组顺序即 z 序**（`01` §8）。

### 6.1 单例作用域

> **第八轮修订提示**：下面"全屏 `<LiquidGlassSurface>`（`inset:0`）"的示意保留作第一轮记录；实际统一舞台设计以 `10-p1-3-global-glass-stage-architecture.md` §4/§6 为准——**最大 460px 居中、不跨桌面全视口（已确认决策 1）**，且有 `alpha:false` 不透明与"DOM 文字/固定层遮挡"待决策（`10` §6.4）。单例仍成立，但由 `GlassRendererHost` + 中央元素注册表实现，组件只注册/注销自己的元素，不直接持有 Renderer。

```js
// adapter/render-context.js
export const GLASS_KEY = Symbol('liquid-glass')
export function provideGlass(renderer) { provide(GLASS_KEY, renderer) }
export function useGlass() { return inject(GLASS_KEY, null) }
```

- **应用级唯一**：`App.vue` 挂一个全屏 `<LiquidGlassSurface>`（`position:fixed; inset:0; pointer-events:none; z-index` 选定档位），`provide` 给所有后代
- 页面通过 `inject` 拿 renderer，用 `useGlassElements` 注册自己的玻璃元素
- 路由切换：`onBeforeRouteLeave` 注销本页 scope；`router.afterEach` 可做兜底清理

### 6.2 z 序与现有层级的映射

现有 z-index（`02` §5）：`TopBar 20 < 公告 60 < BookBar 90 < TabBar 100 < sheet 150 < dialog 160 < toast 200`

| 玻璃元素 | 建议 canvas 层 | 理由 |
|---|---|---|
| TabBar 玻璃 | **canvas `z-index: 99`；DOM `.tabbar` 保持 `z-index: 100`**（canvas `pointer-events:none`，位于 DOM 底栏正下方，图标/文字/点击仍由 DOM 承担） | 保持弹窗/Toast 仍在玻璃之上；避免 canvas 盖住 DOM 文字与点击 |
| 卡片玻璃 | `z-index: 1`（页面内，用**每页一个 canvas** 或一个 canvas + 高 z-index 但元素只在页面范围内） | 避免与固定层冲突 |
| 弹窗玻璃 | `z-index: 155`（sheet 150 之上、dialog 160 之下按需） | 弹窗玻璃需压住底层玻璃 |

> **层级定义（第五轮统一）**：底栏玻璃 canvas 固定为 **99**，DOM 底栏 **100**；本文其他章节若出现"canvas 与 TabBar 同层 100"的旧表述，一律以本节为准（已于第五轮修正）。

> **结论**：P1 阶段用"**单 canvas + 固定层玻璃**"最稳；P2 引入页面内卡片玻璃时，要么给每页一个 canvas（独立 renderer，成本是重建 19 program ≈ 30–60 ms，可接受），要么把单 canvas 提到 `position:fixed` 并把页面滚动同步给 `setScrollY`（复杂但统一）。

### 6.3 多元素共用的三条纪律

1. **id 全局唯一**：不同页面的元素加 scope 前缀（`home.hero-card`、`checkin.result`）
2. **groupId 全局唯一**：`toggleStates` 以 groupId 为键且**永不清除**（`01` §7），复用了 `'tabs3'` 这类名字会串状态
3. **单帧内元素数控制在 ~30 以内**：上游 `CULL_MARGIN=120` + 逐元素 ping-pong blit，元素越多全屏拷贝越多；`perfMonitor` 可直接观测

---

## 7. 渐进式迁移阶段

### P0 · 独立运行验证（✅ 已完成，2026-12-14）

> P0 的唯一目标：证明原版 Renderer 能脱离 React，在现有 Vue 3 + Vite 项目中独立初始化、运行、绘制、销毁。
> **不涉及**业务页面、底栏、按钮/弹窗组件、DOM 截图、座位图迁移。
> **实际结果：全部通过。** 验收记录与证据见 `07-p0-acceptance-record.md`；QA 截图在 `migration-docs/qa/`。

| 步骤 | 内容 | 结果 |
|---|---|---|
| 1 | 复制 `vendor/`（renderer + shaders + LICENSE + VENDOR.md） | ✅ 65 文件，与上游逐字节一致 |
| 2 | patch `methods-wallpaper.ts`：抽出 `uploadWallpaper` + 新增 `loadWallpaperFromSource` | ✅ 仅 1 文件 diff（+S8 dispose 补丁） |
| 3 | 新建 `/liquid-glass-lab` 路由（`hideTab`）+ 空 canvas + `renderer-host.js` | ✅ 19/19 Program，WebGL 1.0，16 个纹理单元 |
| 4 | `test-pattern.js` 离屏图案（色块/网格/文字/四角标）→ 注入纹理 | ✅ 方向正确、不透明、2 Hz 更新生效 |
| 5 | 1 个玻璃 `button`（A1 壁纸采样）+ 3 个非玻璃元素（A2 场景采样） | ✅ A1/A2 均通过，场景改色可传播进玻璃 |
| 6 | 指针按压 + 切换采样路径 + 泄漏检测 | ✅ 8 条验收全过（`07` §9） |

**P0 失败判据**：shader 链接失败（sampler 超限）、`GL_INVALID_OPERATION`、WebGL1 不可用 → 立即触发 `05` R-02/R-05 的降级决策。

### P1 · 底部导航玻璃化（1–2 天，收益最直观）

> **状态（第九轮）**：P1-1（静态玻璃底栏）与 P1-2（路由联动）**已完成并验收**（`qa/p1-1-*`、`qa/p1-2-*`）；P1-3 架构审计与决策收尾**已完成**（`10-p1-3-global-glass-stage-architecture.md`，D1–D5）；**S1 尚未开始**。下方原始规划保留；其中"新建 LiquidGlassTabBar.vue"已由实际实现（`TabBar.vue` + `GlassTabBarCanvas.vue` + `use-glass-tabbar.js`）替代；最终统一舞台路线以 `10` 为准（当前底栏小 Canvas 为过渡实现）。

- 新建 `LiquidGlassTabBar.vue`：canvas 层 + 透明化后的 `.tabbar`
- 元素构成（照抄上游 `build-bottom-tabs.ts` 的参数，`01` §10 与 catalog 审计）：
  - `tabsbar-container`：glass-shape，`w=TABS_W, h=64dp, r=32dp`，refraction `24/-24`，blur `8dp`，`surfaceColor=palette.tabsContainer`，`independentBackdrop=true`
  - `tabsbar-tab-0..2`：text + icon（`fontSizePx 12`，icon `24/28`，`isBottomTabContent`）
  - `tabsbar-indicator`：glass-shape，`w=tabW, h=56dp, r=28dp`，refraction `10/-14`，blur `0`，`chromaticAberration=true`，`isBottomTabIndicator{dragWidth:tabW,...}`
- 交互：`route.name` → `setTabSelected('tabsbar', index, 3)`；拖拽手势可选（P1 可先只做点击）
- 点击归属：canvas `pointer-events:none`，DOM `router-link` 继续接管点击 → 零手势代码

**验收**：3 个 tab 切换时指示器弹簧滑动 ≤ 400 ms 收敛；静止时 `needsRedraw=false`（用 `perfMonitor` 或手动打点确认**没有**每帧重绘）；`backdrop-filter` 从 `.tabbar` 删除后视觉不退化。

### P2 · 单卡片玻璃（2–3 天）

- 目标页：`CheckInView`（单卡、纯色背景）+ `DetailView`（渐变券面）
- 做法：玻璃背景由 canvas 画；文字/按钮仍由 DOM 渲染并叠在 canvas 上层（`position:relative; z-index`）
- 需要新增：`scene-texture.js` 的离屏背景实现（把 `.page` 的背景色/渐变画到离屏 canvas，属 A 类）

**验收**：卡片边缘折射可见（用 1px 网格背景对比）；滚动时玻璃不错位（P2 用 fixed canvas + `setScrollY` 同步）；`detail` 渐变券面上的玻璃亮度与 CSS 基线差异可量化（截图对比）。

### P3 · HomeView 玻璃（2–3 天）

- hero 渐变改为离屏 canvas 生成 → 纹理源
- `.quick-stats` 卡玻璃化（负 margin 叠 hero 的位置，正好体现折射）
- 处理 `NoticeBar` 26s 动画：要么暂停动画，要么让 canvas 以 30fps 限频重绘

### P4 · 评估剩余页面

`BookView`（座位网格）/`MineView`（3 弹层）/`BottomSheet` 玻璃。**先决策**：是否值得为 798 行页面引入 canvas 自绘；若不值得，保持 CSS `backdrop-filter`。

---

## 8. 每阶段的回滚策略

1. 所有玻璃接入点都通过**一个开关**控制：`src/liquid-glass/adapter/feature-flag.js` 读取 `localStorage` / `import.meta.env`，关闭时 `<LiquidGlassSurface>` 直接 `v-if="false"`，页面回到纯 CSS
2. 每个被替换的 CSS 块保留为注释 + `/* glass-migrated: tabsbar */` 标记，便于逐块回退
3. `vendor/` 目录外的改动全部集中在 `src/liquid-glass/` 与业务页面的 `<LiquidGlass…>` 标签，`git revert` 粒度清晰

---

## 9. 依赖与构建

| 项 | 结论 |
|---|---|
| 新增运行时依赖 | **P0–P3 全部为 0**（renderer 全部手写，无 three.js/gl-matrix；P0 用离屏 Canvas 生成图案，不需要截图库） |
| 构建 | 不改 `vite.config.js` 的 `base/define/proxy`；`.ts` 由 Vite 原生转译 |
| TypeScript | **不引入**（不加 tsconfig、不加 `vue-tsc`）；`.ts` 文件仅作源码载体 |
| 打包体积 | vendor 约 25 k 行 TS → 压缩后预计 120–180 KB（gzip 后 ~40 KB），与现有 `dist/assets/index-*.js` 同量级 |

> 若后续发现 esbuild 对某语法（如 `enum` 跨文件）处理异常，降级方案是：用 `esbuild --loader=ts` 预编译成 `.js` 一次性转换，之后只维护 `.js`。**待验证 V-13**。

---

## 10. 与仓库中既有移植副本的关系

`server` 仓库 HEAD 里已存在 `miniapp-new/src/components/liquid-glass-webgl/`（**122 个文件**，与上游同名同结构，仅多出 `// @ts-nocheck`），那是**完整 React 副本**塞进了一个 React（`.tsx`）项目 `miniapp-new`，工作区当前已删除（`git status` 显示 147 项 `D`）。

结论：
- 它可以作为**上游版本的镜像参考**（比如不联网时对照文件）
- **不要**把它复制进 Vue 的 `miniapp`——它是 React 组件 + Next 指令，直接 import 会把 React 19 拖进 Vue 工程
- 本方案的 `vendor/` 与它同源，但只取 `renderer/` + `shaders/`，不含 `context/` + `catalog.tsx` + 覆盖层

---

## 11. 工作量与优先级

| 阶段 | 内容 | 估算 | 视觉收益 | 技术风险 |
|---|---|---|---|---|
| P0 | vendor + 最小 canvas + 纹理注入 | 0.5–1 天 | 无（验证） | 中（shader 链接/sampler） |
| P1 | 底栏玻璃 + 指示器 | 1–2 天 | **极高**（最显眼） | 低 |
| P2 | 单卡片玻璃 + 滚动同步 | 2–3 天 | 高 | 中（对齐/滚动） |
| P3 | Home hero + stats 卡 | 2–3 天 | 高 | 中 |
| P4 | 复杂页面评估 | 视决策 | 中 | 高 |

累计到 P2 约 **4–6 个工作日**可交付"真实折射 + 底栏 + 卡片"的可演示版本。

---

## 12. 待验证项（本方案依赖但尚未证实的假设）

| 编号 | 假设 | 验证方式 |
|---|---|---|
| V-13 | Vite 7 + esbuild 能直接转译上游 `.ts`（含 `declare module` 增强、`export type` 重导出） | P0 步骤 1–2 |
| V-14 | 目标设备 `MAX_TEXTURE_IMAGE_UNITS >= 16` | P0 步骤 3 `gl.getParameter` |
| V-15 | 单 canvas 全屏 + `pointer-events:none` 不影响现有 `router-link`/滚动 | P1 真机 |
| V-16 | fixed canvas 与 `.app-shell` 460px 居中的像素级对齐 | P1 截图比对 |
| V-17 | 离屏 Canvas2D 渐变纹理与 CSS 渐变的色差可接受 | P2 截图比对 |
| V-18 | **AGPL-3.0 义务的实际范围**：需按"代码整合方式（整入 / 独立进程 / 动态加载）+ 分发方式 + 是否构成网络服务"逐项评估，不能一概而论 | 法务/项目负责人评估，见 `05` R-01 |
| V-19 | `loadWallpaperFromSource` patch 的最终 diff（S2 落地后定稿） | P0 步骤 2 |
| V-20 | 512² Canvas 的 `texImage2D` 单次耗时（决定动画背景可用频率） | P0 步骤 4 |

## S3 · 2026-12-16

S3 已迁入全局 Stage。生产 Tab 路由统一使用单 Canvas、Context、Renderer 和 Host，P0 Lab 独立保留。详见 [S3 迁移记录](20-s3-tabbar-global-stage-migration.md)。S4 未开始。
