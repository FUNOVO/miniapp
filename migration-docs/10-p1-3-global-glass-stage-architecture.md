# 10 · P1-3 全局 Glass Stage 架构审计与迁移方案

> 第八轮交付审计（基线 `5e02e4f`）；**第九轮完成架构决策收尾（D1–D5）与实施路线修订（基线 `f75e275`）**。两轮均**只改文档，不写源码**；任何业务源码、Renderer、Shader、P1-1/P1-2 实现均未修改。
> 当前状态：**P1-3 决策收尾完成；S1 尚未开始**（本轮不进入 S1、不迁移页面背景）。前序文档：`01`–`09`、`qa/`。
>
> **证据标签**（全文结论均带标签）：
> - `[已验证-P0]`：P0 实验页实测（`07`）
> - `[已验证-P1]`：P1-1 / P1-2 验收实测（`qa/p1-1-*`、`qa/p1-2-*`）
> - `[源码确认]`：当前分支源码直接读到
> - `[源码推导]`：由源码结构与数值推算，未运行验证
> - `[待实现验证]`：需落地后实测
> - `[待真机验证]`：需 iOS/Android 真机
> - `[已决策-第九轮]`：本轮确认的架构方向（见 §0）
>
> 已确认的四项架构决策（**不再询问、不改变**）：① 舞台最大 460px、桌面居中、不跨全视口；② 原生 window 滚动 + `setScrollY/setContentHeight`；③ P1/P2 保留 DOM 文字/图标/交互在 canvas 之上；④ 不全局无条件关闭 `useBlurCache`，动态场景优先关缓存、静态允许缓存、场景变化由 Stage 统一失效，且不因指示器自身移动清全量缓存。

---

## 0. 正式架构决策（D1–D5，第九轮确认）

> 本节为第九轮新增，是进入 S1 前的正式决策记录。以下方向**不再反复讨论**；仍未验证的事项保留在 §13，不因"已决策"而消失。

### D1 · 最终渲染架构 `[已决策-第九轮]`

- 全应用 **单 Canvas**、**单 WebGL Context**、**单 Renderer**、**单 `GlassRendererHost`**；
- **统一元素注册表**管理所有 WebGL 元素；
- **统一 Scene FBO**：玻璃元素直接采样 renderer 内部 Scene FBO；
- **不依赖 DOM 截图**作为最终场景纹理来源（B 路径仅历史讨论，不是本路线依赖）；
- **不再把每个玻璃组件设计为独立 Canvas**（P1-1/P1-2 的底栏小 Canvas 是已完成的历史阶段，属于迁移对象，不是新组件的模板）。

> 注：D1 描述**最终目标**。为支持渐进迁移与可回滚，S1 阶段允许旧底栏 Canvas 按 §8.1 的兼容策略暂存（明确标注为过渡，不是最终架构）。

### D2 · 风险接受原则 `[已决策-第九轮]`

接受全局 Stage 带来的合理工程风险：页面内容迁入 Scene 的工作量、DOM/Canvas 层级协调成本、滚动同步与坐标转换复杂度、全局 Renderer 资源管理复杂度、iOS 显存与性能不确定性、页面视觉还原与局部兼容问题。

**风险接受 ≠ 跳过验证**：保留分阶段实施、验收与回滚机制；不要求在设计阶段消除所有潜在风险，但每个风险必须有明确验证项或阶段门（见 §11、§12、§15）。

### D3 · F-4 遮挡问题的处理方向 `[已决策-第九轮]`

- **最终方向：F4-B 家族**——把**参与玻璃折射的页面视觉内容**逐步绘制到 Scene（背景、卡片、色块、面板、固定条底色等）；DOM 文字、图标、交互**可以继续保留在 Canvas 上层**。
- **不要求第一阶段就把所有文字/图标迁入 WebGL**；S1–S3 只迁主要视觉表面，文字/图标迁移属于可选的 S4。
- **F4-C（过渡期双 Canvas）不是最终架构**：只允许在 S1（或必要时 S2 早期）作为兼容过渡；必须写明退出条件，不得让新组件沿用独立 Canvas 模式。
- F4-A（改页面滚动容器/裁剪，与已确认决策 2 冲突）与 F4-D（clip-path，不推荐）不采用。
- **必须明确"DOM 内容不会参与折射"**：见 §6.4.3 清单，避免对"真实内容折射"作错误承诺。
- F4-B 在 S1–S3 无阻断性技术障碍；剩余待验证点为"DOM 文字位于 Canvas 上层时，固定玻璃区域与滚动 DOM 文字的视觉关系"（见 §6.4.4），需在 S1/S2 原型中截图验证，但**不因此改变 F4-B 方向或把 F4-C 定义为最终架构**。

### D4 · Renderer 生命周期与 toggle 状态 `[已决策-第九轮]`

全局 Stage 常驻后 Renderer 不随 TabBar 隐藏而销毁，必须处理 `toggleStates` 残留、hideTab 重显首帧状态、多组件共享隔离与注销清理。**方向（第九轮确认）**：

- 设计**最小化的状态清理接口**（具体 API 名称与实现方式在实施前确认，见 §9.4.4）；
- **不直接清空整个 Renderer 的 `toggleStates`**；
- **不影响其他仍注册的玻璃组件**；
- **保留 P1-2 已验证的首次路由落位行为**（从 hideTab 返回非首页时不播放 0→index 动画）；
- 组件注销（unregister）时可释放/归还其 toggle group；是否需要 vendor 最小 patch 由接口设计评审决定，若 patch 必须登记到 `vendor/VENDOR.md`。

### D5 · R-26 缓存问题 `[已决策-第九轮]`

**保留 R-26（多元素场景下滚动状态/元素更新/backdrop blur cache 的旧场景命中风险）**。本轮不修代码，但必须满足：

- 明确**最小复现**（见 §8.5.5）；
- 明确**如何区分缓存命中与场景更新**、**如何验证第二个玻璃元素是否采样到旧场景**；
- 明确**哪些场景可用缓存、哪些应关闭缓存**；
- 明确 **Stage 如何统一管理缓存失效**；
- **不得把"关闭全部 blur cache"当作未经验证的最终解决方案**；S3 前必须完成复现与验证（阶段门，见 §8.5.6）。

### 0.1 最终目标架构 vs 过渡实施方案

| 维度 | 最终目标（D1） | 过渡实施方案（S1 期间） |
|---|---|---|
| Canvas / Context / Renderer | 全应用各 1 个 | Stage 新建 1 套；旧底栏小 Canvas **暂存**（兼容策略见 §8.1），S3 前迁移/移除 |
| 元素注册 | 全部经中央注册表 | Stage 注册表先行；旧底栏仍用自身实现（不接入注册表） |
| 场景内容 | 页面主要视觉表面进入 Scene；文字/图标可选（S4） | **本阶段不迁移任何页面内容**；场景底图为现有合成渐变/背景色 |
| 遮挡处理（F-4） | F4-B：表面入 Scene、DOM 文字在上层；已知不参与折射清单 | 不改变页面层级与背景；不启用会遮挡页面的全屏视觉输出 |
| 玻璃采样 | Scene FBO | 旧底栏保持现有 A 路径；Stage 仅作基础设施与调试元素验证（不出业务视觉） |
| 缓存管理 | Stage 统一；按 R-26 策略 | Host 提供统一入口但不启用页面级别缓存策略 |
| 完成标志 | S1→S4 全部门通过 | S1 门通过后进入 S2；S3 前解决 R-26 与 TabBar 迁移 |

---

## 1. 执行摘要

**结论：把当前 vendor Renderer 升级为应用级单例是可行的（无需改 Shader、无需改渲染核心），但当前 `useGlassTabBar()` 不是单例，必须拆成"全局 Host + 特性 Adapter + 中央元素注册表"；同时存在 4 个必须先决策/验证的硬约束，否则舞台迁移会返工。**

### 1.1 关键发现（按影响排序）

| 编号 | 发现 | 证据 | 影响 |
|---|---|---|---|
| **F-1** | Renderer 可以承载多组件：元素是扁平数组，状态按 `id`/`groupId` 索引；**但 `setElements()` 整表替换**，且没有公开的 toggle 组清理 API（全源码无 `toggleStates.delete/clear`） | `[源码确认]` `methods-elements.ts:76-81,156-166`；`index.ts:98` | 必须由中央注册表合并提交；移除组件后 toggle 组会残留（内存小，但重挂载会继承旧 fraction） |
| **F-2** | Renderer 本身**没有** `webglcontextlost` 监听，也不做自动恢复；`dispose()` 释放 GPU 资源并停 rAF，但不重置 `toggleStates/buttonConfigs` 等 JS 字段（对象被丢弃即可） | `[源码确认]` 全 vendor grep 无 `webglcontextlost`；`methods-dispose.ts:16-155` | context lost 与失败回退必须由 Host 统一负责（P1-1 已在组件层实现，需上移） |
| **F-3** | **`alpha:false` 决定 canvas 永远不透明**；`render()` 在既无 wallpaper 又无 backgroundColor 时直接返回 | `[源码确认]` `index.ts:970-972`；`methods-render.ts:78-81` | 全局舞台只能是"视觉底层"或"覆盖全页"；不能半透明叠加在 DOM 上。若放底层，页面所有不透明背景与卡片会遮挡它 |
| **F-4** | **单 canvas 底部舞台 + 顶层 DOM 文字 + 原生 window 滚动三者存在遮挡矛盾**：DOM 文字在 `z>0` 的页面层里会随滚动穿过固定底栏区域，画在 canvas 玻璃之上；而 canvas 又不能透明或置于 DOM 之上（不透明） | `[源码确认]` `App.vue:10-14`；`main.css:72-81,93-99`；`index.ts:970-972`；`[源码推导]` | **第九轮已定方向：F4-B 家族（§0 D3 / §6.4）**：页面主要视觉表面逐步入 Scene，DOM 文字/图标留在上层且不参与折射；F4-C 仅允许过渡，不是最终架构 |
| **F-5** | 多个全局开关只属于 Renderer：`scrollY / useBlurCache / useKawaseBlur / blurDownsample / quickToggles / backgroundColor / dpr / backdropBlurCacheMax(64)`；`setBackgroundColor` 非空会让所有 `independent` 失效 | `[源码确认]` `methods-scroll.ts:23-87,89-112`；`methods-render-glass-transform.ts:294-295`；`index.ts:280-354,442-452,519,529` | 这些状态不能让组件各自设置，必须由 Host/Stage 独占 |
| **F-6** | 场景模糊缓存 `scene_<id>_<qRadius>_<type>` 的滚动判断按**每个元素调用时**更新 `_lastBlurCacheScrollY`：同帧第一个场景元素看到"正在滚动"→不走缓存并更新；第二个元素看到相等→可能命中旧缓存 | `[源码确认]` `methods-render-glass-backdrop.ts:419-420` + `:392-460`；`[源码推导]` | 多块场景玻璃 + 原生滚动时可能出现"第一块正确、其余块显示旧模糊背景"；需实测并决定是否打最小 patch 或在滚动期切策略，见 §8.5 |
| **F-7** | 每帧 blur cache miss 全局节流 `blurCacheMissesPerFrame = 1`（跨所有元素） | `[源码确认]` `index.ts:529`；`methods-render-glass-backdrop.ts:232-235,441-444,545-548` | 多玻璃同屏、缓存冷启动时，一帧只有 1 个元素能完成模糊，其余帧退化为不模糊；P2 多卡片需评估 |
| **F-8** | `resize()` 是全局操作：尺寸变化时删除并重建全部持久 FBO（约 17–19 个）+ 清 `elFboCache` + 清 blur cache + `markAllDirty` + `requestRender`；`dpr` 若未在首次 resize 前设置则默认 `min(devicePixelRatio,3)` | `[源码确认]` `methods-wallpaper.ts:319-358`；`methods-fbo.ts:96-246`；`[源码推导]` 数量 | 460×800、DPR2 时仅常驻 FBO 显存约 65.6 MiB；地址栏伸缩/横竖屏会触发整批重建，需要策略 |
| **F-9** | 单例下 `hideTab` 卸载不再销毁 Renderer → `toggleStates['tabbar']` 残留；重返非首页时首次 `setTabSelected(index)` 会从旧 fraction **动画**过去，破坏 P1-2 的"直接落位" | `[源码确认]` `methods-tabs.ts:47-54`；`methods-toggle.ts:54-104`；无清理 API；`[已验证-P1]` P1-2 依赖卸载重建才直接落位 | TabBar 迁移必须处理 toggle 组重置（最小 patch 或适配层方案），见 §9.4 |

### 1.2 总体判断

- **不需要推翻 P1-1 / P1-2**：它们是"特性级渲染"的完整阶段，外部行为（路由联动、首帧落位、失败回退、无泄漏）可直接作为迁移后的回归基线。
- **第九轮已确认 D1–D5（§0）**：最终单 Canvas/单 Context/单 Renderer/单 Host/注册表/Scene FBO；F-4 方向为 F4-B；toggle 状态最小清理接口；R-26 保留并在 S3 前门禁验证。
- **本轮不改任何代码，也不启动 S1**。S1 只做全局 Glass Stage 基础设施（见 §8.1、§15），不提前迁移页面内容、不提前实现 S2/S3。

---

## 2. 当前架构与问题

### 2.1 当前实现（P1-2 结束状态）

| 文件 | 职责 | 关键行 |
|---|---|---|
| `src/components/TabBar.vue` | DOM 底栏、`route.name → selectedIndex`、DOM 尺寸实测、Teleport canvas、`tabbar--glass` 开关、失败回退 | `:17-18`（映射）、`:41-48`（回退 handler）、`:53-73`（measure）、`:85-92`（Teleport + prop）、`:130-137`（透明化 class） |
| `src/liquid-glass/components/GlassTabBarCanvas.vue` | 底栏专用 canvas（fixed、按 nav rect 定位、z-index 99、pointer-events none、16px mask） | `:32-36`（定位/headroom）、`:55-70`（mask） |
| `src/liquid-glass/adapter/use-glass-tabbar.js` | 特性级 Host：创建/持有 renderer、纹理生成、两元素注册、`selectedIndex` 首次/后续同步、失败与 context lost 回退、dispose | `:10`（HEADROOM）、`:174-190`（状态）、`:240-256`（sync）、`:270-330`（apply/fail）、`:331-355`（watch/卸载） |
| `src/liquid-glass/adapter/renderer-host.js` | 最小 Host：构造、校验上下文、dpr/blurDownsample、resize、inspect、dispose | 全文 |

`[已验证-P1]` 当前形态已通过：首帧落位（`/book`→1、`/mine`→2）、弹簧切换、快速切换、hideTab 卸载、失败回退、3 轮往返零泄漏、空闲 rAF 0、`npm run build` 成功。

### 2.2 为什么不能直接继续加第二个组件

若再写一个 `useGlassCard()` / `GlassSheetCanvas.vue`：

1. **多 canvas / 多 WebGL Context / 多份 19 Program 与 FBO**：显存与初始化成本翻倍；iOS 上下文数量有限制风险（`05` R-15/R-23）。
2. **无法共享 Scene**：两个 canvas 各自的 `fboA/fboB(curTex)`，玻璃无法采样另一个 canvas 画的内容 → 违反 C 路线。
3. **渲染顺序无中央控制**：DOM 里多个 fixed canvas 只能靠 z-index 硬排，元素跨组件无法统一 z 序。
4. **缓存重复**：同一半径的模糊在两个 renderer 中各算一份。
5. **失败回退、resize、DPR、滚动同步各自为政**，与"应用级唯一"目标冲突。
6. **`backdropBlurCache` 失效没有统一入口**（P0 S6 的 R-21 会按组件数量放大）。

结论：必须引入中央 Stage + 注册表；这是本轮审计的目标架构。

---

## 3. Renderer 全局化可行性（逐项源码审计）

### 3.1 构造 / 销毁 / WebGL Context

| 项 | 事实 | 证据 |
|---|---|---|
| 构造 | `constructor(canvas)` 只接收 canvas；内部 `canvas.getContext('webgl', {premultipliedAlpha:false, alpha:false, antialias:false, preserveDrawingBuffer:false, powerPreference:'low-power'})`；失败抛 `WebGL not supported` | `[源码确认]` `index.ts:948-977` |
| 资源 | 构造期创建 19 个 Program、quadBuffer、dummyTex（1×1） | `[源码确认]` `index.ts:980-1050`；`[已验证-P0]` 19/19 链接、`dummyTex` 泄漏已由 S8 补丁修复 |
| 软件渲染检测 | `detectSoftwareRenderer()` 首次 render 检测后置 `isSoftwareRenderer` | `[源码确认]` `index.ts:1065,1085` |
| context lost | **Renderer 内没有任何监听或状态** | `[源码确认]` vendor 全目录 grep 无 `webglcontextlost`；`[已验证-P1]` P1-1 在 canvas 上监听并回退 |
| 销毁 | `dispose()` 取消 `rafId/animRafId`，删除 wallpaper/fg/strokeMask/innerShadow/FBO/Program/buffer/dummyTex、清空 `backdropBlurCache` 与 FBO 池、`elFboCache`、`continuousSdfPool` 等；**不**重置 `toggleStates`、`buttonConfigs`、`needsRedraw` 等 JS 字段 | `[源码确认]` `methods-dispose.ts:16-155`；`[已验证-P0/P1]` 计数平衡（`07` §8，`qa/p1-1-*`） |
| 多实例 | 每个实例独立上下文/状态；多个实例互不共享 FBO/纹理/缓存 | `[源码确认]` `index.ts` 字段全部是实例字段 |

**结论 3.1**：一个 Renderer 可被全局单例持有；宿主需补 context lost 处理与生命周期管理（P1-1 的 `onError` 机制可上移）。

### 3.2 `setElements()` 整表替换语义

`setElements(configs)` → `setButtons(configs)`（`methods-elements.ts:76-81`）：

| 行为 | 证据 |
|---|---|
| 计算 `prevIds/nextIds`，对**消失的 id**：`buttonStates.delete(id)`、`fgTextures` 删除并 `gl.deleteTexture`、`fgDirtyIds.delete`、`deleteElFboCacheEntry(id)` | `[源码确认]` `:156-166`（另见 `:158/:164/:166`） |
| 对**新增 id**：加入 `fgDirtyIds`（`:85`），随后按 id 建 `ElementState`（`interactiveValue=0`） | `[源码确认]` `:85,170-190` |
| 对**保留 id**：按 `elementCacheSignature` 比较，签名变化才 `markElementDirty`；不重置其 `buttonStates` | `[源码确认]` `:207-215` |
| 新增/移除 `isBottomTabIndicator` 时置 `pendingExtraRenders = 1` | `[源码确认]` `:222-231` |
| 末尾 `buttonConfigs = configs` + `requestRender()` | `[源码确认]` `:232-233` |
| **不清理**：`toggleStates`（无任何 delete/clear API）、`backdropBlurCache` 中已移除 id 的条目（LRU 淘汰或 dispose 才释放）、`continuousSdfPool`（按尺寸缓存复用） | `[源码确认]` 全 vendor grep `toggleStates.delete\|toggleStates.clear` 为空；`methods-render-glass-backdrop.ts` 未见按 id 删除缓存；`methods-wallpaper.ts` continuousSdfPool |
| 多组件影响 | **任何组件直接调 `setElements([...自己的元素])` 会把其他组件元素全部删掉**（`prevIds` 中不在 `nextIds` 的全部清理） | `[源码确认]` + `[源码推导]` |

**结论 3.2**：必须中央注册表合并后唯一调用 `setElements(merged)`；组件只登记/注销自己的 owner 条目。

### 3.3 多组件同时更新如何合并

`[源码推导]` 推荐机制：

- `register/update/unregister` 只改注册表并置 `dirtyElements = true`；
- 通过 `queueMicrotask` 或一个共享的 `requestAnimationFrame` 合并同 tick 多次变更（不要每个组件各自 `setElements`）；
- 提交时：`merged = [...owners].sort(layer, seq)` → 若与上次元素 `id` 集合或签名有变化：`renderer.setElements(merged)`（内部已 `requestRender`）；
- 场景/元素集合变化时由 Stage 统一决定是否 `renderer.clearBackdropBlurCache()`（规则见 §8.5）；
- 不要在提交后再额外调 `requestRender()`（`setElements` 内部已调）；
- 组件卸载时同步从注册表移除并触发一次合并提交（`onBeforeUnmount` 里做，不等待下一帧路由）。

### 3.4 toggle group 隔离

| 项 | 事实 | 证据 |
|---|---|---|
| 存储 | `toggleStates = new Map<string, ToggleGroupState>()`（实例级，按 `groupId` 为键） | `[源码确认]` `index.ts:98` |
| API | `setTabSelected / beginTabDrag / dragTab / endTabDrag / setToggleTarget...` 都通过 `ensureToggleState(groupId, ...)` 取/建 | `[源码确认]` `methods-tabs.ts:47-52`；`methods-toggle.ts:54-104` |
| 冲突 | 不同组件若复用同一 `groupId`（如都叫 `'tabs'`）会共享 fraction/press/scale，动画互相踩踏 | `[源码确认]` + `[源码推导]` |
| 清理 | **无公开 API**；`setElements` 移除元素不删 `toggleStates`；动画循环遍历 `toggleStates`（`methods-animation.ts:122+`），残留组若仍有速度会继续驱动自身直到收敛 | `[源码确认]` |
| 残留后果 | ① 少量 JS 内存；② **同 groupId 重新注册时会继承旧 fraction/press**（见 F-9）；③ 唯一 id 的组件反复挂载会导致 map 增长 | `[源码推导]` |
| 推荐命名 | 稳定、可复用、带命名空间：`tabbar`、`sheet:<routeName>:<slot>`；禁止每实例随机 id（会无限增长）；禁止跨组件复用 | 设计约定 |
| 隔离验证 | 给两个组件设不同 groupId，交替调用 `setTabSelected` / `setToggleTarget`，断言互不改写；同一 id 组件卸载重挂断言状态行为（§13 Q2） | `[待实现验证]` |

### 3.5 多组件共享同一场景纹理

- `render()` 按 `buttonConfigs` 数组顺序绘制：先 `renderBackground()` 写 `fboA`（wallpaper/纯色），再逐个元素：非玻璃直接画进当前 scene FBO，玻璃在 `curFbo/otherFbo` 间 ping-pong，`independentBackdrop:false`（或 `sampleWallpaper=false`）的玻璃采样 `curTex`（即它之前已绘制的一切）。`[源码确认]` `methods-render.ts:97-233,369-370`；`07` §6 `[已验证-P0]`
- 因此"共享场景"= 共享同一个 `fboA/fboB` 与同一份元素数组顺序；它**不是**按组件隔离的场景，而是**全局合成顺序**：组件 A 的玻璃会折射组件 B 在它之前绘制的非玻璃元素（甚至另一块玻璃的合成结果），取决于层级。
- 结论：注册表的 `layer` 排序直接决定折射关系；必须全局约定 layer（§5.3）。

### 3.6 resize 是否重建全部 FBO

`resize(cssW, cssH)`（`methods-wallpaper.ts:319-358`）：

1. 若 `this.dpr <= 0` 则设为 `Math.min(devicePixelRatio || 1, 3)`（`:338-340`）；
2. 若 canvas 尺寸变化：设置 `canvas.width/height`、viewport、调用 `resizeFBOs(w,h)`（`:341-347`）；
3. 把全部元素加入 `fgDirtyIds`（`:349`）；
4. 清空 `elFboCache` 并 `gl.deleteFramebuffer/deleteTexture`（`:355-362`）；
5. `markAllDirty()` + `requestRender()`（`:363-365`）。

`resizeFBOs(w,h)`（`methods-fbo.ts:96-246`，模型见 §10）：删除并重建 `fboA/fboB`、`tabsBackdrop`、`wallpaperBlur`、`blurFboA/B`、`dsBlurFboA/B`（legacy pair）、`dsBlurLevels`（pow2 池）、`highlightMask`、`dialogBackdrop`、`bgOnly`；**只有尺寸真的变化时才 `clearBackdropBlurCache()`**（`:244-246`）。

**结论**：resize 是全局的、代价高的（显存重分配 + 缓存全清），并且**尺寸不变时早退**（`methods-fbo.ts:97`）。`[源码确认]`

### 3.7 DPR 是否必须在首次 resize 前设定

- `dpr` 默认字段为 `0`（`index.ts:94`）；`resize()` 在 `this.dpr <= 0` 时写入默认值，之后不会覆盖外部设置。`[源码确认]` `methods-wallpaper.ts:338-340`
- 之后改 `renderer.dpr` 并不会自动重建 FBO，必须再次 `resize` 触发尺寸比较（`canvas.width` 用新 dpr 计算）；`resizeFBOs` 在尺寸变化时才重建。`[源码确认]` + `[源码推导]`
- SDF 纹理、fg 纹理尺寸都依赖 `dpr`（`continuous-mask.ts:204-207`；`methods-raster.ts:30-32,126-128`），DPR 变化后需要重新光栅化（`resize` 会把所有元素加入 `fgDirtyIds`）。
- 推荐：Host 在创建时设置 `dpr = min(devicePixelRatio, 2)`（与 P0/P1 一致；vendor 默认上限 3，是否放宽到 2 需显存评估，§10），监听 DPR 变化后走"重建 host"流程（`09` §9.1.5 已记录）。

### 3.8 多组件生命周期能否独立注销而不影响其他组件

| 操作 | 影响范围 | 证据 |
|---|---|---|
| `unregister(ownerId)` → 合并后的 `setElements` 去掉该 owner 的 id | 仅该 id 被清理：`buttonStates`/`fgTextures`/`fgDirtyIds`/`elFboCache`；其他 id 保留状态 | `[源码确认]` `methods-elements.ts:156-166` |
| 其他组件的 toggle 状态 | 不受影响（按 groupId 隔离） | `[源码确认]` `index.ts:98` |
| 其他组件的模糊缓存 | 保留（按 cacheKey） | `[源码确认]` 缓存按 key 查/存 |
| 被移除组件的 `toggleStates` | **保留**（F-1/F-9） | `[源码确认]` |
| 被移除组件的模糊缓存条目 | **保留**直到 LRU/clear/dispose | `[源码确认]` + `[源码推导]` |
| resize / loadWallpaper / setBackgroundColor / useBlurCache 变更 | **影响所有组件** | `[源码确认]` |
| context lost / dispose | **影响所有组件** | `[源码确认]` |

**结论**：元素级生命周期可独立；实例级全局操作与故障必须由 Host 统一调度。

### 3.9 尚未发现的全局状态冲突（清单）

| 全局状态 | 默认 | 影响 | 证据 |
|---|---|---|---|
| `scrollY / contentHeight / scrollVelocity` | 0 / 0 / 0 | 所有 `scroll:true` 元素共享 | `[源码确认]` `methods-scroll.ts:23-87`；`methods-render.ts:165,184,203,320` |
| `backgroundColor` | null | 非空时 `independent` 恒 false（全局采样模式切换） | `[源码确认]` `methods-render-glass-transform.ts:294-295`；`methods-scroll.ts:89-112` |
| `dpr / blurDownsample / blurTapCap / useKawaseBlur / dynamicBlurDownsample` | 0→resize / 4 / 9 / true / false | 所有尺寸/质量 | `[源码确认]` `index.ts:94,280-303,343` |
| `useBlurCache` | true | **全局**开关，无法按组件/按路径单独关闭 | `[源码确认]` `index.ts:286` |
| `quickToggles.*` | 见上 | 全局性能开关 | `[源码确认]` `index.ts:442-452` |
| `backdropBlurCache` + `backdropBlurCacheMax=64` + `backdropBlurCacheFboPool` | 空/64/空 | 所有玻璃共享 LRU 与 FBO 池；不同组件半径互相驱逐 | `[源码确认]` `index.ts:507-519`；`methods-fbo.ts:268-315` |
| `blurCacheMissesPerFrame=1`、`_blurCacheMissesThisFrame` | 1/0 | 多元素同帧 miss 竞争 | `[源码确认]` `index.ts:526-529`；`methods-render-glass-backdrop.ts:232-235` |
| `_lastBlurCacheScrollY` | 0 | 场景缓存滚动判定（F-6） | `[源码确认]` `index.ts:531`；`:419-420` |
| `pendingExtraRenders` | 0 | 首次出现 indicator 时额外渲染一帧 | `[源码确认]` `methods-elements.ts:222-231` |
| `rafId / animRafId / needsRedraw` | null/null/false | 单 rAF 调度 | `[源码确认]` `methods-animation.ts:29-52,365-372` |
| `continuousSdfPool` | 空 | 全局 SDF 纹理缓存（按尺寸键，不按组件清理） | `[源码确认]` `methods-wallpaper.ts:195-260` |
| `directBackdropSample` / `isolateBackdrop` | true / false | 影响 `independent` 判定与 backdrop 源 | `[源码确认]` `index.ts:401,448`；`methods-render-glass-transform.ts:292-295` |

---

## 4. GlassRendererHost 架构

### 4.1 架构图（目标形态）

```
App.vue
└── .app-shell                      (position:relative; max-width:460; margin:auto; 不创建 stacking context)
    ├── <GlassStage>                 (fixed; width:min(100vw,460px); 水平居中; height:100dvh; z-index:0; pointer-events:none)
    │     ├── <canvas id="glass-stage">        ← 唯一 WebGL canvas（alpha:false 不透明）
    │     └── GlassRendererHost                ← 唯一 LiquidGlassRenderer + 唯一 Context
    │            ├── ElementRegistry            ← Map<ownerId,{layer,configs,groupIds}>
    │            ├── SceneManager               ← wallpaper/backgroundColor + 背景图层
    │            ├── ScrollSync                 ← setScrollY/setContentHeight
    │            ├── ResizeManager              ← nav/stage/window/visualViewport/dpr
    │            ├── CacheCoordinator           ← backdropBlurCache 策略
    │            └── FailureController          ← init/context lost/全局降级/重试
    ├── <div class="page-layer">     (position:relative; z-index:1; 背景透明)
    │     └── <router-view/>
    ├── <TabBar>                     (fixed; z-index:100; DOM 图标/文字/点击)
    └── <ToastHost>                  (fixed; z-index:200)
Teleport(body): BottomSheet(.sheet-mask z150) / ConfirmDialog(.dialog-mask z160)
```

> 注：当前真实代码中 `TopBar` 不是 App 根层，而是各 view 内部（`TopBar.vue:36-38` `position:sticky; z-index:20`），它属于 `page-layer` 的一部分。设计时按现实结构调整，不改布局。

### 4.2 职责矩阵

| 能力 | 归属 | 说明 |
|---|---|---|
| 唯一 Canvas / 唯一 Renderer / Context 生命周期 | `GlassRendererHost` | 其他任何文件不得 `new LiquidGlassRenderer` 或保存 renderer 引用 |
| 创建者 | `GlassStage.vue`（App 根挂载一次） | `[源码确认]` 当前 P1 是 `useGlassTabBar` 内创建；迁移后创建点唯一 |
| 持有者 | `GlassStage.vue` + Vue `provide` 注入的 host 接口；组件只拿到 `register/update/unregister` 的只读句柄 | 禁止业务组件直接访问 `renderer`（P1-2 已把 TabBar 做成只传 `selectedIndex`，可沿用） |
| 销毁者 | `GlassStage` 的 `onBeforeUnmount`（App 卸载 / HMR） | 组件 unmount 只 `unregister(ownerId)` |
| 初始化时机 | App 挂载后（`onMounted`，拿到舞台尺寸后）：设置 `dpr`、`blurDownsample` → `resize` → `loadWallpaperFromSource(场景底图)` | 遵循 `03` §3.1：dpr/blurDownsample 必须在首次 resize 前 |
| 路由切换 | **保留 host，不重建**；路由只触发 owner 的 register/unregister 与 scroll 状态更新 | 避免每次路由 19 Program 重建（P1 已完成 `07` §2 初始化耗时未基准化） |
| 页面组件卸载 | `unregister(ownerId)` → 合并 `setElements` → 按需清缓存 | 不 dispose |
| 空白路由（无玻璃元素） | renderer 保留；`needsRedraw=false` 时零 rAF（P1 已验证空闲 0 rAF） | `[已验证-P1]` |
| 失败/context lost | Host 监听 canvas `webglcontextlost`（`preventDefault` + 进入 failed）；通过响应式状态通知所有 adapter 回退 DOM；禁止再调用 renderer API | P1-1 逻辑上移；`[已验证-P1]` 已验证回退与释放 |
| 恢复/重试 | 仅显式 `reinit()`：销毁旧 host、重建 canvas 与 renderer、所有已注册 owner 重新提交元素；不做自动恢复（符合 P1-1 约定） | `[待实现验证]` |
| 调试信息 | 单一 `__glassStage`（DEV only）：inspect 快照、当前 registry、失败原因、帧计数 | 不作为业务 API |

### 4.3 建议接口（仅设计，不实现）

```js
// GlassRendererHost（内部类/模块）
createHost({ canvas, stageRect, dpr, blurDownsample })
host.resize({ width, height })                 // 仅 stage 尺寸变化时
host.setScene({ wallpaperCanvas | backgroundColor, contentHeight })
host.syncScroll({ scrollY, contentHeight, velocity? })
host.commit()                                  // 由 registry 调度，合并 setElements
host.invalidateSceneCache(reason)              // 统一清缓存策略入口
host.dispose()                                 // 幂等
host.status                                     // 'ready' | 'failed' | 'disposed' + reason
host.on('failure', cb) / host.on('status', cb)

// 暴露给组件的只读句柄（由 GlassStage provide）
stage.register(ownerId, { layer, elements, groupIds })
stage.update(ownerId, { elements })
stage.unregister(ownerId)
stage.setTabSelected(groupId, index, count)    // 或由 adapter 通过 owner 句柄调用
stage.isAvailable
```

**硬约束**：`window.__glassStage` 不作为业务接口；TabBar / 未来卡片组件不 import `vendor/renderer`；只有 `GlassRendererHost` import。

---

## 5. 元素注册表设计

### 5.1 数据结构与接口

```js
// Stage 内部
registry = Map<ownerId, {
  layer: 'scene' | 'page-glass' | 'fixed' | 'overlay',
  seq: number,               // 同 layer 内的稳定注册顺序
  elements: GlassElementConfig[],
  groupIds: Set<string>,
}>

register(ownerId, { layer, elements, groupIds })  // 新增；重复 ownerId 抛错/开发期 warning
update(ownerId, { elements })                     // 仅替换该 owner 的元素；可增删
unregister(ownerId)                               // 移除 owner；清理其元素
```

`[源码确认]` 约束来源：`setElements` 是整表替换（§3.2），因此 **每个 owner 不得直接提交数组给 renderer**；由注册表合并：

```
merged = [...entries].sort(by layerOrder, then seq).flatMap(e => e.elements)
```

### 5.2 提交与合并时机

1. `register/update/unregister` 只标脏，不直接调用 renderer；
2. 同一微任务/同一 tick 内多次变更合并为**一次** `setElements(merged)`（用 `queueMicrotask` 或 host 自己的 rAF 前调度；注意不要与 renderer 的 rAF 抢顺序）；
3. 若 `merged` 的 `(id, elementCacheSignature)` 与原列表完全一致 → 跳过 `setElements`（避免无意义的 `requestRender`）；
4. 提交后由 Stage 统一：`maybeInvalidateCaches(reason)` → 规则见 §8.5；
5. **不额外调用 `requestRender()`**（`setElements` 内部已调用，`methods-elements.ts:233`）。

### 5.3 layer 与绘制顺序（z 序）

| layer | 顺序值 | 放什么 | 依据 |
|---|---|---|---|
| `scene` | 0 | 页面背景、卡片表面、分隔带等**非玻璃**元素（S2 起） | 必须先于玻璃绘制才能被采样：`methods-render.ts:230,281` |
| `page-glass` | 10 | 页面内玻璃卡片/按钮（采样场景） | 同上 |
| `fixed` | 20 | 底栏容器/指示器、BookBar 玻璃等固定覆盖层 | 当前底栏 `independentBackdrop:true` 时位置无关，但过渡到 Scene 必须排在页面场景之后 |
| `overlay` | 30 | 弹层/弹窗玻璃（z150/160） | 需始终在其它玻璃之上 |

- 同 layer 内按 `seq`（注册顺序）稳定排序；建议组件显式声明同一 owner 内的元素顺序（容器→内容→指示器等，同上游 `build-bottom-tabs.ts:110/166/281`）。
- 动态插入（如 BottomSheet 打开）若需要盖在同类之上，由 layer `overlay` + 后注册保证。
- 注册表在 DEV 下应做冲突检测：`id` 全局唯一；`groupId` 全局唯一且归属单一 owner（防止两组件共享 toggle 状态）。

### 5.4 ID / groupId 命名规则

| 类型 | 规则 | 示例 |
|---|---|---|
| 元素 id | `<owner>:<role>[:<index>]`，全应用唯一、跨帧稳定、不复用 | `tabbar:container`、`tabbar:indicator`、`sheet:book:panel` |
| groupId | `<owner>[:<sub>]`，全应用唯一；**稳定复用**（不要带时间戳/随机数） | `tabbar`（可沿用现有 groupId，减少迁移风险）、`sheet:book` |
| 迁移兼容 | 当前 P1 的 id 是 `tabbar-container` / `tabbar-indicator`、groupId `tabbar`（`use-glass-tabbar.js:10,55,99,134`）；迁入注册表可保留旧 id 以避免 P1 验收断点，或统一改名并同步验收记录 | 建议统一改名并更新 `qa` 记录，或保留旧名减少 diff |

### 5.5 移除后的清理行为（必须如实记录）

| 资源 | 移除元素后 | 证据 |
|---|---|---|
| `buttonStates` | 删除 | `[源码确认]` `methods-elements.ts:158` |
| `fgTextures`（文字/图标纹理） | 删除并 `gl.deleteTexture` | `[源码确认]` `:160-163` |
| `fgDirtyIds` | 删除 | `[源码确认]` `:164` |
| `elFboCache` 条目 | `deleteElFboCacheEntry` | `[源码确认]` `:166` |
| `toggleStates`（groupId） | **不清理**（无 API）；残留 fraction/press/velocity，动画可能继续至收敛 | `[源码确认]` 全 vendor 无 delete/clear |
| `backdropBlurCache` 中该元素相关条目（`scene_<id>_*`） | **不清理**；LRU（上限 64）或 `clearBackdropBlurCache()` / `dispose()` 才释放 | `[源码确认]` 无按 id 删除；`methods-fbo.ts:268-290` |
| `continuousSdfPool` | 不清理（按尺寸复用） | `[源码确认]` `methods-wallpaper.ts:195-260` |
| `buttonConfigs` | 由下一次 `setElements` 覆盖 | `[源码确认]` `:232` |

**建议**：
- 元素 id 自带 owner 前缀，便于 Stage 在 `unregister` 后按需清理（如需清理模糊缓存可调用 `clearBackdropBlurCache()`——但会影响所有组件，**只在场景内容变化时用**；不存在按 id 清理的公开 API，不要捏造）；
- `toggleStates` 残留见 §9.4 / §13 Q2；
- 若组件大量动态挂载且用唯一 groupId，长期会增长——必须使用稳定 groupId。

---

## 6. GlassStage 的 DOM 位置、层级与不透明约束

### 6.1 当前真实 DOM / CSS 事实

| 项 | 事实 | 证据 |
|---|---|---|
| App 根 | `.app-shell > router-view + TabBar(v-if) + ToastHost` | `[源码确认]` `App.vue:10-14` |
| `.app-shell` | `position:relative; width:100%; max-width:460px; min-height:100dvh; margin:0 auto; overflow-x:hidden; background:var(--bg); box-shadow`；无 transform/filter；无 z-index（不创建 stacking context） | `[源码确认]` `main.css:72-81` |
| 页面留白 | `.page{padding-bottom:calc(88px + safe-area)}`；`.page.book{padding-bottom:calc(166px+safe-area)}` | `[源码确认]` `main.css:93-99` |
| 页面根元素 | `.page.home / .page.book / .page.mine`，无统一背景（继承 app-shell 的 `--bg`） | `[源码确认]` |
| body | `background:#e7ece6`（`:35`）；`max-width:520px` 时 `background:var(--bg)`（`:84-86`） | `[源码确认]` `main.css` |
| 卡片 | `.card{background:var(--surface); border:1px solid var(--line)}`（`:171-174`） | `[源码确认]` `main.css` |
| TopBar | 在每个 view 内，`position:sticky; top:0; z-index:20; background:rgba(244,246,243,.9); backdrop-filter:blur(12px)` | `[源码确认]` `TopBar.vue:35-47` |
| Home hero | 渐变 `radial-gradient + linear-gradient(150deg,#119a8c,#0f766e,#0b5751)` | `[源码确认]` `HomeView.vue:230-238` |
| Home 公告 | `.notice-mask{position:fixed; z-index:60; background:rgba(12,28,24,.45); backdrop-filter:blur(2px)}` | `[源码确认]` `HomeView.vue:554-563` |
| Book bar | `.book-bar{position:fixed; bottom:calc(66px+safe-area); z-index:90; background:rgba(255,255,255,.96); backdrop-filter:blur(12px)}` | `[源码确认]` `BookView.vue:704-720` |
| Detail hero | `.ticket-main` 渐变背景 | `[源码确认]` `DetailView.vue:192-199` |
| Mine hero | 渐变卡片 `linear-gradient(145deg,#16a394,#0b5e57)` | `[源码确认]` `MineView.vue:390` |
| 弹层 | `BottomSheet` Teleport to body：`.sheet-mask z150 rgba(12,24,20,.45)`，`.sheet` 白底（`main.css:237-256`）；`ConfirmDialog` `.dialog-mask z160`（`:312-323`）；`ToastHost` `.toast-host z200`（`:379-390`） | `[源码确认]` |
| 当前 TabBar | fixed z100；玻璃模式 `padding 40px`、背景透明、无 backdrop-filter；canvas fixed z99 `pointer-events:none`；Teleport to body | `[源码确认]` `TabBar.vue:85-92,130-137`；`GlassTabBarCanvas.vue:32-36` |
| Canvas 不透明 | `alpha:false`、`premultipliedAlpha:false` | `[源码确认]` `index.ts:970-972` |

### 6.2 层级契约（按 stacking context 实际推演）

`[源码推导]` 根 stacking context 内的绘制顺序（简化）：根背景 → 负 z 子层 → 流内块背景/边框 → 浮动 → 行内内容 → 定位 z-auto/0 → 正 z 层。`.app-shell` 不是 stacking context（无 z-index/transform/filter），其子元素 z-index 全部参与根上下文。

| 层 | 元素 | z-index | 备注 |
|---|---|---|---|
| 0 | GlassStage canvas（若放在 `.app-shell` 内或 Teleport 到 body） | **0** | 必须位于所有页面视觉之下才能不遮挡 DOM |
| 1 | `.page-layer`（新增包裹 router-view） | **1**（`position:relative`） | 必须定位提升，否则普通流内容会被定位的 z0 canvas 盖住（绘制顺序决定） |
| 20 | TopBar | 20 | sticky，随页面滚动，是 page-layer 内部子元素 |
| 60 | Home notice-mask | 60 | 固定覆盖层 |
| 90 | BookBar | 90 | 固定 |
| 100 | DOM TabBar | 100 | 固定，图标/文字/点击 |
| 150/160/200 | sheet / dialog / toast | 不变 | Teleport(body) 或 App 根 |

- **注意**：`BottomSheet/ConfirmDialog` 是 `Teleport to="body"` 的，不受 `.app-shell` 的 460 宽度限制（现状如此）；舞台只覆盖 460 容器；弹层遮罩全屏。
- 舞台尺寸：`position: fixed; left: 50%; transform: translateX(-50%); width: min(100vw, 460px); height: 100dvh; z-index: 0; pointer-events: none;`（或 Teleport + 计算 left；若未来给 `.app-shell` 加 transform/filter，必须 Teleport）。
- `.app-shell` 的 `overflow-x:hidden` 会把 `overflow-y` 计算为 auto（CSS Overflow 规则）；当前高度自适应不产生内部滚动，但这是潜在陷阱；固定舞台在 `.app-shell` 内不受其裁剪（fixed 仅在祖先有 transform/filter/perspective/contain 时被裁），需注意未来不要给 `.app-shell` 加这类属性。

### 6.3 Canvas 位于视觉底层时，哪些 DOM 会遮挡它？

`[源码确认]` 列表（按遮挡范围）：

1. `body` 背景（`main.css:35,84-86`）——在 `.app-shell` 外，舞台只覆盖容器内；容器内由 `.app-shell` 背景覆盖；
2. `.app-shell` 背景 `var(--bg)`（`:72-81`）——位于 z0 canvas 之下（canvas 是定位元素，绘制在其后），**不**遮挡 canvas；但若舞台放到 `.app-shell` 之外或 z 负值则会被盖；
3. `.page-layer` 根及其子元素若**没有** `z-index:1`/定位：其背景/文字绘制顺序在定位 canvas 之下——会被 canvas 盖住（**所以 page-layer 必须提升到 z1**）；
4. page-layer 提升后，其内部所有**不透明表面**会遮挡 z0 canvas：
   - 卡片 `.card` 背景 `--surface`（`main.css:171-174`），各 view 内联卡片背景（HomeView 333/428/573 等、BookView 475/522/574/645 等、MineView 463/560 等、DetailView 内卡片）；
   - 渐变 hero：HomeView `.hero`（`:234`）、DetailView `.ticket-main`（`:195`）、MineView 渐变卡（`:390`）；
   - TopBar sticky 背景 `rgba(244,246,243,.9)` + blur（`TopBar.vue:44-46`）；
   - BookBar 背景 `rgba(255,255,255,.96)` + blur（`BookView.vue:714-720`）；
   - 弹层/Toast 背景（z150/160/200，永远在 canvas 之上，属于预期覆盖）；
   - TabBar 非玻璃模式背景（fallback 时预期覆盖）。

**需要迁移到 Scene 的"背景/表面"清单（S1/S2）**：
- 页面底色/渐变（body + `.app-shell` + 各 hero 渐变）；
- 卡片/面板/列表项等纯色或圆角表面（`plain-rect` 可表达）；
- 顶部/底部固定条的背景（TopBar、BookBar，若其玻璃化在范围内）；
- 文字/图标**不在** S1/S2 迁移清单（决策 3：P1/P2 保留 DOM）。

### 6.4 单 canvas 与 DOM 文字/固定层的遮挡矛盾（必须先决策）

`[源码推导]` 三个事实叠加：

1. 舞台 canvas 必须 z0（在页面内容之下）才能让 DOM 文字/控件在视觉上方且不被不透明 canvas 整体遮盖；
2. DOM 文字/卡片在 `.page-layer`（z1）中，使用**原生 window 滚动**，滚动时 DOM 内容会穿过视口底部；
3. 当前底栏 DOM 是 fixed z100、背景透明；其玻璃原本由 z99 小 canvas 提供——迁到 z0 舞台后，滚到视口底部的 DOM 文字/卡片会画在玻璃之上（因为 z1 > z0）。

可选处理（均需审查确认，**本轮不选型实现**）：

| 方案 | 做法 | 优点 | 代价/约束 | 评价 |
|---|---|---|---|---|
| **F4-A 页面层裁剪** | 让 `.page-layer` 的可视区域在固定层之上结束（例如固定视口高、内部滚动；或结构上把滚动容器限制在底栏之上） | 单 canvas；DOM 文字保留 | **与已确认决策 2（原生 window 滚动）冲突**：要么页面层内部滚动（不再 window 滚动），要么用视口遮罩（不透明遮罩会毁掉玻璃） | 需重新决策 2，不推荐本阶段 |
| **F4-B 文字提前进入 Scene** | 把底栏附近需要出现在玻璃上的文字/图标也交给 canvas `text` 元素；DOM 保留点击/无障碍透明层 | 单 canvas；可真正折射文字 | 字体/字重一致性（R-09）、图标单 path、工作量上升（原 S4） | 最终正确解；可作为 P2/P3 目标 |
| **F4-B 文字提前进入 Scene** | 把底栏附近需要出现在玻璃上的文字/图标也交给 canvas `text` 元素；DOM 保留点击/无障碍透明层 | 单 canvas；可真正折射文字 | 字体/字重一致性（R-09）、图标单 path、工作量上升（原 S4） | **第九轮确认方向（F4-B 家族）**：S1–S3 先把页面主要视觉表面迁入 Scene，DOM 文字/图标留上层（不折射）；S4 可选迁移文字/图标。详见 §6.4.1 |
| **F4-C 过渡期双 canvas** | 底栏保留现有 P1-2 小 canvas（z99），全局舞台先服务"页面内玻璃"（z0）；等文字方案确定再合并 | 不阻塞 P2 卡片试验；不破坏 P1-2 | 暂时存在两个 Context/Renderer，与"最终唯一"目标不一致——必须标注为临时架构，且需明确合并条件 | **仅作为 S1（必要时 S2 早期）的兼容过渡，不是最终架构**；须写明退出条件（§6.4.1 / §8.1），不得让新组件沿用 |
| **F4-D 舞台置顶 + clip-path** | canvas 放 z50，按玻璃轮廓 CSS clip-path 剪出可视区域 | 单 canvas；DOM 文字不被盖 | clip-path 需逐帧跟随动画形状（多元素/指示器缩放），性能与兼容性未知；且玻璃内仍无法采样 DOM 内容 | 不推荐；不采用 |

### 6.4.1 第九轮结论：F4-B 方向及阶段范围 `[已决策-第九轮]`

- **最终方向确定为 F4-B 家族**；F4-A（改滚动/裁剪，与已确认决策 2 冲突）与 F4-D（clip-path）不采用；**F4-C 不是最终架构**，仅允许在 S1（或必要时 S2 早期）作为旧底栏小 Canvas 的兼容过渡，必须带退出条件。
- **分阶段解释 F4-B**（与 D3 一致）：
  1. **S1**：只建全局 Stage 基础设施，**不迁移任何页面内容、不改页面层级/背景**；旧底栏沿用 P1-2 小 canvas（兼容策略，§8.1）。
  2. **S2**：把**页面基础视觉内容**（页面背景/渐变、卡片、色块、面板、固定条底色）逐步迁入 Scene；DOM 文字、图标、交互保留在 Canvas 上层。
  3. **S3**：页面玻璃元素（以及满足退出条件的底栏玻璃）切到统一 Scene FBO 采样。
  4. **S4（可选）**：评估并迁移文字/图标到 Canvas/Renderer；不是 P1/P2 必要工作。
- **不错误承诺**：DOM 文字/图标不参与 Scene FBO 折射；玻璃看到的"内容"只包括已迁入 Scene 的视觉表面，详见 §6.4.3。

### 6.4.2 F4-B 是否存在无法接受的技术障碍？`[源码推导]`

- **S1–S3 阶段无阻断性障碍**：非玻璃元素（`plain-rect`/`text`/`progressive-blur`）可进入 Scene FBO 已被 P0 A2 验证（`[已验证-P0]` `07` §6）；Scene 采样、`setScrollY` 坐标、resize/FBO 机制均有源码依据（§3、§7）。
- **遗留成本/风险（接受并验证，不阻断方向）**：
  1. DOM 文字留上层 → 玻璃不能折射文字，且固定玻璃与滚动 DOM 文字存在视觉叠放关系（见 §6.4.4）；
  2. 页面表面迁移工作量大、CSS 与 canvas 颜色/圆角对齐有误差风险（V-17）；
  3. 多元素场景缓存问题（R-26，需要 S3 前复现/验证，§8.5）；
  4. 显存与性能（§10，待真机验证）。
- 若未来审查认为 §6.4.4 残余关系不可接受，解决路径是**把对应文字/图标迁入 Scene（提前做 S4 子集）或在不改变已确认滚动决策前提下另立方案**，而不是把 F4-C 定义为最终架构。

### 6.4.3 明确不参与折射的 DOM 内容（避免错误承诺）

以下内容在 S1–S3 期间**仍由 DOM 渲染在 Canvas 上层，玻璃的 Scene FBO 中不包含它们，因此不会被玻璃折射/扭曲**：

- 所有页面文字（标题、正文、数字、标签、按钮文字）；
- 图标（`AppIcon` 渲染的 SVG：Tab 图标、TopBar/列表/弹窗图标）；
- 尚未迁移到 Scene 的 DOM 元素：图片、SeatMap/座位 DOM、表单控件（input/textarea）、开关/滑块等交互件的 DOM 视觉部分；
- 弹层/Toast 的文字与 DOM 内容（即使弹层玻璃化，文字仍在 DOM 层）；
- 滚动过程中进入固定玻璃区域的 DOM 文字/图标——它们位于 Canvas 上方，会显示在玻璃之上而不是被折射（§6.4.4）。

> 玻璃可以折射的内容：已迁入 Scene 的背景/渐变、卡片/面板/色块等非玻璃元素，以及绘制顺序在其之前的其它玻璃合成结果（`[已验证-P0]` `07` §6；`[源码确认]` `methods-render.ts:230-233,369-370`）。

### 6.4.4 待验证的残余：固定玻璃与滚动 DOM 文字的视觉关系 `[待实现验证]`

- 在 S1–S3（DOM 文字仍在上层、原生 window 滚动、固定底栏玻璃位于舞台 z0）下，滚动经过底栏区域的 DOM 文字会绘制在玻璃之上。这是 D3 已接受的"DOM 文字在上层"的直接结果，**不改变 F4-B 方向**，但必须在实现阶段实测并留证。
- 验证方法（S1/S2 原型）：在 `/book`、`/` 滚动到一半时截图/录屏，标注：
  1. 文字是否出现在底栏玻璃区域上方；
  2. 是否可接受（若不接受，记录为待评审项，候选：S4 子集提前迁移底栏附近文字/图标，或在决策 2 允许范围内另行评估裁剪方案）；
  3. 非固定玻璃区域（页面内玻璃卡片）与 DOM 文字叠加情况（文字在玻璃之上是否可读）。
- **本项作为 S1 验收记录的一部分，不作为 S1 阻断条件**（S1 不迁移页面内容、旧底栏仍用独立 canvas，预计不会出现新的遮挡）。

---

## 7. 坐标与滚动规范

### 7.1 坐标定义

- 元素 `rect`：**舞台 canvas 内 CSS px，左上原点**；renderer 内部统一乘 `dpr`（`methods-render.ts` 中 `sx/sy/sw/sh`），元素坐标**不**混入 DPR。`[源码确认]`（P1 已验证：400px 舞台坐标与 DOM 实测对齐）
- 换算公式：

```
stageRect = canvas.getBoundingClientRect()            // fixed，宽=min(100vw,460)，高=100dvh
fixed 元素（scroll:false）:
    rect.x = elRect.left - stageRect.left
    rect.y = elRect.top  - stageRect.top              // 视口内相对舞台顶部
滚动元素（scroll:true，文档坐标）:
    rect.x = elRect.left - stageRect.left             // 水平不随滚动变化
    rect.y = elRect.top  - stageRect.top + window.scrollY   // = 文档坐标（相对内容原点）
```

- 桌面端舞台水平居中：`stageRect.left = (innerWidth - 460)/2`（≥460 时），x=0 即舞台左边界（决策 1）；移动端 `stageRect.left = 0`。
- renderer 对 `scroll:true` 元素在渲染时使用 `y = rect.y - scrollY`（`methods-render.ts:165,184,203,320`），对 `scroll:false` 直接用 `rect.y`。`[源码确认]`

### 7.2 原生滚动同步

- 监听 `window` scroll（`{passive:true}` + rAF 合并）→ `renderer.setScrollY(window.scrollY)`（`methods-scroll.ts:35-47`，内部 clamp + `requestRender`）；内容高度变化时 `setContentHeight(docHeight)`（`:23-27`）。
- `scrollVelocity`：仅在需要惯性/速度效果时同步（`setScrollVelocity` `:56-64` 会 `startAnimation`），P1/P2 可先不启用。
- 固定元素（底栏、BookBar、sheet 等）一律 `scroll:false`，不参与 `scrollY` 偏移。
- `backgroundColor` 非空时 `independent` 恒 false（`methods-render-glass-transform.ts:294-295`）；若 S1 用 `setBackgroundColor` 作为场景底图，会让所有 `independentBackdrop` 元素自动改为采样 Scene（需在 S1 验收里确认玻璃行为变化）。`[源码确认]`

### 7.3 尺寸/环境事件（含未验证项）

| 事件 | 处理建议 | 状态 |
|---|---|---|
| 舞台尺寸变化（宽度变化/横竖屏） | `ResizeObserver` 监听 stage（或 app-shell），防抖后 `host.resize`；resize 会重建 FBO 与清缓存（§3.6） | `[源码确认]` 机制；`[待实现验证]` 抖动表现 |
| 内容高度变化 | `ResizeObserver` 监听 page-layer / `documentElement.scrollHeight` → `setContentHeight` | `[待实现验证]` |
| 浏览器地址栏伸缩（移动端 `100dvh` 变化） | 会引起 canvas 高度变化 → 触发 resize → 重建约 17–19 个 FBO。可选策略：① 固定最小视口高度并接受底部少量裁切/留白；② 防抖 + 仅在高度变化超过阈值时 resize；**需真机验证**，不要提前写死 | `[待真机验证]` |
| 键盘弹出 | 影响 `visualViewport` 与 `100dvh`（iOS 行为差异大）；舞台高度/底栏位置可能被顶起 | `[待真机验证]` |
| `visualViewport` resize/scroll | 可用于修正地址栏/键盘；P1 未监听 | `[待实现验证]` |
| DPR 变化（跨屏拖动/缩放） | 重建 host（`dpr` 只能在首次 resize 前设置；P0/P1 未处理动态 DPR） | `[源码确认]` 限制；`[待实现验证]` |
| safe-area | 目前全部在 DOM（`TabBar.vue:38` 等）；canvas 高 `100dvh` 已包含安全区；固定元素坐标用实测 rect 自动含安全区 | `[待真机验证]` 真机值 |
| 路由切换 | 保留 host；更新 scroll/registry；`hideTab` 卸载 owner 只 unregister | `[待实现验证]` |

---

## 8. 实施阶段 S1–S4（第九轮修订）

> 第九轮将阶段边界重新划分为：**S1 全局 Glass Stage 基础设施 → S2 页面基础视觉内容进入 Scene → S3 页面玻璃元素接入统一 Scene FBO → S4 可选的文字/图标 Canvas 化**。第八轮文档中的旧命名（"S1 场景底图化 / S2 页面表面 / S3 玻璃切 Scene / S4 全 C"）的审计依据与缓存分析保留在 §8.5 及前文；**阶段边界以本节为准**。
> 目标路线仍为 C：玻璃采样 renderer 内部 Scene FBO；**禁止**把 DOM 截图作为必要依赖（B 仅为历史可选讨论，不在本路线）。`[已验证-P0]` P0 的 A2 已验证：非玻璃 `plain-rect/text` 进入 Scene FBO 后，玻璃可采样并随场景改动同步变化（`07` §6）。

### 8.1 S1：全局 Glass Stage 基础设施

| 项 | 内容 |
|---|---|
| 实施目标 | 建立应用级唯一的 Glass Stage 骨架：`GlassRendererHost`（唯一 canvas / WebGL Context / Renderer）、Stage 的 DOM 挂载点、中央元素注册表最小接口、生命周期与失败回退、全局 resize/DPR 管理、原生滚动同步入口、缓存协调入口、调试/性能监控；以调试元素验证基础设施（不产生业务视觉变更）。 |
| 前置条件 | §0 的 D1–D5 已确认；§15 S1 前置检查清单评审通过；P1-1/P1-2 基线测试可重复执行；S1 宿主挂载位置（§6.2）与初始化时机（§13 Q9）评审确认。 |
| 涉及文件和模块（计划；本轮均未创建） | 计划新增：`src/liquid-glass/stage/glass-renderer-host.js`、`src/liquid-glass/stage/glass-stage.vue`、`src/liquid-glass/stage/element-registry.js`、`src/liquid-glass/stage/scene-controller.js`（或等价命名，实施前确认）；S1 才允许修改：`src/App.vue`（挂载点，Dev 开关可禁用）、如必需则 `src/styles/main.css` 的最小舞台层级样式；**不修改** `TabBar.vue`、`GlassTabBarCanvas.vue`、`use-glass-tabbar.js`、任何业务视图/组件样式。 |
| 兼容策略（F4-C 过渡，非最终） | S1 期间旧底栏保持 P1-2 小 canvas 与现有 `use-glass-tabbar.js` 不变；新 Stage 作为独立基础设施初始化，通过调试开关/调试元素验证（不迁移页面背景/卡片、不启用会遮挡页面的视觉输出）。Stage 在 z0 或开发态隐藏，页面视觉不变。**退出条件**：S3 将底栏适配器迁入 Stage 并移除旧 canvas（或经评审提前迁移）；任何新组件不得复制独立 canvas 模式。 |
| 验收标准 | ① Stage 仅 1 个 canvas/context/renderer（S1 过渡期旧底栏 canvas 仍存在，需在验收记录中明确标注"2 个 canvas 的过渡事实 + 退出条件"，D1 最终目标不变）；② Host 生命周期：创建→ready→resize→dispose→重新挂载/重建，GL create/delete 计数平衡、无残留监听、空闲 rAF 0；③ 注册表 register/update/unregister 与同 tick 合并（`setElements` 只调用一次）用调试元素验证；④ 原生滚动同步：`setScrollY(window.scrollY)`、`setContentHeight` 更新时机正确，`scroll:true` 调试元素位置随滚动正确；⑤ DPR 在首次 resize 前设置；resize 行为符合 §3.6；⑥ 初始化失败/context lost：全局 failed → 调试层卸载/回退，无残留 canvas 监听与资源；⑦ 缓存协调入口存在并按 §8.5 管理；⑧ 显存/帧耗时打点可输出；⑨ P1-1/P1-2 全部回归通过；⑩ `npm run build` 通过；⑪ §15 清单逐项有验证记录。 |
| 回滚方式 | 通过 Dev/构建开关禁用 Stage，页面与旧底栏（P1-2）完全不受影响；`App.vue` 挂载点改动为最小 diff 可整体 revert；Stage 失败只失效自身调试层。 |
| 已知风险 | R-24/F-4（S1 不迁移页面内容，预期不触发；但需在验收记录确认页面层级未变化）；R-25（S1 形成接口方案，尚未接底栏）；R-27（resize/地址栏策略先打点）；R-28（显存/初始化打点）；R-29（全局失败回退）；R-30（全局开关只由 Host 设置）。 |
| 不属于该阶段的工作 | **不迁移任何页面背景/hero/卡片/面板到 Scene**；不修改页面 CSS 背景；不把任何业务玻璃切到 Scene；不迁移底栏到 Stage、不删除旧底栏 canvas；不实现文字/图标 Canvas 化；不做拖拽；不修改 Shader/Renderer 核心参数；不实现自动 context 恢复；不进入 P2。 |

### 8.2 S2：页面基础视觉内容进入 Scene

| 项 | 内容 |
|---|---|
| 实施目标 | 将**页面基础视觉内容**逐步绘制进入 Scene：页面底色/渐变（`body`/`.app-shell` 被舞台覆盖的部分、各页面 hero 渐变）、卡片/面板/色块的表面、固定条（TopBar/BookBar 等）底色；为后续玻璃提供真实场景表面。DOM 文字、图标、交互继续保留在 Canvas 上层。 |
| 前置条件 | S1 门通过；§6.3 背景清单与迁移顺序已确认（Q5）；注册表 scene layer 与坐标换算稳定；每项表面迁移有独立提交与回滚点。 |
| 涉及文件和模块（计划） | 计划新增：`src/liquid-glass/adapter/scene-elements.js`（表面→`plain-rect`/`progressive-blur` 等的映射与注册）及按页面的表面配置；计划修改：相关页面/`main.css` 去除已迁入 Scene 的不透明 DOM 背景（逐项、可回滚）；Stage 的场景底图与 `backdropBlurCache` 协调入口；**不修改**旧底栏实现（仍在兼容期，除非 S1 评审决定提前）。 |
| 验收标准 | ① 每个迁移表面与 DOM 位置对齐 ≤1px（实测 rect）、颜色/圆角与 CSS 基线对比在阈值内；② 页面视觉回归（迁移前/后截图对比无白块、漏底、闪烁）；③ 滚动同步正确（`scroll:true` 元素随 `scrollY` 移动）；④ DOM 文字/图标仍在上层且清晰可读；⑤ 旧底栏 P1-2 行为不变；⑥ 无泄漏、空闲 rAF 0、构建通过；⑦ §6.4.3 "不参与折射清单" 更新；⑧ §6.4.4 残余（DOM 文字位于玻璃上方）有截图/记录。 |
| 回滚方式 | 每个表面一项提交：移除对应 Scene 元素注册并恢复 DOM 背景即可回滚；Stage 整体禁用回退到 S1 状态。 |
| 已知风险 | CSS 与 canvas 色差（V-17）；渐变/圆角还原误差；DOM 背景移除导致的漏底/闪白；滚动重绘成本；对"文字是否被折射"的预期管理（§6.4.3）。 |
| 不属于该阶段的工作 | 不把业务玻璃从 `independentBackdrop:true` 切到 Scene（S3）；不迁移文字/图标到 Canvas（S4）；不接管 DOM 交互；不改滚动模型（保持原生 window 滚动 + `setScrollY`）；不删除旧底栏 canvas；不进入 P2。 |

### 8.3 S3：页面玻璃元素接入统一 Scene FBO

| 项 | 内容 |
|---|---|
| 实施目标 | 逐步将页面玻璃元素（以及满足退出条件的底栏玻璃）切换为 `independentBackdrop:false`，统一采样内部 Scene FBO；落实 `backdropBlurCache` 策略与 R-26 验证；在底栏迁移时移除旧小 canvas，达成 D1 单 Canvas。 |
| 前置条件 | S2 门通过（目标区域表面已入 Scene）；**R-26 复现/验证完成并记录（§8.5.6 硬门禁）**；D4 的 toggle 清理接口方案确认（必要时最小 vendor patch 经审查并登记）；缓存策略确认；§6.4.4 残余视觉关系有验收结论或可接受记录。 |
| 涉及文件和模块（计划） | 各业务玻璃组件/适配器切换采样模式并注册 layer；Stage 缓存协调器；TabBar 迁移：`use-glass-tabbar.js` / `GlassTabBarCanvas.vue` → `TabBarAdapter`（删除小 canvas，保留 `TabBar.vue` 的 DOM/路由/`selectedIndex`，保留 P1-2 全部行为）；若采用最小 vendor API（如 toggle group cleanup / 每帧滚动判定标志），补丁 diff + `VENDOR.md` 登记（单独审查）。 |
| 验收标准 | ① 静态：玻璃显示 Scene 内容（非壁纸底色），修改场景表面颜色/内容玻璃即时变化（A1→Scene 对照）；② 动态：滚动/动画/多玻璃同屏无旧场景残留、无错位、无抖动；③ 底栏迁移（若在本阶段执行）：P1-2 验收项全部回归（首帧落位、弹簧切换、快速切换、当前 tab 不重放、hideTab 返回落位、失败回退、空闲 rAF 0、无泄漏），旧小 canvas 已移除、仅 1 canvas/1 renderer；④ 缓存策略按 §8.5 生效（不是未经测量地全部关闭）；⑤ 帧耗/显存有基线对比；⑥ 构建通过。 |
| 回滚方式 | 单个玻璃改回 `independentBackdrop:true` 即回 A 路径；底栏迁移保留旧代码直到 S3 验收通过后删除，可按提交回退 P1-2；Stage 开关可整体禁用。 |
| 已知风险 | R-21/R-26 场景缓存失效与多元素滚动误判；R-30 全局开关与 miss 限流；R-28 显存/性能；R-25 toggle 状态；R-24/F-4 残余（DOM 文字在固定玻璃上层的视觉关系）。 |
| 不属于该阶段的工作 | 不迁移文字/图标到 Canvas（S4）；不改滚动模型；不改 Shader；不实现自动 context 恢复；不做拖拽；不做 P2 业务页面全面玻璃化。 |

### 8.4 S4：可选的文字、图标 Canvas 化

| 项 | 内容 |
|---|---|
| 实施目标 | 评估并逐步将参与折射/固定玻璃区域的文字、图标迁入 renderer `text` 元素；DOM 只保留透明交互/无障碍层。 |
| 前置条件 | S3 稳定；字体/字重/字形实测与 DOM 对齐；图标需单 path（当前 `AppIcon.vue:9-30` 为多元素 SVG 片段，不能直接当 `icon.path` 使用）；无障碍方案确认。 |
| 涉及文件和模块（计划） | 计划新增：文字/图标元素映射（`text` 元素 + fg 纹理，`methods-raster.ts`）；修改相关组件模板为透明交互层（逐项可回滚）；不改 Shader。 |
| 验收标准 | 视觉与 DOM 基线一致（字号/行高/抗锯齿）；性能可接受；无障碍不退化；滚动与选中态同步。 |
| 回滚方式 | 保留 DOM 文字层开关；逐组件回退。 |
| 已知风险 | R-09 字形差异；文本纹理内存（每元素 `w×h×dpr²×4`）；缺少 text 元素时玻璃区域"无文字可折射"；无障碍退化。 |
| 不属于该阶段的工作 | 非 P1/P2 必要工作；不得为做 S4 而改变已确认的滚动/层级决策；不做新的业务页面玻璃化。 |

### 8.5 Blur Cache 策略与 R-26（对应 D5）

**8.5.1 源码事实**：

| 路径 | 缓存 key | 缓存条件 | 证据 |
|---|---|---|---|
| independent（壁纸） | `wallpaper_<qRadius>_<k\|g>` | `useBlurCache && shouldUseSeparableBlur && quickToggles.backdropBlur`；与 `scrollY` 无关；`qRadius = round(el.blurRadius * layerScale * 10)/10` | `[源码确认]` `methods-render-glass-backdrop.ts:194-260` |
| scene（场景） | `scene_<el.id>_<qRadius>_<k\|g>` | `useBlurCache && backdropSrc===curTex && !el.backdropFbo && !isScrolling`；`isScrolling = scrollY !== _lastBlurCacheScrollY`（**每次元素调用时比较并更新**）；key 不含内容版本 | `[源码确认]` `:392-460`（关键 `:419-420`） |
| 排除项 | 不缓存 | `isBottomTabIndicator`、`isToggleKnob`、`blurRadius<0.5`、`sampleWallpaper` 被 `shouldUseSeparableBlur` 排除 | `[源码确认]` `:43-58` |

**8.5.2 对决策 4 的核查结论**（保留第八轮结论）：

1. **"不因指示器自身移动清缓存"**：可行。指示器被硬排除在可分离模糊之外（`:49`），不进入 scene cache；其 fraction 变化不会影响其他元素的 `scene_*` key。`[源码确认]`
2. **"静态场景允许缓存"**：可行。静态时 `scrollY` 不变、Scene 内容不变，scene cache 命中。独立壁纸缓存同样静态命中。`[已验证-P1]`
3. **"动态场景优先关闭缓存"**：**上游只提供全局 `useBlurCache` 开关**（`index.ts:286`），无法只关 scene 路径而不关 wallpaper 路径。若滚动/动画期间把全局开关置 false：玻璃元素每帧全量 blur（独立容器也失去缓存）→ 需实测性能；若保持 true 仅在内容变化时 `clearBackdropBlurCache()`：滚动/动画每帧内容变化 → 等价于每帧清空 + 每帧 miss；且 R-26 的 `isScrolling` 判定在多元素下不可靠。
4. **R-26 多元素缺陷**：`resolveBackdropTex` 是逐元素调用的，`_lastBlurCacheScrollY` 在首个场景玻璃处被更新，同帧第二个场景玻璃会误判为"未滚动"并可能命中旧缓存（旧模糊背景）。`[源码推导]`；**第九轮决定：保留 R-26，S3 前必须复现与验证，见 8.5.3–8.5.6**。最小候选修复（仅在验证确认后评审）：在每帧 `render()` 开始时统一计算一次 `sceneScrollChanged = scrollY !== lastRenderedScrollY`，`resolveBackdropTex` 只读该标志——属于渲染核心小改动，需单独审查并登记。
5. **场景内容变化（非滚动，如颜色/文字/元素增删）**：缓存不会自动失效（R-21 `[已验证-P0]`）；必须由 Stage 统一 `clearBackdropBlurCache()`（或临时 `useBlurCache=false`）。
6. **结论**：**不得把"关闭全部 blur cache"作为未经验证的最终解决方案**；须按 8.5.4/8.5.5 给出按场景的策略并在 S3 前实测。

**8.5.3 R-26 最小复现规格（D5，要求 S3 前完成）** `[待实现验证]`

> 本轮不写代码；以下为必须在实施阶段执行的复现步骤与记录要求。

1. **环境**：调试页或独立实验页（可用 P0 lab 模式），单个 Stage/Renderer（或现有 lab renderer）；DPR=1 优先，排除 DPR 变量。
2. **元素**：
   - 场景元素 2 个：例如 `p0-bar-a`（覆盖玻璃 A 背后的区域，纯色红 `#ff0000`）与 `p0-bar-b`（覆盖玻璃 B 背后，纯色蓝 `#0000ff`），rect 互不重叠、分别位于两个玻璃中心下方；
   - 玻璃元素 2 个：`gA`、`gB`，均 `kind:'button'`（或 `glass-shape` 非排除类）、`independentBackdrop:false`、`blurRadius:8`（≥0.5）、`blurDownsample` 默认 4、`useBlurCache:true`、`useKawaseBlur:true`，其余必填字段齐全（参考 `06` §4.2 / `07`）；
   - 元素顺序：场景元素在前（layer scene），`gA` 在 `gB` 之前（固定顺序，确保 `gA` 是第一个被 `resolveBackdropTex` 处理的场景玻璃）。
3. **步骤**：
   - a. 首次渲染稳定后（预热至两个 cache key 均存在），记录 `backdropBlurCache` 中的 `scene_gA_8_k`、`scene_gB_8_k`，以及 `gA`/`gB` 的像素基准（A 背后红、B 背后蓝）。
   - b. **变体 1（仅内容变化，R-21 对照）**：不滚动；用 `setElements` 把 B 背后的色块改为绿色（A 背后红不变），**不调用** `clearBackdropBlurCache()`；等待渲染后读两块像素。按源码当前行为，二者都可能命中旧缓存（属于 R-21 已记录行为，非 R-26 专项）。
   - c. **变体 2（滚动 + 内容变化，R-26 重点）**：恢复初始状态并重新预热 cache；同一帧内同时：
     - 改 B 背后色块为绿色（A 背后保持红或改黄均可，便于观察）；
     - 调用 `renderer.setScrollY(2)`（或触发一次真实 window 滚动让 Stage 同步 `setScrollY`）；不调用 `clearBackdropBlurCache()`。
     等待该帧渲染完成后读两块像素与缓存命中情况。
   - d. **变体 3（仅滚动）**：纯滚动（`setScrollY(2)` / 场景含 `scroll:true` 元素），不实时改色，验证同帧 `gB` 是否复用 `scene_gB_8_k` 缓存（可通过缓存条目是否被复用/`lastBlurStats` 或 `resolveBackdropTex` 调试探针判定；像素变化可通过把色块边界放在 `gB` 下实现）。
   - e. **对照组**：相同操作前调用 `clearBackdropBlurCache()`；两块玻璃都应看到新场景（验证复现方法本身有效）。
   - f. 记录：`backdropBlurCache` 键集合与条目对象是否被复用、每块玻璃像素、帧内 `resolveBackdropTex` 调用顺序（`gA` 先于 `gB`）、`scrollY`、`_lastBlurCacheScrollY`（只读调试输出）。像素读取注意 `06` §9.2：显式绑定 FBO、Y 翻转 `fboH-1-cy`、在 `render()` 后读取 FBO 而非默认帧缓冲；数值仅为辅助，截图/录屏为主证据。
4. **通过/失败判定**：
   - **R-26 确认（失败）**：`gB` 输出仍为旧颜色/旧位置，或 `gB` 命中 `scene_gB_*` 缓存而其上方场景已变化/滚动；记录为 R-26 已复现。
   - **未复现**：两块玻璃均随场景更新；记录环境与源码版本，保留结论。
   - 另测对照组：调用 `clearBackdropBlurCache()` 后两块都应更新（验证复现方法本身有效）。
5. **证据留存**：`migration-docs/qa/` 下新增记录（像素采样数值、缓存 key 快照、截图），失败时附最小复现步骤与源码行；不得只在文档写"已注意"。

**8.5.4 如何区分缓存命中与场景更新 / 验证第二个玻璃** `[待实现验证]`

- **缓存命中判据**（不改代码的观测手段）：
  - 查询 `renderer.backdropBlurCache.has('scene_gB_8_k')` 及条目存在时机（首次渲染后 vs 变化后是否仍相同对象/纹理）；
  - 包装/记录 `renderer.resolveBackdropTex` 返回值中的 `cacheHit`（或 `lastBlurStats`，如可用）——仅在测试页/调试探针中读取，不进入业务代码；
  - 记录 `backdropBlurCache.size` 与键集合在两次渲染间的 diff；
  - 像素判据（主证据）：场景颜色 A（红）↔ B（绿）切换后，读取玻璃内部**中心/自定义标记点**颜色，与预期颜色做阈值比较；建议使用高对比纯色块 + 关闭色散或记录颜色通道以免干扰。
- **验证第二块玻璃是否采样旧场景**：
  - 两块玻璃的缓存 key 不同（`scene_gA_8_k`、`scene_gB_8_k`）；只改第二块背后的颜色，第一块背后不变；若仅第二块仍为旧色 → 直接证明第二块缓存未失效；
  - 交换元素顺序（先 `gB` 后 `gA`）再测：若"旧的"跟随第二个元素变化，则可判定为"逐元素滚动判定"的缺陷而非单个 id 问题；
  - 读 `_lastBlurCacheScrollY` 与调用顺序日志作为根因证据（仅调试读取）。
- **注意**：`[已决策-第九轮]` 复现与验证属于 S3 前置门，未完成不得进入 S3。

**8.5.5 哪些场景可用/应关闭缓存** `[源码确认]` + `[源码推导]`（需实测确认）

| 场景 | 建议 | 依据/条件 |
|---|---|---|
| 静态页面、无滚动/动画、场景元素未变化 | **允许缓存**（scene + independent） | 缓存 key 与内容稳定；`[已验证-P1]` 底栏独立路径静态命中 |
| 持续滚动页面（scene `scroll:true` 元素） | S3 前：多块场景玻璃场景下**不得依赖现有 scene cache**；完成 R-26 修复/验证后按验证结果启用；未修复前需采用经验证替代方案（例如该阶段关闭缓存并记录 frame time 代价） | `isScrolling` 逐元素判定（`:419-420`）；全局 `useBlurCache` 限制（`index.ts:286`） |
| 持续动画/背景持续变化（如 P0 2Hz 纹理） | 关闭缓存或每帧内容变化时按失效规则处理；必须实测 | R-21 内容变化不自动失效；`clearBackdropBlurCache` 每帧代价大 |
| 仅指示器/按压弹簧变化（其他场景不变） | **不清理缓存** | 指示器被排除在可分离模糊外；`[已验证-P1]` 决策 4 |
| 静态 + 单块场景玻璃 | 可用缓存（仍需按 R-26 复现结果确认多元素判定；单块不触发"第二块"问题） | `[源码推导]` |
| 多块场景玻璃静态 | 可用缓存（但需验证首次填充 miss 限流 `blurCacheMissesPerFrame=1` 下的逐帧填充行为，避免"首帧缺模糊"误判为缓存 bug） | `[源码确认]` `index.ts:529` |

> 结论：缓存策略必须**按场景分类并实测**；不得以"全局永久关闭 `useBlurCache`"作为最终方案（D5）。

**8.5.6 Stage 统一缓存失效管理（设计，本阶段不实现）**

1. **唯一入口**：只有 Stage/Host 的缓存协调器可调用 `clearBackdropBlurCache()`；业务组件不得各自调用（P1-2 的 `applyElements` 中调用属于当前特例，迁移后上移）。
2. **触发条件**：
   - 注册表场景变化：`scene` layer 元素增/删/改（配置签名变化）且内容确实变化 → 清缓存一次 + 由 `setElements` 触发重绘（不重复 `requestRender`）；
   - 背景/底图替换：`loadWallpaperFromSource` 内部已清缓存（vendor 行为），Stage 不重复清；
   - resize 实际尺寸变化：`resizeFBOs` 内部已清（`methods-fbo.ts:244-246`），Stage 不重复清；
   - 滚动：**不**每帧调用 `clearBackdropBlurCache()`；按 8.5.5 的策略（修复/验证后使用 scene cache 跳过规则，或切到经验证的缓存关闭模式）；
   - 指示器/按压/弹簧：不清理；
   - 所有 owner 注销：仅当最后一个场景元素变化时才触发，不因单个玻璃注册/注销清空整场景缓存（除非其变化改变了场景内容）。
3. **观测**：协调器在 DEV 记录 `backdropBlurCache` 命中/失效事件与调用栈来源，供 R-26 验证。
4. **R-26 门**：S3 启动前必须完成 8.5.3/8.5.4 的复现记录；若源码缺陷确认，决定"最小 patch（每帧统一滚动判定）"或"经实测的替代策略"二者之一，并记录在案；未解决前 S3 不启动。



## 9. TabBar 迁移专项（P1-2 → 统一舞台）

### 9.1 保留的行为基线（P1-2 验收项，迁移后必须全部回归）

`[已验证-P1]`（`qa/p1-2-tests.txt`）：
- `route.name → selectedIndex`（`TabBar.vue:17-18`；当前契约 `09` §9.1）；
- 直接刷新 `/book`、`/mine` 首帧落位（不播放 0→index）；
- 切换/反向/快速切换弹簧曲线与最终位置；
- 点击当前 tab 不重放；
- hideTab 卸载、返回后按当前路由直接落位；
- WebGL 失败/context lost 回退普通 DOM 底栏（padding 10px、白底 .95、blur(14px)、无 canvas）；
- 多次进出 0 泄漏；空闲 rAF 0；
- 16px 全透明 mask、HEADROOM、按压裁切为已知限制（本轮不改）。

### 9.2 目标形态与拆分

```
TabBar.vue（保留）
  ├─ route.name → selectedIndex（不变）
  ├─ DOM nav/图标/文字/点击（不变）
  ├─ tabbar--glass 背景透明/40px padding（不变）
  └─ <TabBarAdapter/>（替代 GlassTabBarCanvas + useGlassTabBar 的建 host 部分）
        ├─ 从 GlassStage inject 只读句柄
        ├─ register('tabbar', { layer:'fixed', elements:[container, indicator], groupIds:['tabbar'] })
        ├─ selectedIndex 变化 → stage.setTabSelected('tabbar', idx, 3)
        ├─ measured DOM rects → 转换为舞台坐标（§7.1）
        └─ unregister('tabbar') on unmount；失败时使用既有 DOM 回退
```

- 删除：`GlassTabBarCanvas.vue` 的 fixed canvas、`use-glass-tabbar.js` 中创建 host / 生成 wallpaper / resize / dispose 逻辑；它们迁入 Host/Stage。
- 保留：`use-glass-tabbar.js` 中纯几何/元素构造函数（可移入 `TabBarAdapter` 或复用）与 `selectedIndex` 同步规则（`09` §9.1.3–9.1.4），但 renderer 调用改为 stage 句柄，且只保留一份"首次同步"逻辑（Host 尚未 ready 时的 pending 处理）。
- 坐标转换：舞台左上 = 舞台 rect 左上；底栏固定 → `rect.y = navRect.top - stageRect.top + 元素内部 y`（`canvas.y` 偏移不再有 HEADROOM 语义，见 §9.3）。

### 9.3 mask / HEADROOM 是否还需要？

| 项 | 当前（小 canvas） | 统一舞台后 | 结论 |
|---|---|---|---|
| HEADROOM 16px | 为指示器按压溢出预留；同时被顶部 16px mask 全部透明化，导致顶部按压仍裁切（P1-2 实测 press .954/scaleY 1.335 上裁 4.38px、下裁 4.88px） | 舞台上不再需要为底栏单独留 headroom：canvas 覆盖整个视口高度，指示器上方是舞台内其它区域（若 z0 舞台）或 DOM 遮挡（F-4） | **HEADROOM 可删除**；但底部：底栏贴视口底，指示器按压缩放超出视口底的部分仍会被视口裁切（canvas 到视口底即止），无法通过 headroom 解决 |
| 16px 全透明 mask | 用于避免不透明 canvas 盖住 BookBar 底部 15.5px（`qa/p1-1-measurements.txt`） | 舞台上不再用局部 canvas/mask：BookBar 是否被遮挡取决于 z 序（BookBar z90 在舞台 z0 之上 → 不会被盖）；底栏区域由 DOM 文字层级决定（F-4） | **mask 可删除**；但删除前必须确认 F-4 方案不会引入新的 DOM 遮挡 |

`[源码推导]` + `[待实现验证]`：迁移时需重新截图验证"无黑边/白底板/按压裁切"；按压顶部裁切预计消失，底部仍存在（视口边界）。

### 9.4 单例下的 toggle 状态残留与最小清理接口（F-9 / D4）

**9.4.1 源码事实与问题**（保留第八轮记录）：

- 当前 P1-2 的"从 hideTab 返回直接落位"依赖**卸载销毁 renderer → 新 renderer 的 `toggleStates` 为空 → `ensureToggleState(initialFraction=index)`**（`use-glass-tabbar.js` dispose；`methods-toggle.ts:62-63`）。`[已验证-P1]`
- 单例后 renderer 不销毁；`toggleStates['tabbar']` 保留上次 fraction（例如离开时是 0，进入 `/mine` 后状态已存在，`ensureToggleState` 只更新 pressedScale/span（`methods-toggle.ts:96-100`），`setTabSelected` 发现 `targetFraction(0) !== 2` → 进入动画，**首帧不会直接落位**）。`[源码推导]`
- 全 vendor 无 `toggleStates.delete/clear`（`[源码确认]`）；`setElements` 移除元素只清 `buttonStates/fgTextures/fgDirtyIds/elFboCache`（`methods-elements.ts:156-166`），`toggleStates` 会一直保留到 renderer dispose。
- 现状影响范围：S1 期间旧底栏仍独立 canvas（每次路由 hideTab 卸载销毁自己的 renderer），问题暂不出现；**该问题在 S3 将底栏迁入常驻 Stage 时必然出现**（D4 前置）。

**9.4.2 设计要求（D4，第九轮确认）** `[已决策-第九轮]`

1. **设计最小化的状态清理接口**（具体 API 名称与实现方式在实施前进一步确认，见 9.4.4）；
2. **不直接清空整个 Renderer 的 `toggleStates`**（不得用 `toggleStates.clear()`/整个 Map 重建）；
3. **不影响其他仍注册的玻璃组件**：清理必须是 **按 `groupId` 精确作用域**，其他 group 的 fraction/press/scale/velocity 不受影响；
4. **保留 P1-2 已验证的首次路由落位行为**：从 hideTab 返回任意 Tab 路由时，指示器首帧直接位于目标 index（不播放旧 fraction → 新 index 的横向动画）；
5. 区分"删除组"与"重置组"：删除用于注销后完全释放；重置用于保留 group 配置但把动态状态归零到指定初始值；
6. 幂等、对不存在的 group 安全；不触发渲染器重建、不释放 FBO/program；
7. 若需新增 vendor API，属于最小 patch：登记 `vendor/VENDOR.md` §3、生成独立 diff、单独审查，不改动画参数或 Shader。

**9.4.3 候选最小接口形态（设计草案，名称与签名待实施前确认）**

| 候选 | 形态（示意） | 语义 | 备注 |
|---|---|---|---|
| **方案 A：重置单组** | `resetToggleGroup(groupId, initialFraction)` | 若存在该组：`fraction = targetFraction = fractionVelocity = initialFraction?` 详见下方语义表；press/scale/velocity 全部归零/回到静止；不触碰其他 group | 不要求 group 已存在；适合"注销时保留 group 复用"与"重挂即时落位" |
| **方案 B：移除单组** | `removeToggleGroup(groupId)` | 从 `toggleStates` 删除该 group（等价于从未创建）；下次 `ensureToggleState` 以新 `initialFraction` 重建 | 适合注销清理，防止 map 增长；重建后首帧落位依赖 `ensureToggleState(initialFraction=index)` |
| **方案 C：适配层自建新 groupId** | 每次挂载使用新 groupId（如含递增 id） | 新 groupId 首次创建即 `initialFraction=index`，无需 vendor 改动 | **不推荐**：`toggleStates` 无清理会随挂载次数增长（R-25 内存残留），且与 §5.4 稳定命名规则冲突；仅作为无法接受最小 patch 时的兜底讨论 |
| 不推荐 | 直接改 `renderer.toggleStates` 内部字段 | 无公开 API 的耦合写法，上游升级易碎 | 禁止作为长期方案 |

**方案 A 的重置语义（若采用，必须逐字段明确；下表为设计要求，不是已定实现）**：

| 字段 | 重置后的值 | 说明 |
|---|---|---|
| `fraction` / `targetFraction` | 传入的 `initialFraction`（默认 0；对 tabbar 传当前 `selectedIndex`） | 首帧落位 |
| `fractionVelocity` | 0 | 不带着旧速度 |
| `pressProgress` / `pressVelocity` / `targetPress` | 0 / 0 / 0 | 不继承按压 |
| `scaleX` / `scaleY` 及速度、目标 | 1 / 1 / 0 / 1 / 1 | 不继承旧缩放 |
| `velocity` / `velocityVelocity` / `targetVelocity` | 0 | 速度拉伸归零 |
| `panelOffset` 及速度、目标 | 0 | 面板偏移归零 |
| `isDragging` / `trackVelocityAfterRelease` | false | 不处于拖拽（P1 不做拖拽） |
| `velocityTracker` | `resetTracking()` | 清历史采样 |
| `lastFractionForVelocity` / `lastFractionTime` | `initialFraction` / 0 | 与首次创建一致 |
| `pressedScale` / `valueRangeSpan` | **保留**（不重置） | 由元素语义决定 |
| 渲染调度 | 必要时 `markGroupDirty(groupId)` / `requestRender()`（按调用时机决定；首次同步发生在 `setElements` 之后、首帧 rAF 之前，已有一次渲染） | 不得造成二次重复 `requestRender` 滥用 |

> 上述字段取自 `methods-toggle.ts:57-96` 的 `ToggleGroupState` 结构与初始化值；实施前必须按真实源码逐项核对，避免遗漏字段。

**9.4.4 目标流程与待确认点（实施前确认）** `[待实现验证]`

- **TabBar 迁移后的首次同步流程（设计）**：
  1. `TabBarAdapter` 挂载/注册 `tabbar:container`、`tabbar:indicator` 到注册表（群组 `tabbar`）；
  2. Stage 提交 `setElements` 后，adapter 调用 `stage.syncTabSelected('tabbar', selectedIndex, 3)`；
  3. Stage/Adapter 在首次同步前，若 group 已存在且与当前 `selectedIndex` 不一致/存在残留状态：调用方案 A（按目标 index 重置）或先方案 B 删除；随后 `setTabSelected(groupId, index, 3)` 命中 `targetFraction === tabIndex` 早退（`methods-tabs.ts:54`）→ **首帧直接落位、无动画**；
  4. 后续路由变化仍走 `setTabSelected`（弹簧动画不变）。
- **组件注销**：在 `unregister(ownerId)` 时，adapter 可调用方案 B 移除自己的 groupId（可选）；若选择保留 group（方案 A），需接受 map 稳定复用。不得清除其他组。
- **仍在实施前确认的问题**：
  - API 最终名称/签名（A/B 或两者都提供？是否放入 vendor patch 还是 Renderer 外部 helper？）
  - 若走 vendor patch：文件归属（建议 `methods-toggle.ts` 或新方法模块）、diff 范围、`VENDOR.md` 登记、回归测试方式；
  - 重置时是否需要 `markGroupDirty`/`requestRender`，如何避免与 `setElements` 的 `requestRender` 重复；
  - 是否需要对已存在的 `toggleStates` 做"仅在注册后首次同步时重置"的调用时序保护（防止打断正在进行的动画——P1 无拖拽，但 P2 可能有）。
- **验证**：单例下 `#/book → #/checkin → #/mine`，检查注册/同步后首帧 `fraction === 2`、`target === 2`、`animRafId === null`（P1-2 验收同款断言）；另验证同时存在另一 group（如 sheet）时其 fraction/press 不被影响。

### 9.5 底栏与页面 Scene 的折射关系

- 当前底栏容器 `independentBackdrop:true`（`use-glass-tabbar.js` 元素构造）→ 走 `wallpaper_*` 缓存，折射的是底栏小 canvas 的合成渐变，与页面内容无关。
- 迁入舞台后：
  - 若保持 `independentBackdrop:true`：仍然采样整张舞台 wallpaper（S1 的底图），仍不折射页面内容；
  - 切 `independentBackdrop:false`：采样 Scene FBO——但底栏在 `fixed` 层、排最后，Scene 此时包含它之前的所有页面元素（若 S2 已迁移卡片/表面）。**DOM 文字不在 Scene，因此不会出现在玻璃里**（决策 3 已记录）。
  - 滚动时底栏固定（`scroll:false`），Scene 中滚动元素按 `scrollY` 重绘；底栏玻璃看到的场景每帧变化 → 触发 F-6/R-21 缓存问题（§8.5），需按策略处理。
- 底栏容器 `blurRadius 8` + `independentBackdrop:false` → 进入 scene 缓存；每次滚动都会因内容变化而失效，建议滚动期关闭缓存（需实测）或依赖修复后的每帧滚动判定。

### 9.6 失败回退

- Stage 级 `failed` → 所有 adapter 收到通知：TabBar 把 `glassEnabled=false`（沿用 `tabbar--glass` 移除 → DOM 恢复原样式）、adapter unregister；`GlassStage` 保留空 canvas 或卸载（建议保留但透明/空，避免路由切换时 canvas 消失引起布局无关变化；实际由 Stage 决定）。
- 局部失败（某 owner 注册失败/参数错误）不应影响其他 owner；可在 dev 下抛错并跳过该 owner。

---

## 10. 性能与内存预算

### 10.1 常驻 FBO 数量模型（`[源码推导]`，基于 `methods-fbo.ts:96-246`）

默认 `blurDownsample=4`、`dynamicBlurDownsample=false`、`useKawaseBlur=true`。
设舞台设备像素 `W = round(460*dpr)`、`H = round(vh*dpr)`，`ds = min(4*dpr, 64)`（dpr≤2 时：dpr1→4，1.5→6，2→8）。

| 组成 | 数量 | 尺寸 |
|---|---|---|
| `fboA/B` | 2 | 全分辨率 W×H |
| `tabsBackdrop` | 1 | 全分辨率 |
| `wallpaperBlur` | 1 | 全分辨率 |
| `blurFboA/B` | 2 | 全分辨率（scratch，注释要求必须全分辨率） |
| `highlightMask` | 1 | 全分辨率 |
| `dialogBackdrop` | 1 | 全分辨率 |
| `bgOnly` | 1 | 全分辨率 |
| `dsBlurLevels`（pow2 1..ds） | 2×L（L = floor(log2 ds)+1） | 每级 2 张：1/d² 分辨率；含 d=1 的 2 张全分辨率 |
| `dsBlurFboA/B`（legacy） | 2 | floor(W/ds)×floor(H/ds) |
| **合计（常驻）** | dpr1: **17**；dpr1.5: **17**；dpr2: **19** | — |

全分辨率 FBO 数量均为 **11**（9 + d=1 的 2 张）。

实测对照 `[已验证-P1]`：P1-1 首次挂载（460×81.5，DPR1）`createFramebuffer 19`（常驻 17 + 2 个按需缓存/copy FBO）、`createTexture 24`（17 FBO 纹理 + wallpaper + dummyTex + SDF×2 + 缓存纹理等），与模型一致。

### 10.2 显存估算（RGBA8，无 mipmap；1 MiB = 1024² 字节）

等量全分辨率张数 ≈ `11 + 0.5(1/2 级) + 0.125(1/4 级) + … + legacy` ≈ **11.7 张**（dpr1 = 11.75，dpr1.5 ≈ 11.68，dpr2 ≈ 11.69）。

| 视口高 CSS | DPR | canvas 像素 | 单张全分辨率 | 常驻 FBO 显存（×11.7） |
|---|---|---|---|---|
| 640 | 1 | 460×640 | 1.12 MiB | **13.2 MiB** |
| 640 | 1.5 | 690×960 | 2.53 MiB | **29.5 MiB** |
| 640 | 2 | 920×1280 | 4.49 MiB | **52.5 MiB** |
| 800 | 1 | 460×800 | 1.40 MiB | **16.5 MiB** |
| 800 | 1.5 | 690×1200 | 3.16 MiB | **36.9 MiB** |
| 800 | 2 | 920×1600 | 5.62 MiB | **65.6 MiB** |
| 900 | 1 | 460×900 | 1.58 MiB | **18.6 MiB** |
| 900 | 1.5 | 690×1350 | 3.55 MiB | **41.5 MiB** |
| 900 | 2 | 920×1800 | 6.32 MiB | **73.8 MiB** |

> 以上为**理论显存下界**（只算常驻 FBO），不含浏览器合成开销、GPU 驱动开销、其它页面资源；不代表设备可用内存。`[源码推导]`

### 10.3 附加开销（另计，`[源码推导]`）

| 项 | 估算 |
|---|---|
| wallpaperTexture（舞台底图） | 若与舞台同尺寸：+1 张全分辨率（dpr2/800 高 ≈ 5.6 MiB）；若合成纹理只按小尺寸（如 512²）生成则更小 |
| `backdropBlurCache` | 条目尺寸由 `blurTexture` 输出决定（默认 `ds=4*dpr` 下约 1/ds² 全分辨率：dpr2 1/64≈0.088 MiB/条；dpr1 1/16≈0.088 MiB/条）；上限 64 条 ≈ 5.6 MiB，加 FBO 池；启用 `dynamicBlurDownsample` 时小半径可能用 d=1 全分辨率级（`index.ts:343` 默认 false） |
| `continuousSdfPool` | 每个唯一 `(w,h,r,dpr)` 一张 `texSize²` RGBA；`capsuleSdfQuality=0.5`、`noContinuousSdf=true` 时：388×64 容器 → base 1024 → tex 512² ≈ **1.0 MiB**；126×56 指示器 → dpr1 128²≈64 KiB / dpr2 256²≈256 KiB；每多一种卡片尺寸再+1 MiB 级别；CPU 侧 maskCache 有字节预算（`continuous-mask.ts` 注释） |
| `fgTextures` | 每个文字/图标元素 `rect.w*dpr × rect.h*dpr` RGBA；例：12 个平均 160×40 CSS 元素 @dpr2 ≈ 1.2 MiB；大段文字更多 |
| `elFboCache` | 仅 `perElementFbo` 开启时（默认 false，`index.ts:448`）；P2 若开启需另计 |
| `strokeMaskCache` / `innerShadow` 等 | 随元素数量增长，通常 <1 MiB 级 |

**综合量级**：460×800、DPR2 下"常驻 FBO + 缓存 + SDF + 少量文字"预计 **75–85 MiB 量级**（不含浏览器自身开销）`[源码推导]`；460×800、DPR1 约 20–25 MiB。**未在 iOS 真机测量**；`05` R-15/R-23 仍未关闭。

### 10.4 操作成本与建议

| 操作 | 成本 | 建议 |
|---|---|---|
| 首屏初始化（19 Program 编译 + 首个 canvas/resize/FBO 创建 + 首帧） | 未做冷启动基准；P0/P1 仅记录 ready 日志 | P1-3 实现阶段加 `performance.now()` 打点，形成基线 |
| `resize()` | 删除/重建 17–19 个 FBO + 清 elFboCache/blur cache + 标记全脏 + 重绘 | 只在实际尺寸变化时调用（vendor 已判断）；地址栏伸缩场景需防抖/策略（§7.3） |
| 滚动重绘 | 每帧整屏 Scene 重绘 + 玻璃 pass + blur（若缓存失效） | 滚动期关缓存前必须实测 frame time；避免每帧 `clearBackdropBlurCache()` |
| 多玻璃同屏 | 每帧全屏场景 + 每元素 pass + 每帧最多 1 次 blur cache miss | 冷启动避免同帧多元素同时 miss；考虑预热/分帧 |
| `clearBackdropBlurCache()` | 删除全部缓存纹理/FBO 并清池 | 仅用于场景内容/集合变化与 resize；不用于滚动每帧 |
| DPR | 影响 FBO 面积（平方）与 SDF/文字纹理 | P0/P1 用 `min(devicePixelRatio, 2)`；是否上限 2 需显存评审（vendor 默认 3） |

---

## 11. 风险清单（继承 + 新增）

继承（不删除原文，`05` 同步登记）：

| 编号 | 风险 | 状态/说明 |
|---|---|---|
| R-21 | 场景模糊缓存不随场景内容失效 | `[已验证-P0]` 未修复；Stage 统一清理，滚动策略见 §8.5 |
| R-22 | 真机触摸未验证 | `[待真机验证]`；全局 pointer 路由未设计 |
| R-23 | iOS Safari 全链路未验证 | `[待真机验证]`；新增显存/上下文限制风险 |
| R-15 | 显存占用 | `[源码推导]` 量化见 §10 |

新增（本轮，同步写入 `05`）：

| 编号 | 风险 | 证据 | 缓解 |
|---|---|---|---|
| **R-24** | **单 canvas 底部舞台 + DOM 文字 + 原生滚动遮挡矛盾**（F-4） | `[源码确认]` + `[源码推导]` | **已定方向 F4-B（§0 D3 / §6.4）**：页面主要视觉表面逐步入 Scene，DOM 文字/图标留上层且不折射；F4-C 仅过渡、非最终；残余"固定玻璃 vs 滚动 DOM 文字"在 S1/S2 原型截图验证（§6.4.4） |
| **R-25** | **单例下 toggle 组残留/继承**：`toggleStates` 无清理 API；`hideTab` 重进首帧会动画 | `[源码确认]` 全 vendor 无 delete；`[已验证-P1]` P1-2 依赖卸载重建 | **D4 已定要求（§9.4）**：按 groupId 的最小清理接口（reset/remove，名称待定），不清空整个 `toggleStates`、不影响其他组、保留首帧落位；S3 迁移底栏前必须落地并验证 |
| **R-26** | **多元素场景模糊缓存滚动判定缺陷**（F-6） | `[源码推导]` `:419-420` | **D5：保留并在 S3 前门禁验证（§8.5.3–8.5.6）**：最小复现（两块场景玻璃 + 滚动/改色）、区分缓存命中与场景更新、按场景定缓存策略、Stage 统一失效；禁止未经验证地"全部关闭缓存" |
| **R-27** | **全局 resize / `100dvh` 抖动导致整批 FBO 重建** | `[源码确认]` `resizeFBOs`；`[待真机验证]` | 高度策略防抖；真机地址栏/键盘/横竖屏测试；必要时固定 stage 高度 |
| **R-28** | **全舞台显存与初始化成本**（460×800 DPR2 常驻 FBO ≈65.6 MiB 级 + 附加） | `[源码推导]`；`[待真机验证]` | dpr 上限 2、减少 SDF 尺寸种类、避免不必要的 fg/SDF 缓存增长、真机内存基准 |
| **R-29** | **单例失败半径扩大**：context lost/init 失败影响全应用玻璃；无自动恢复 | `[源码确认]` 无 auto recover；`[已验证-P1]` 单组件回退 | 全局失败状态 + 统一 DOM 降级 + 显式 `reinit()`；不在 P1-3 实现自动恢复 |
| **R-30** | **全局开关语义冲突**：`setBackgroundColor` 使所有 independent 失效；`useBlurCache` 无法按路径关闭；`blurCacheMissesPerFrame=1` 全局限流 | `[源码确认]` | 仅由 Host 设置；S1 用 wallpaper 替代 backgroundColor；缓存策略与多元素性能按 §8.5 验证 |

> `05` 已同步登记 R-24..R-30（第九轮补充了 R-21–R-30 状态与处理阶段表）；不删除任何既有风险。

---

## 12. 分阶段迁移与验收计划（第九轮修订）

> 第八轮文档中的 `P1-4a / P1-4b` 临时编号合并入 **S1**；S1–S4 的阶段边界与 §8 一致。**当前：P1-3 决策收尾完成（第九轮），S1 尚未开始。**

| 阶段 | 内容 | 前置 | 验收 / 门 | 回退 |
|---|---|---|---|---|
| **P1-3 审计**（第八轮） | `10` 初版审计 + `03/05` 同步 | — | 已完成（`f75e275`） | — |
| **P1-3 决策收尾**（第九轮） | D1–D5 写入、F-4/F-9/R-26 方向与 S1–S4 边界修订、§15 前置清单 | 第八轮文档 | 本轮文档评审通过 | — |
| **S1 全局 Glass Stage 基础设施**（未开始） | 唯一 Stage canvas/context/renderer（Host）；注册表；生命周期/失败回退；resize/DPR；滚动同步；缓存协调入口；调试/监控；旧底栏兼容（仍用 P1-2 小 canvas） | 本轮评审通过；§15 清单评审 | ① Stage 调试元素验证 §8.1 全部验收项；② P1-1/P1-2 回归；③ 1 Stage canvas（旧底栏过渡另计并标注）；④ 构建/无泄漏/空闲 rAF 0；⑤ 不迁移页面内容 | 开关禁用 Stage，页面与 P1-2 底栏不变 |
| **S2 页面基础视觉内容进入 Scene**（未开始） | 背景/渐变、卡片/面板/色块/固定条底色进入 Scene；DOM 文字/图标留上层 | S1 门通过 | §8.2 验收（对齐/视觉回归/滚动/不折射清单/§6.4.4 记录） | 每项表面独立回滚 + Stage 开关 |
| **S3 页面玻璃元素接入统一 Scene FBO**（未开始） | 玻璃切 `independentBackdrop:false`；缓存策略；R-26 验证；底栏迁移（去旧 canvas） | S2 门通过；**R-26 门（§8.5.6）**；D4 接口落地评审；§6.4.4 验收结论 | §8.3 验收（静态/滚动/多玻璃/底栏 P1-2 回归/单 canvas） | 单元素回 A 模式；底栏按提交回退 P1-2；Stage 开关 |
| **S4 可选文字/图标 Canvas 化**（未开始） | 评估并迁移文字/图标到 renderer text | S3 稳定 | §8.4 验收 | DOM 文字层开关 |

门禁原则：上一阶段验收未通过不得进入下一阶段；S1 只做基础设施，不提前迁移页面视觉内容；R-26 与 D4 未完成不得进入底栏迁移/S3。

---

## 13. 尚待确认的技术问题（附验证方法）

| 编号 | 问题 | 影响 | 验证方法 | 建议 |
|---|---|---|---|---|
| Q1（F-4） | 单 canvas 底部舞台如何解决 DOM 文字/卡片在滚动时覆盖玻璃？ | 底栏能否迁入统一舞台、滚动模型是否保持决策 2 | 方向已定 D3=F4-B（§6.4.1）；剩余验证：S1/S2 原型中在 `/book`、`/` 滚动截图，记录 DOM 文字位于固定玻璃上层的实际观感（§6.4.4） | **已决策方向**；残余视觉关系作为 S1/S2 验收记录；不把 F4-C 视为最终架构 |
| Q2（F-9） | 单例下 `toggleStates` 无法清理，TabBar `hideTab` 重进首帧动画 | P1-2 验收回归 | 方向已定 D4（§9.4.2）；单例下 `#/book → #/checkin → #/mine`，读取首帧 `fraction/target/animRafId`；API 名称/签名未定（§9.4.4） | **已决策要求**；最小清理接口待实施前确认名称与 patch 归属 |
| Q3（F-6） | 多场景玻璃滚动时缓存误命中 | S3 正确性 | 按 §8.5.3 最小复现（两块场景玻璃 + 滚动/改色），按 §8.5.4 判据区分缓存命中与场景更新 | **保留 R-26（D5）；S3 前必须完成复现验证，未完成不得进入 S3** |
| Q4 | 舞台高度策略（`100dvh` vs 固定高度 vs 防抖 resize） | 地址栏/键盘抖动、resize 重建卡顿 | 真机滚动页面开合地址栏/弹键盘，记录 resize 次数与帧耗 | `[待真机验证]` |
| Q5 | 页面表面/背景迁移顺序与色彩一致性 | S1/S2 工作量与视觉 | 逐块迁移前截图对比；`plain-rect` 颜色取 CSS 变量实测色差 | 先静态无玻璃区域 |
| Q6 | DPR 上限与显存上限（2 vs 3），iOS 是否触发内存回收 | 视觉清晰度 vs 稳定性 | 真机 dpr2/3 测试，内存曲线与上下文丢失率 | `[待真机验证]` |
| Q7 | safe-area/横竖屏/键盘/visualViewport 对舞台与底栏坐标影响 | 坐标正确性 | 真机矩阵测试（安全区设备、横屏、键盘弹出） | `[待真机验证]` |
| Q8 | DOM 文字是否最终迁入 canvas（S4 时机与范围） | 影响固定玻璃区域的文字呈现；F-4 方向已定 F4-B（D3），文字迁移为可选 S4 | 评估字体/字形/图标/无障碍成本（R-09）；先完成 S1–S3 | 非 P1/P2 必要工作；S3 稳定后再评估 |
| Q9 | 单例初始化时机（App 挂载即创建 vs 首个玻璃 owner 懒创建） | 首屏耗时、空闲显存 | 打点冷启动；对照空页是否创建 | 建议懒创建 + 首个 owner 触发就绪（S1 前确认） |

### 13.1 尚未解决的设计问题（需实施前确认，本轮不自行决定）

1. **F4-B 残余的视觉接受度**（R-24）：DOM 文字在 Canvas 上层时，固定玻璃区域会被滚动 DOM 文字覆盖；D3 已接受"DOM 文字上层且不参与折射"的方向，但该残余观感是否可接受需在 S1/S2 原型中截图验证后由评审确认；不改用 F4-C 作最终架构。
2. **D4 最小清理接口的最终形态与归属**：采用"重置单组"、"移除单组"还是两者；是否作为最小 vendor patch 及其文件位置/名称；不直接清空整个 `toggleStates` 是硬约束（§9.4.2–9.4.4）。
3. **R-26 的验证结果与应对**：是否确认多元素滚动旧缓存命中；确认后选择"每帧统一滚动判定的最小 patch"还是"经实测的缓存策略"；禁止未经验证地关闭全部 blur cache（§8.5.3–8.5.6）。
4. **舞台高度/键盘/地址栏策略**（Q4、Q7）：是否固定高度、防抖阈值等需真机数据后再定，不提前写死。
5. **DPR 上限与显存阈值**（Q6、R-28）：dpr 2 与 3 的取舍、iOS 真机内存上限需实测。
6. **S1 初始化时机**（Q9）：App 挂载即创建 vs 首个 owner 懒创建；影响首屏耗时与空闲显存，S1 前确认。
7. **底栏迁入 Stage 的具体时点**：按 §8.3 放在 S3 内执行并需满足 S2 门、R-26 门与 D4 接口落地；如在 S1/S2 提前迁移需另行评审，不在本轮预设。

---

## 14. 明确不在本轮实施的内容

第九轮只做决策收尾与文档修订，**明确不做**：

- 不创建 `GlassStage.vue`、`GlassRendererHost`、元素注册表、`scene-controller`、TabBarAdapter 等任何新源码文件；
- 不修改 `App.vue`、`TabBar.vue`、`use-glass-tabbar.js`、`GlassTabBarCanvas.vue`、`renderer-host.js`、任何业务视图/组件/样式；
- 不修改 `vendor/renderer`、`vendor/shaders`、`VENDOR.md` 与已有 patch（D4 所需的最小 vendor API 仅作接口设计，不在本轮写代码）；
- 不删除或重写 `01`–`09` 任何历史文档、`02`–`04` 审计证据、`07`–`09` 验收记录与 `qa/`；本文第八轮审计内容、源码依据、风险与未验证项保留（仅按 D1–D5 更新结论/阶段边界）；
- **不开始 S1**、不进入 S2/S3、不迁移页面背景/卡片/表面、不把业务玻璃切到 Scene、不删除 P1-2 旧底栏实现、不进入 P2；
- 不实现 toggle 清理接口代码、不执行 R-26 复现（仅定义复现规格与 S3 门禁）、不实现自动 context 恢复、不做拖拽、不做文字/图标 Canvas 化；
- 不改变已确认的四项既有决策（舞台 460、原生滚动、DOM 文字上层、缓存原则）与 D1–D5 方向。

---

## 15. S1 实施前置检查清单（第九轮新增；仅清单，不实现）

> 本清单是进入 S1 的门禁依据。**本轮不实现这些功能**；S1 实施时必须逐项给出"实现/验证记录"，否则不得进入 S2。所有状态当前为**未开始**。

| # | 检查项 | 必须满足的要求 / 依据 | 验证方式（S1 执行） | 状态 |
|---|---|---|---|---|
| 1 | **GlassRendererHost 职责与生命周期** | 单例持有唯一 canvas/renderer；负责创建、ready、resize、dispose、失败状态；业务组件不持有/不 dispose renderer（§4.2） | 代码评审 + 生命周期日志；单例断言 | 未开始 |
| 2 | **Renderer 创建、销毁及 context lost 处理** | dpr/blurDownsample 在首次 resize 前设置；`dispose()` 释放资源并停 rAF；Host 监听 `webglcontextlost`（preventDefault + 进入 failed）、移除监听；无自动恢复，仅显式 reinit（§3.1/§3.7、P1-1 机制上移） | GL create/delete 计数；强制 `loseContext()` 测试；重挂载测试；无残留监听 | 未开始 |
| 3 | **单一 Canvas 的 DOM 挂载位置** | Stage 挂载在 App 根、位于页面层之下（z0）、fixed、宽 `min(100vw,460px)` 水平居中、高 `100dvh`、`pointer-events:none`；不因 `.app-shell` 的 overflow/未来 transform 失效（§6.2） | DOM/CSS 检查；桌面/移动宽度截图；与 `.app-shell` 对齐测量 | 未开始 |
| 4 | **页面滚动与 `setScrollY` 同步** | 原生 window 滚动（passive + rAF 合并）→ `setScrollY(window.scrollY)`；固定元素 `scroll:false`、滚动元素 `scroll:true` 文档坐标；`setScrollY` 后调试元素位置正确（§7） | 滚动测试：`scroll:true`/`false` 调试元素像素位置；无每帧 `clearBackdropBlurCache` | 未开始 |
| 5 | **`setContentHeight` 更新时机** | 首次挂载、内容高度变化（ResizeObserver/路由切换后）更新 `setContentHeight(documentHeight)`；clamp 行为正确（§7.2） | 路由切换/动态内容后检查 `clampScrollValue` 上限与滚动范围 | 未开始 |
| 6 | **DPR 设置与 resize** | `dpr=min(devicePixelRatio,2)`（与 P1 一致，最终值评审）在首次 resize 前设置；唯一 Host 负责 resize；尺寸变化时处理 resize 重建与缓存失效；地址栏/横竖屏策略打点（§3.6/§3.7、§7.3） | DPR 记录；resize 后 FBO 尺寸/计数；真机/模拟尺寸变化记录 | 未开始 |
| 7 | **元素注册表最小接口** | `register(ownerId,{layer,elements,groupIds})` / `update` / `unregister`；owner 级隔离；id/groupId 全局唯一稳定；layer 排序（§5） | 单测/调试页：2 个 owner 同时注册，注销一个不影响另一个；冲突检测 | 未开始 |
| 8 | **元素注册、更新、注销与批量合并** | 同 tick 多次变更合并为一次 `setElements(merged)`；不在组件内直接调 `setElements`；变更后按需统一缓存失效，不重复 `requestRender`；移除后按 §5.5 记录残留（toggle 组除外——由 D4 处理）（§5.2） | 计数/日志：同 tick 多次 register/update 只触发一次 `setElements`；移除后 `buttonStates/fgTextures` 清理 | 未开始 |
| 9 | **TabBar 旧 Canvas 兼容策略** | S1 不改 `TabBar.vue`/`GlassTabBarCanvas.vue`/`use-glass-tabbar.js`；旧底栏继续使用 P1-2 小 canvas（z99），与 Stage 并存期间明确标注为 F4-C 过渡、给出退出条件（S3 迁移/移除）；P1-2 验收全部回归 | 回归 `qa/p1-2-tests.txt` 全部项；记录两 canvas 过渡事实 | 未开始 |
| 10 | **全局 Stage 初始化失败后的回退策略** | 任意初始化阶段异常（getContext/纹理/元素/resize）→ 释放已创建资源、标记 failed、通知所有调试 owner/适配层回退、无残留 Canvas/监听/全局引用；失败后禁止继续调用 renderer；复用 P1-1 的 fallback 语义（§4.2、`qa/p1-1-fallback-tests.txt`） | 注入 `getContext=null`、`texImage2D` 抛错、`loseContext()` 三种测试；页面与旧底栏仍正常 | 未开始 |
| 11 | **Renderer 全局缓存管理** | 只有 Host/Stage 可调用 `clearBackdropBlurCache`；明确触发条件（场景注册变化/背景替换/resize 由 vendor 处理/滚动不每帧清/指示器移动不清）；R-26 门禁与 §8.5 策略挂钩；不默认全局关闭 `useBlurCache` | 缓存 key/命中日志；场景变化后清理验证；记录未清/已清原因 | 未开始 |
| 12 | **显存与性能监控** | DEV 可读取：canvas 像素尺寸、FBO 数量/显存估算、dpr、resize 次数、首帧耗时（performance.now 打点）、空闲 rAF、blur cache 条目数；不得伪造设备数据；真机项标注 `[待真机验证]` | 输出一次基线记录（桌面/移动模拟）；真机待后续阶段 | 未开始 |
| 13 | **权限边界与文档登记** | 不修改 Shader/Renderer 核心参数；如 S1 需要最小 vendor API（D4）先评审并登记 `VENDOR.md`；不新建独立 Canvas 业务组件；不提前迁移页面内容（§8.1 不属于该阶段的工作） | Diff 审查（无 vendor/shaders 未登记改动）；文件清单核对 | 未开始 |

---

## 附：本轮引用的源码位置速查

| 主题 | 位置 |
|---|---|
| Renderer 构造 / 上下文 / 默认值 | `vendor/renderer/index.ts:94,98,280-354,401,442-452,507-547,948-1050` |
| setElements 整表替换与清理 | `vendor/renderer/methods-elements.ts:76-81,156-166,222-233` |
| FBO 创建 / resize | `vendor/renderer/methods-fbo.ts:96-246,268-315` |
| resize / dpr 默认 | `vendor/renderer/methods-wallpaper.ts:319-358` |
| 滚动 API | `vendor/renderer/methods-scroll.ts:23-87,89-112` |
| 渲染顺序 / 早退 / scroll 坐标 / 最终 blit | `vendor/renderer/methods-render.ts:78-81,97-110,165,184,203,230-233,320,369-370` |
| 模糊缓存（independent / scene / 排除项 / 节流） | `vendor/renderer/methods-render-glass-backdrop.ts:43-58,194-260,392-460,519-548` |
| toggle 状态 / 选中 API / 动画 | `vendor/renderer/methods-tabs.ts:41-71`；`methods-toggle.ts:54-104`；`methods-animation.ts:29-52,120-235,365-372` |
| 独立采样判定 | `vendor/renderer/methods-render-glass-transform.ts:157-245,292-295` |
| SDF 尺寸公式 / 池 | `vendor/renderer/continuous-mask.ts:176-208`；`methods-wallpaper.ts:195-260` |
| dispose | `vendor/renderer/methods-dispose.ts:16-155` |
| App / 布局 / 层级 | `src/App.vue:10-14`；`src/styles/main.css:35,72-81,93-99,171-174,237-256,312-323,379-390`；`TopBar.vue:35-47`；`TabBar.vue:17-18,85-92,114,130-137`；`GlassTabBarCanvas.vue:32-36,55-70` |
| 页面背景 | `HomeView.vue:234,554-563`；`BookView.vue:475,704-720`；`DetailView.vue:192-199`；`MineView.vue:390` |
| P1 实现与验收 | `src/liquid-glass/adapter/use-glass-tabbar.js`；`migration-docs/qa/p1-1-*`、`p1-2-*` |

---

## 第十轮修订说明（S1-A 实施后追加；历史审计结论保留）

> 本节为第十轮实施 S1-A 后的追加修订，不修改/不删除前文历史审计结论。实施与验收细节见 `migration-docs/11-s1-a-global-glass-stage-foundation.md` 与 `migration-docs/qa/s1-a-tests.txt`。

| 项 | 第十轮实际情况 | 对本文的说明 |
|---|---|---|
| 实施范围 | 第十轮任务书将 S1 拆分为 **S1-A**（全局 Stage 最小可运行骨架）并仅授权 S1-A；**S1-B / S1-C / S2 未开始** | §8.1 / §15 中的注册表、Scene、滚动同步、setContentHeight、缓存协调、完整监控、reinit 均未实现，仍为未开始 |
| 新增路径 | 实际采用 `src/liquid-glass/host/GlassRendererHost.js`、`src/liquid-glass/components/GlassStage.vue`（任务书建议路径），并修改 `src/App.vue` | 与 §8.1 计划路径 `stage/glass-renderer-host.js`、`stage/glass-stage.vue` 不同；职责与边界一致，后续以实际路径为准 |
| Host 内部状态 | 实际为私有字段：`renderer` / `canvas` / `initialized` / `failed` / `disposed` / `contextLost` + `status` / `failurePhase` / counters；`snapshot()` 仅返回纯对象、不含 renderer/gl 引用 | 与 §4.2 职责矩阵一致；未实现 §4.3 中注册表/Scene/滚动/缓存/reinit 等未授权接口 |
| 初始化时机（Q9） | 按第十轮任务书验收 A，App 挂载 `onMounted` 即创建（eager）；Q9 懒创建仍待评审 | 本轮未自行决定改为懒创建；若后续改为懒创建需在 S1-B 设计触发机制 |
| Stage 可见性 | S1-A 不加载 wallpaper/backgroundColor/elements，Stage 默认 `visible=false`（`.glass-stage` 为 `visibility:hidden`），几何/层级（fixed、min(100vw,460px)、100dvh、z0、pointer-events:none）已按 §6.2 落位 | 避免不透明 canvas 遮挡页面或改变视觉；开启可见需与 S2 的页面表面/`.page-layer` z1 层级一起评审；§6.4 的 F4-B 方向不变 |
| DPR / resize | Host 设置 `dpr=min(devicePixelRatio,2)`、`blurDownsample=4` 于首次 resize 前；监听 surface `ResizeObserver` 与 `window resize`，DPR 仅在 resize 回调中更新；未接 `matchMedia` | Q6（DPR 上限/上限策略与真机行为）、Q4/Q7（地址栏/键盘/visualViewport）仍待真机验证，未写死策略 |
| 过渡期 Canvas 事实 | 因 P1-2 旧底栏按任务书保持原样，非 hideTab 路由同时存在 **2 个 Canvas / 2 个 Renderer**（Stage `#glass-stage` + 旧底栏 `glass-tabbar-canvas` z99）；`/login` 等 hideTab 路由仅 Stage 1 个 | 属 §8.1 F4-C 兼容过渡，D1 最终单 Canvas 目标不变；退出条件仍为 S3 迁移底栏并移除旧 canvas |
| 调试探针 | `window.__glassStage`（DEV only）仅提供 `snapshot()` / `state` 只读调试信息；无 `window.__glassRenderer` | 符合 §4.3 硬约束；registry/帧计数待 S1-B/后续补充；不构成业务 API |
| §15 前置检查清单状态 | 第 1、2、3、6、9、10、13 项已在 S1-A 范围内验证（见文档 11 §9）；第 4、5、7、8、11、12 项未开始 | 仅追加状态说明，原表“未开始”历史记录保留；S1 整体尚未完成，未进入 S2 |

---

## 第十一轮修订说明（S1-B 实施后追加；历史审计结论保留）

> 本节为第十一轮实施 S1-B（全局元素注册表）后的追加修订，不修改/不删除前文历史审计结论。实施与验收细节见 `migration-docs/12-s1-b-element-registry.md` 与 `migration-docs/qa/s1-b-tests.txt`。

| 项 | 第十一轮实际情况 | 对本文的说明 |
|---|---|---|
| 实施范围 | 仅授权并完成 **S1-B**：`GlassElementRegistry`（Host 唯一持有）+ 同 tick 批量合并 + Host 唯一 `setElements` 提交入口 + D4 按 groupId 移除 + 缓存所有权边界；**S1-C / S2 未开始** | 滚动同步、setContentHeight、Scene 控制、页面表面迁移、TabBar 迁移、显式 reinit 仍未实现 |
| 新增路径 | 新增 `src/liquid-glass/host/GlassElementRegistry.js`；`GlassRendererHost.js` 增加注册表门面/提交/守卫；`GlassStage.vue` 未改（`snapshot()` 自动包含 `registry`） | §5.1 接口按实际实现收窄：`register(ownerId,{layer,elements,groupIds?})` / `update(ownerId,elements)` / `unregister(ownerId)` / `getSnapshot()` / `flush()`；`flush()` 不触碰 Renderer，由 Host 私有 commit 执行 setElements |
| layer / seq / 冲突 | 固定 `scene0 / page-glass10 / fixed20 / overlay30`；同层按单调 `seq` 升序；`update` 不允许改 layer、不改 seq；重复 register / element id 冲突 / groupId 冲突抛错且原子保留旧状态；unregister 幂等；重新 register 获新 seq | 回答 §5.1/§13 中排序与重复注册问题；groupIds 由元素 6 个 groupId 字段推导，传入 `config.groupIds` 时必须与推导集合精确一致 |
| D4 接口（Q2/D4） | 已落地最小 vendor patch：`methods-toggle.ts` 新增 `removeToggleGroup(groupId): boolean`（仅 `toggleStates.delete(groupId)`，幂等，返回是否存在）；已登记 `VENDOR.md` §3.3 与 `VENDOR-PATCH-S1B.diff` | 采用 §9.4.3 方案 B“移除单组”；未添加 `resetToggleGroup`（本轮无调用方）；unregister/update 去掉组引用后 Host 在 setElements 后清理对应组；真实 Renderer 验证首帧落位 `fraction=target=index, animRafId=null` 且其他组逐字段不变 |
| 缓存所有权（D5/R-26） | 注册表不调用任何缓存 API，只记录 plan.sceneChanged（scene 层元素 canonical 签名变化）；Host 唯一入口在提交成功后对 sceneChanged 调用 `clearBackdropBlurCache()` 一次；未修改 `useBlurCache`（保持 true） | **R-26 仍未解决**，S3 前复现硬门禁不变；§8.5.6 的按场景策略、滚动/动画/多玻璃缓存规则仍未实现，本节仅落地所有权边界 |
| setElements 副作用 | Host 每次提交所有 owner 合并排序后的完整表；其他 owner 的 `buttonStates/fgTextures/fgDirtyIds/elFboCache` 因 id 仍在表中而保留；提交失败回滚到上一次有效完整表并恢复注册表 applied 快照 | 验证了“单组件直接 setElements 会删除其他 owner 状态”的对照实验；组件不得直接调用 setElements 的约束已由接口隔离（renderer 私有） |
| Context Lost 竞态 | Host 提交前除状态守卫外，额外检测 `gl.isContextLost()`；即使 `webglcontextlost` 事件尚未异步派发，也立即进入 `context-lost` 清理并拒绝提交 | 覆盖同 tick 内注册后同步 loseContext 的时序；初始化失败/Context Lost 后注册表 flush 结果为 blocked，不调用 renderer API |
| 调试探针 | `window.__glassStage.snapshot()` 自动包含 `registry` 快照与 live 的 `elementIds/buttonStateIds/toggleGroupIds/toggleGroupSummary/fgTextureIds/fgDirtyIds/elFboCacheIds/blurCacheKeys/useBlurCache` | 仍为 DEV 只读探针，不暴露 renderer/gl，不构成业务 API；Vue provide/inject 句柄待 S1-C/S3 首个适配器接入 |
| §15 前置检查清单状态 | 第 7、8 项（元素注册表最小接口 / 批量合并与清理）已在 S1-B 范围内验证并补充上述差异；第 11 项仅落地所有权边界与 scene 变化清缓存，R-26 策略未实现 | 仅追加状态说明；原表历史记录保留；S1 整体尚未完成，未进入 S1-C/S2 |

---

## 第十二轮修订说明（S1-C 实施后追加；历史审计结论保留）

> 本节为第十二轮实施 S1-C 后的追加修订，不修改/不删除前文历史结论。实施细节见 `migration-docs/13-s1-c-viewport-scroll-lifecycle.md`，数值见 `migration-docs/qa/s1-c-tests.txt`。

| 项 | 第十二轮实际情况 | 对本文的说明 |
|---|---|---|
| 坐标与滚动（§7） | 按 vendor 真实接口实现：`setScrollY(window.scrollY)`、`setContentHeight(max(scrollHeight, innerHeight))`；scroll 元素有效 y=`rect.y-scrollY`；Stage fixed top:0，因此 DOM 文档坐标与 renderer 坐标一致 | §7.1/§7.2 定义已由源码与直接 Renderer 验证（scroll:true y=250→150 @scrollY=100；fixed 不变；clamp=contentHeight-cssHeight） |
| 尺寸/DPR（§7.3/Q4/Q6/Q7） | 100ms 尾部防抖；`matchMedia('(resolution: Xdppx)')` 监听 DPR；DPR 上限仍为 2；visualViewport 只触发 Stage 实测，不直接 resize | §7.3 中“防抖/待实现验证”在桌面实现并验证；地址栏/键盘/iOS 行为仍 `[待真机验证]`，未用桌面模拟替代 |
| 内容高度（§7.3） | `ResizeObserver(documentElement/body)` + `MutationObserver(body)` + rAF 合并；内容变化时调用 `setContentHeight()`；普通滚动仅 `setScrollY()` | §15 第 5 项落地；不触发 setElements/FBO 重建 |
| Vue 服务（§4.2/§4.3） | App.vue provide 稳定 `GLASS_STAGE_SERVICE`；GlassStage 绑定受限 API（register/update/unregister/getRegistrySnapshot/getStatus）；卸载/失败/Context Lost 后不可用 | 组件注入句柄已落地但本轮无业务 owner；renderer/context/canvas 仍不外露；DEV 探针仍只快照 |
| 注册表数据所有权 | 注册边界最小深拷贝 plain 对象/数组/原始值，拒绝 DOM/函数/循环引用；提交与 applied 快照均为独立副本；`getSnapshot()` 不暴露内部 | 第十二轮审查发现的对象共享问题已闭环；S1-B 排序/批量/冲突/回滚/toggle 清理保持不变 |
| R-26（§8.5/D5） | **已复现、未修复**：两个场景玻璃+滚动+内容变化时，第二个玻璃命中旧 `scene_*` 缓存；交换顺序后命中跟随第二个元素；给出帧首统一滚动标志的最小 patch 方案 | S3 硬门禁仍关闭；本轮未修改 `useBlurCache`、未全局关闭 blur cache、未新增 vendor patch |
| 提交副作用顺序（§8.5.6） | setElements 失败可回滚元素表；toggle 清理失败局部隔离；缓存清理失败可回滚元素表但已发生的 group/cache 副作用不可完整回滚 | 不宣称原子事务；详细顺序与计数见文档 13 §7.3 与 QA §七 |
| §15 前置检查清单状态 | 第 4、5、7、8、10、11、12 项在本轮范围内进一步验证/落地；第 1、2、3、6、9、13 项仍沿用 S1-A/B 结果 | 仅追加状态说明；原表历史记录保留；S2/S3 未开始 |

---

## 第十三轮修订说明（S1-D：R-26 修复后追加；历史审计结论保留）

> 本节为第十三轮（S1-D，R-26 缓存一致性缺陷修复）后的追加修订，不修改/不删除前文历史结论。实施细节见 `migration-docs/14-s1-d-r26-cache-scroll-fix.md`，数值见 `migration-docs/qa/s1-d-r26-tests.txt`。

| 项 | 第十三轮实际情况 | 对本文的说明 |
|---|---|---|
| R-26（§8.5.3–8.5.6 / D5 / Q3） | **已复现并已修复**：同脚本修复前后对照——修复前同帧“改色块 + `setScrollY(2)`”时第二块场景玻璃命中旧 `scene_*` 缓存且像素为旧色（交换遍历顺序后命中跟随第二个元素）；修复后滚动帧不再查询 scene 缓存、玻璃像素直接反映新场景内容；静止帧缓存命中数与修复前一致 | §8.5.3/§8.5.4 的复现与判据已执行并留存记录；S3 硬门禁中“复现与验证”一项完成，**S1 随之关闭**；R-21（scene key 无内容版本）仍未修，见下 |
| vendor 补丁 | 新增最小补丁：`index.ts` 新增 `sceneScrollChangedThisFrame`；`methods-render.ts` 帧首统一计算滚动标志并每帧一次更新 `_lastBlurCacheScrollY`；`methods-render-glass-backdrop.ts` scene 分支改为只读帧级标志 | 已登记 `VENDOR.md` §3.4；单独 diff `VENDOR-PATCH-R26.diff`；全量上游差异 `VENDOR-DIFF-UPSTREAM.diff`（含 S2/S8/S1-B/S1-D 四个补丁）；未改 `useBlurCache`、未改 scene key、未清缓存、未改 Shader/算法/动画参数 |
| 性能取舍 | 滚动帧内所有场景玻璃都放弃 scene cache（原先第一个跳过、其余命中旧缓存），每帧重算模糊，仍受 `blurCacheMissesPerFrame=1` 限流；静止路径完全不变 | 正确性优先；与 R-30（全局 `useBlurCache` 开关）的取舍需在 S2/S3 结合真实场景规模实测 |
| 残留 R-21 | 滚动期间内容变化后缓存条目仍是旧内容，滚动停止后可能再次命中旧条目 | §8.5.6 的“注册表 scene 变化统一清缓存”已由 Host 实现（S1-C §7.1），本补丁不改变该行为；R-21 保持开放 |
| 新发现（与本补丁无关） | 使用 `setBackgroundColor(...)` 而非 wallpaper 时，非玻璃 scene 元素（plain-rect）在首帧之后不再被重绘（`markAllDirty()` 后仍复现）；改用 wallpaper 路径则每帧正常重绘 | S2“页面表面进入 Scene”前必须单独定位，否则场景表面可能只在首帧可见；本轮不做额外 vendor 改动 |
| S1 状态 | S1-A / S1-B / S1-C / S1-D 全部完成 | **S1 正式关闭**；下一轮进入 S2（页面背景、卡片、面板等视觉表面逐步进入 Scene）；S2/S3 本轮未开始 |

---

## 第十六轮修订说明（S2-A：首页首个真实玻璃卡片迁移后追加；历史审计结论保留）

> 本节为第十六轮（S2-A）后的追加修订，不修改/不删除前文历史结论。实施细节见 `migration-docs/17-s2-a-home-card-migration.md`，数值与截图见 `migration-docs/qa/s2-a-home-card-tests.txt`、`migration-docs/qa/s2-a-home-*.png`。

| 项 | 第十六轮实际情况 | 对本文的说明 |
|---|---|---|
| 首个真实卡片 | 首页 `.quick-stats.card`（今日空闲座位 / 开放区域 / 天可预约）迁入全局 Stage：两个 owner（`home:quick-stats:scene` layer=scene 背景表面 + `home:quick-stats:glass` layer=page-glass 玻璃体） | §8.2（S2 页面表面进入 Scene）的**第一个**真实落地；其余表面/卡片/页面未迁移 |
| 采样来源 | 玻璃 `independentBackdrop:false`，缓存 key 前缀 `scene_…` → 采样 renderer 内部 Scene FBO；像素 [253,254,253,255] 与“白 0.86 × Scene 底色 #f4f6f3”自洽 | 符合 §6.2/§6.4 的 F4-B 方向：表面入 Scene、DOM 文字留上层；**DOM 文字不参与折射**的限制不变（§6.4.3） |
| 层级调整（与 §6.2 的差异） | Stage 画布 z-index 由 0 改为 **1**；卡片所在 `.home-body` 为 z-index 2 | 画布透明、只画玻璃区域；z1 使迁移卡片仍能覆盖 hero（z-auto/z1）而 DOM 文字仍在画布之上。§6.2 原“z0 + page-layer z1”方案在“画布透明 + 卡片面由 WebGL 绘制”的新形态下被本轮方案取代 |
| vendor 补丁 | 新增 S2-A：可选透明画布（`constructor(canvas,{alpha:true})` → `alpha:true/premultipliedAlpha:true`）+ 透明模式跳过 render 早退 + 透明模式 Scene 清屏为 (0,0,0,0) | 登记 `VENDOR.md` §3.8 与 `VENDOR-PATCH-S2A.diff`；默认参数保持上游不透明行为（旧底栏/P0 lab 不受影响） |
| 滚动与注册 | 元素使用文档坐标 + `scroll:true`，滚动不触发 `setElements`（commitAttempts 保持 1）；离开首页即 unregister，返回即重新注册 | 与 §7.1/§7.2 的坐标与滚动约定一致；`ResizeObserver` + `window.resize` 负责尺寸变化重测 |
| 失败回退 | Stage 初始化失败 / Context Lost → 卡片 DOM 恢复原 CSS（白底 + 原阴影），不再提交元素表 | 符合 §9.6（Stage 级 failed → 适配层回退 DOM） |
| 已知限制 | 折射背景目前是扁平底色（视觉变化细微）；卡片顶部 30px 与 hero 重叠区背景非 hero 渐变；Stage 失败后注册表条目残留在失效 Host 内（无孤儿 GL 元素） | 需在 S2-B 迁入真实页面表面后复核；不宣称已解决 |
| S2 状态 | S2-A 完成（1 张卡片）；S2-B（其它表面/卡片）未开始 | 本轮未迁移其它卡片/页面/TabBar，未改业务 API 与路由 |

---

## 第十七轮修订说明（S2-B：Hero 渐变背景迁移后追加；历史审计结论保留）

> 本节为第十七轮（S2-B）后的追加修订，不修改/不删除前文历史结论。实施细节见 `migration-docs/18-s2-b-hero-background-migration.md`，数值见 `migration-docs/qa/s2-b-hero-background-tests.txt`。

| 项 | 第十七轮实际情况 | 对本文的说明 |
|---|---|---|
| Hero 背景入 Scene | 新增 owner `home:hero:scene`（layer=scene，seq1）：`home:hero:scene:linear` + `home:hero:scene:radial` 两个 `plain-rect`，rect 为 Hero 文档坐标 `scroll:true`，圆角 `[0,0,30,30]` | §8.2 的第二处真实落地；仅迁移 Hero 背景，不迁移 Hero 文字/按钮/整个首页 |
| 渐变实现 | vendor 最小补丁 S2-B：`plain-rect` 可选 `gradient`（linear/radial，最多 3 stops）与逐角 `cornerRadii`，默认 solid 行为不变 | 登记 `VENDOR.md` §3.9 与 `VENDOR-PATCH-S2B.diff`；全量上游 diff 753 行；优先复用 `plain-rect` 元素类型与 Scene 渲染链路，不引入 DOM 截图/外部图片 |
| Scene 顺序与重叠区 | 顺序：hero linear → hero radial → card backdrop → card glass；S2-A 卡片 backdrop 顶部裁剪到 hero.bottom（`backdropTopBoundary`），顶角改方形、底角保留圆角 26 | 重叠 30px 区玻璃采样 Hero 渐变（像素由纯白 253 → Hero 青色 219..230），Hero 下方仍采样 #f4f6f3；不覆盖/清除 S2-A 注册元素 |
| 层级 | `.hero` 设置 `position:relative; z-index:1`（DOM 在 Stage 之后，位于透明 Stage 之上），`.home-body` 保持 z-index:2；`.hero[data-glass-scene='on'] { background: transparent }` | 文字/按钮/`::after` 圆环保持 DOM 上层且可交互；WebGL 正常时无双层渐变；不可用时恢复原 CSS 渐变 |
| 布局观察修复 | 两个适配器（Hero / 卡片）观察元素及祖先链 border-box；修复 padding/高度变化时 content-box 观察不到导致元素不重测的问题 | 实测 Hero padding 56→80：Hero/Card 重测、version 1→5、cacheInvalidations 1→3；回退恢复；一次布局变化两适配器分别提交（已知小开销） |
| 缓存回归 | R-21（version 自增+像素更新）、R-26（滚动帧 `.get`=0、静止命中=2、useBlurCache=true）、R-31（solid 三帧红、gradient 后 solid 仍红）全部通过 | 未改缓存判定逻辑、未全局关闭缓存 |
| 资源 / 构建 | Canvas 2（Stage + 旧底栏）；Stage Renderer 1；owners 3；Scene 元素 4；19/19 Program；卸载 GL 计数 44/44、38/38、40/40、2/2；空闲 rAF 0；构建成功（138 modules，JS 492.88 kB） | 与 S2-A 资源计数一致；未新增 FBO/纹理/Program/Buffer |
| 未验证 | iOS Safari、真机触摸/滚动、真实设备 DPR/地址栏/软键盘/显存、低端 GPU、多玻璃同屏滚动成本 | 沿用 `[待真机验证]`；Stage 失败后 Registry 残留与部分注册失败清理缺口沿用既有记录 |
| S2 状态 | S2-B 完成（Hero 渐变 + S2-A 卡片）；S2-C/其它卡片/Book/Mine/TabBar 未开始 | 等待人工审查与下一轮授权 |
