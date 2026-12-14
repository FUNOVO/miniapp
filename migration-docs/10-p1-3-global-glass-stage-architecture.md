# 10 · P1-3 全局 Glass Stage 架构审计与迁移方案

> 第八轮交付。**只做审计、设计与文档，不写源码**；任何业务源码、Renderer、Shader、P1-1/P1-2 实现均未修改。
> 基线：`5e02e4f`（GitHub `main` / Gitee `master` 同步）。前序文档：`01`–`09`、`qa/`。
>
> **证据标签**（全文结论均带标签）：
> - `[已验证-P0]`：P0 实验页实测（`07`）
> - `[已验证-P1]`：P1-1 / P1-2 验收实测（`qa/p1-1-*`、`qa/p1-2-*`）
> - `[源码确认]`：当前分支源码直接读到
> - `[源码推导]`：由源码结构与数值推算，未运行验证
> - `[待实现验证]`：需落地后实测
> - `[待真机验证]`：需 iOS/Android 真机
>
> 已确认的四项架构决策（**不再询问、不改变**）：① 舞台最大 460px、桌面居中、不跨全视口；② 原生 window 滚动 + `setScrollY/setContentHeight`；③ P1/P2 保留 DOM 文字/图标/交互在 canvas 之上；④ 不全局无条件关闭 `useBlurCache`，动态场景优先关缓存、静态允许缓存、场景变化由 Stage 统一失效，且不因指示器自身移动清全量缓存。

---

## 1. 执行摘要

**结论：把当前 vendor Renderer 升级为应用级单例是可行的（无需改 Shader、无需改渲染核心），但当前 `useGlassTabBar()` 不是单例，必须拆成"全局 Host + 特性 Adapter + 中央元素注册表"；同时存在 4 个必须先决策/验证的硬约束，否则舞台迁移会返工。**

### 1.1 关键发现（按影响排序）

| 编号 | 发现 | 证据 | 影响 |
|---|---|---|---|
| **F-1** | Renderer 可以承载多组件：元素是扁平数组，状态按 `id`/`groupId` 索引；**但 `setElements()` 整表替换**，且没有公开的 toggle 组清理 API（全源码无 `toggleStates.delete/clear`） | `[源码确认]` `methods-elements.ts:76-81,156-166`；`index.ts:98` | 必须由中央注册表合并提交；移除组件后 toggle 组会残留（内存小，但重挂载会继承旧 fraction） |
| **F-2** | Renderer 本身**没有** `webglcontextlost` 监听，也不做自动恢复；`dispose()` 释放 GPU 资源并停 rAF，但不重置 `toggleStates/buttonConfigs` 等 JS 字段（对象被丢弃即可） | `[源码确认]` 全 vendor grep 无 `webglcontextlost`；`methods-dispose.ts:16-155` | context lost 与失败回退必须由 Host 统一负责（P1-1 已在组件层实现，需上移） |
| **F-3** | **`alpha:false` 决定 canvas 永远不透明**；`render()` 在既无 wallpaper 又无 backgroundColor 时直接返回 | `[源码确认]` `index.ts:970-972`；`methods-render.ts:78-81` | 全局舞台只能是"视觉底层"或"覆盖全页"；不能半透明叠加在 DOM 上。若放底层，页面所有不透明背景与卡片会遮挡它 |
| **F-4** | **单 canvas 底部舞台 + 顶层 DOM 文字 + 原生 window 滚动三者存在遮挡矛盾**：DOM 文字在 `z>0` 的页面层里会随滚动穿过固定底栏区域，画在 canvas 玻璃之上；而 canvas 又不能透明或置于 DOM 之上（不透明） | `[源码确认]` `App.vue:10-14`；`main.css:72-81,93-99`；`index.ts:970-972`；`[源码推导]` | 底栏迁入统一舞台前，必须先决策：裁剪页面层 / 文字提前入 Scene / 过渡期保留底栏小 canvas。见 §6.4、§9.3 |
| **F-5** | 多个全局开关只属于 Renderer：`scrollY / useBlurCache / useKawaseBlur / blurDownsample / quickToggles / backgroundColor / dpr / backdropBlurCacheMax(64)`；`setBackgroundColor` 非空会让所有 `independent` 失效 | `[源码确认]` `methods-scroll.ts:23-87,89-112`；`methods-render-glass-transform.ts:294-295`；`index.ts:280-354,442-452,519,529` | 这些状态不能让组件各自设置，必须由 Host/Stage 独占 |
| **F-6** | 场景模糊缓存 `scene_<id>_<qRadius>_<type>` 的滚动判断按**每个元素调用时**更新 `_lastBlurCacheScrollY`：同帧第一个场景元素看到"正在滚动"→不走缓存并更新；第二个元素看到相等→可能命中旧缓存 | `[源码确认]` `methods-render-glass-backdrop.ts:419-420` + `:392-460`；`[源码推导]` | 多块场景玻璃 + 原生滚动时可能出现"第一块正确、其余块显示旧模糊背景"；需实测并决定是否打最小 patch 或在滚动期切策略，见 §8.5 |
| **F-7** | 每帧 blur cache miss 全局节流 `blurCacheMissesPerFrame = 1`（跨所有元素） | `[源码确认]` `index.ts:529`；`methods-render-glass-backdrop.ts:232-235,441-444,545-548` | 多玻璃同屏、缓存冷启动时，一帧只有 1 个元素能完成模糊，其余帧退化为不模糊；P2 多卡片需评估 |
| **F-8** | `resize()` 是全局操作：尺寸变化时删除并重建全部持久 FBO（约 17–19 个）+ 清 `elFboCache` + 清 blur cache + `markAllDirty` + `requestRender`；`dpr` 若未在首次 resize 前设置则默认 `min(devicePixelRatio,3)` | `[源码确认]` `methods-wallpaper.ts:319-358`；`methods-fbo.ts:96-246`；`[源码推导]` 数量 | 460×800、DPR2 时仅常驻 FBO 显存约 65.6 MiB；地址栏伸缩/横竖屏会触发整批重建，需要策略 |
| **F-9** | 单例下 `hideTab` 卸载不再销毁 Renderer → `toggleStates['tabbar']` 残留；重返非首页时首次 `setTabSelected(index)` 会从旧 fraction **动画**过去，破坏 P1-2 的"直接落位" | `[源码确认]` `methods-tabs.ts:47-54`；`methods-toggle.ts:54-104`；无清理 API；`[已验证-P1]` P1-2 依赖卸载重建才直接落位 | TabBar 迁移必须处理 toggle 组重置（最小 patch 或适配层方案），见 §9.4 |

### 1.2 总体判断

- **不需要推翻 P1-1 / P1-2**：它们是"特性级渲染"的完整阶段，外部行为（路由联动、首帧落位、失败回退、无泄漏）可直接作为迁移后的回归基线。
- **本轮不改任何代码**。下一轮若启动实现，建议顺序：先落地 **Stage + 注册表 + 单例**（在不动 DOM 背景的前提下，舞台可先只服务底栏/固定层——但受 F-4 约束，需先决策），再按 S1→S3 迁移 Scene。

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
| **F4-C 过渡期双 canvas** | 底栏保留现有 P1-2 小 canvas（z99），全局舞台先服务"页面内玻璃"（z0）；等文字方案确定再合并 | 不阻塞 P2 卡片试验；不破坏 P1-2 | 暂时存在两个 Context/Renderer，与"最终唯一"目标不一致——必须标注为临时架构，且需明确合并条件 | **推荐作为 P1-3 落地策略（若必须立即推进舞台）**，并设硬里程碑 |
| **F4-D 舞台置顶 + clip-path** | canvas 放 z50，按玻璃轮廓 CSS clip-path 剪出可视区域 | 单 canvas；DOM 文字不被盖 | clip-path 需逐帧跟随动画形状（多元素/指示器缩放），性能与兼容性未知；且玻璃内仍无法采样 DOM 内容 | 不推荐 |

**结论**：P1-3 设计必须以 F4 决策为前置。若审查希望**单 canvas 立即落地且不改滚动模型**，则底栏玻璃在 DOM 文字迁移前无法安全迁入 z0 舞台；此时现实做法是 F4-C（保留 P1-2 底栏小 canvas，舞台先做页面玻璃试验）或 F4-B（提前做文字入 Scene）。验证方法：在实现阶段用最小原型验证"滚动到底部时文字是否出现在玻璃之上"，截图/录屏留证。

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

## 8. Scene FBO 迁移路线（S1–S4）

> 目标路线 C：玻璃采样 renderer 内部 Scene FBO；**禁止**把 DOM 截图作为必要依赖（B 仅为可选过渡，不在本路线内）。`[已验证-P0]` P0 的 A2 已验证：非玻璃 `plain-rect/text` 进入 Scene FBO 后，玻璃可采样并随场景改动同步变化（`07` §6）。

### 8.1 S1：场景底图化

| 项 | 内容 |
|---|---|
| 目标 | 全局 Stage 接管视觉背景（页面底色/渐变），解决 `.app-shell`/页面背景遮挡 canvas；保留现有合成渐变作为初始场景底图 |
| 范围 | `GlassStage` 创建 + Host 生命周期 + 注册表；把页面根背景（body/app-shell 已在 canvas 下方，重点是把需要折射的 hero/卡片底改由 Scene 绘制或先仅做统一底色渐变）；TabBar 是否并入取决于 §6.4 决策 |
| 前置条件 | 决策 F-4；已确认决策 1/2/3；`09` 的同步契约 |
| 技术思路 | Host 创建唯一 canvas；`loadWallpaperFromSource` 注入场景底图（与当前底栏相同的合成渐变方法，但尺寸=舞台）；`setScrollY/setContentHeight` 接原生滚动；元素坐标按 §7 换算；页面背景透明化按 §6.3 清单逐项进行（先背景，后卡片） |
| 验收标准 | ① 仅 1 个 canvas/1 个 renderer；② 页面视觉无回归（顶部 hero、卡片、底栏对齐）；③ 无遮挡（DOM 文本/卡片不与 canvas 冲突）；④ 空闲 rAF 0；⑤ `npm run build` 通过；⑥ P1-2 验收项全部回归通过 |
| 回退方式 | Host 失败 → 全局 DOM 回退（P1-1 机制上移）；页面背景改动逐项可回滚（每项单独提交）；`GlassStage` 可通过开关整体禁用 |
| 已知风险 | F-3/F-4；不透明 canvas 覆盖；resize 重建；页面背景迁移遗漏导致白块/透底 |

### 8.2 S2：页面表面进入 Scene

| 项 | 内容 |
|---|---|
| 目标 | 逐步把**需要参与折射**的卡片、色块、面板迁移为 renderer 的非玻璃元素（`plain-rect`/`progressive-blur` 等），DOM 文字继续保留 |
| 范围 | 先选 1 个静态页面区块（如 Home 的某个卡片/按钮底）；`layer:scene` 注册；元素顺序排在玻璃之前 |
| 前置条件 | S1 通过；注册表 layer 排序与坐标换算稳定；文本元素尺寸与卡片对齐 |
| 技术思路 | 为非玻璃元素建立"场景元素"Adapter，从 DOM 实测 rect 生成 `plain-rect`（颜色/圆角来自 CSS 变量）；玻璃元素仍可保持 `independentBackdrop:true`（A 模式）直到 S3；核对 Scene 渲染顺序 |
| 验收标准 | 玻璃区域能看到场景色块（`independentBackdrop:false` 的试验元素）；DOM 文字与 canvas 表面像素对齐（≤1px）；滚动中位置正确；无闪烁 |
| 回退方式 | 场景元素按 owner 注销即可恢复纯 DOM；全局开关回退到 A 纹理 |
| 已知风险 | 字体/文字不在 Scene 导致"玻璃折射不到文字"（决策 3 已接受并需显式记录）；色彩与 CSS 的色差（V-17）；滚动重绘成本 |

### 8.3 S3：玻璃切换为 Scene 采样

| 项 | 内容 |
|---|---|
| 目标 | 逐步把玻璃从 `independentBackdrop:true` 改为 `false`，采样 Scene FBO；处理动态场景缓存失效 |
| 范围 | 底栏容器（待 §6.4 决策后）、页面卡片玻璃、后续弹层玻璃 |
| 前置条件 | S2 完成目标区域表面；滚动同步稳定；缓存策略确认（§8.5） |
| 技术思路 | 每块玻璃单独切换；验证其下方 Scene 是否包含需要的内容；`useBlurCache` 按决策 4 管理；场景变化统一清缓存 |
| 验收标准 | 静态：玻璃显示 Scene 内容（不是壁纸底色）；修改场景元素玻璃同步变化；滚动：无旧背景残留、无抖动；多玻璃同屏无错位；无纹理泄漏 |
| 回退方式 | 单元素改回 `independentBackdrop:true` 即回到 A 路径；Stage 可整体关闭 |
| 已知风险 | R-21 场景缓存失效；F-6 多元素滚动场景缓存缺陷；F-7 每帧 miss 限流导致多玻璃首帧缺模糊；性能（滚动重绘屏幕级 FBO） |

### 8.4 S4：可选全 C 化

| 项 | 内容 |
|---|---|
| 目标 | 评估把文字、图标迁入 renderer `text` 元素；DOM 只保留透明交互/无障碍层 |
| 范围 | 视 P2/P3 结果而定；非 P1/P2 必要工作 |
| 前置条件 | 字体/字重/字形实测与 DOM 对齐；图标需单 path（当前 `AppIcon.vue:9-30` 为多元素 SVG 片段，不能直接当 `icon.path` 使用）；无障碍方案 |
| 技术思路 | `makeText` 风格的 text 元素；fg 纹理光栅（`methods-raster.ts`，尺寸=rect×dpr）；滚动用 `scroll:true`；对选中态等交互保持 DOM 状态同步 |
| 验收标准 | 视觉与 DOM 基线一致（字号/行高/抗锯齿）；性能可接受；无障碍不退化 |
| 回退方式 | 保留 DOM 文字层开关 |
| 已知风险 | R-09 字形差异；文本纹理内存（每元素 w×h×dpr²×4 字节）；缺失 `text` 元素会导致玻璃区域"无文字可折射" |

### 8.5 Blur Cache 策略可行性核查（对应已确认决策 4）

**源码事实**：

| 路径 | 缓存 key | 缓存条件 | 证据 |
|---|---|---|---|
| independent（壁纸） | `wallpaper_<qRadius>_<k\|g>` | `useBlurCache && shouldUseSeparableBlur && quickToggles.backdropBlur`；与 `scrollY` 无关；`qRadius = round(el.blurRadius * layerScale * 10)/10` | `[源码确认]` `methods-render-glass-backdrop.ts:194-260` |
| scene（场景） | `scene_<el.id>_<qRadius>_<k\|g>` | `useBlurCache && backdropSrc===curTex && !el.backdropFbo && !isScrolling`；`isScrolling = scrollY !== _lastBlurCacheScrollY`（**每次元素调用时比较并更新**）；key 不含内容版本 | `[源码确认]` `:392-460`（关键 `:419-420`） |
| 排除项 | 不缓存 | `isBottomTabIndicator`、`isToggleKnob`、`blurRadius<0.5`、`sampleWallpaper` 被 `shouldUseSeparableBlur` 排除 | `[源码确认]` `:43-58` |

**对决策 4 的核查结论**：

1. **"不因指示器自身移动清缓存"**：可行。指示器被硬排除在可分离模糊之外（`:49`），不进入 scene cache；其 fraction 变化不会影响其他元素的 `scene_*` key。`[源码确认]`
2. **"静态场景允许缓存"**：可行。静态时 `scrollY` 不变、Scene 内容不变，scene cache 命中。独立壁纸缓存同样静态命中。`[已验证-P1]`（P1 容器 `independent` 路径静止 0 rAF、0 blur 重算）
3. **"动态场景优先关闭缓存"**：**上游只提供全局 `useBlurCache` 开关**（`index.ts:286`），无法只关 scene 路径而不关 wallpaper 路径。若滚动/动画期间把全局开关置 false：玻璃元素每帧全量 blur（独立容器也失去缓存）→ 需实测性能；若保持 true 仅在内容变化时 `clearBackdropBlurCache()`：滚动/动画每帧内容变化 → 等价于每帧清空 + 每帧 miss；且 F-6 的 `isScrolling` 判定在多元素下不可靠。
4. **F-6 多元素缺陷**：`resolveBackdropTex` 是逐元素调用的，`_lastBlurCacheScrollY` 在首个场景玻璃处被更新，同帧第二个场景玻璃会误判为"未滚动"并可能命中旧缓存（旧模糊背景）。`[源码推导]` 需写一个最小验证（2 个 `independentBackdrop:false` 玻璃 + 滚动 1px 后读缓存命中/像素）；若证实，**最小修复**是在每帧 `render()` 开始时统一计算一次 `this._sceneScrollChanged = this.scrollY !== this.lastRenderedScrollY`（或等价标志），`resolveBackdropTex` 只读标志——属于渲染核心小改动，**需单独审查**，不在本轮实施。
5. **场景内容变化（非滚动，如颜色/文字/元素增删）**：缓存不会自动失效（R-21 `[已验证-P0]`）；必须由 Stage 统一 `clearBackdropBlurCache()`（或临时 `useBlurCache=false`）。
6. **推荐策略（待审查）**：
   - 静态页面：`useBlurCache=true`，Stage 在场景元素签名变化时清缓存；
   - 滚动/持续动画的页面：`useBlurCache=false`（接受独立玻璃每帧 blur，需实测 frame time），或在 F-6 修复后仅依赖 scene cache 的跳过逻辑；
   - 指示器/按压动画：不清缓存（已确认）；
   - 不通过 `clearBackdropBlurCache()` 响应 `scrollY` 每帧变化（无意义且与"静态允许缓存"冲突）。

---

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

### 9.4 单例下的 toggle 状态残留（F-9）

- 当前 P1-2 的"从 hideTab 返回直接落位"依赖**卸载销毁 renderer → 新 renderer 的 `toggleStates` 为空 → `ensureToggleState(initialFraction=index)`**（`use-glass-tabbar.js` dispose；`methods-toggle.ts:62-63`）。`[已验证-P1]`
- 单例后 renderer 不销毁；`toggleStates['tabbar']` 保留上次 fraction（例如离开时是 0，进入 `/mine` 后首次 `setTabSelected(2)` 会创建状态？不会——状态已存在，`ensureToggleState` 只更新 pressedScale/span（`methods-toggle.ts:96-100`），`setTabSelected` 发现 `targetFraction(0) !== 2` → 进入动画，**首帧不会直接落位**）。`[源码推导]`
- 可选处理（需审查决定）：
  1. **最小 vendor patch**：提供 `resetToggleGroup(groupId)` / `removeToggleGroup(groupId)` 或在 `resetTabSelected`；Adapter 在 `register` 后、首次同步前调用，使首帧落位行为与 P1-2 一致。属于渲染器 API 扩展，需登记 `VENDOR.md`。`[待实现验证]`
  2. 若状态在首次同步前 `fraction` 已等于目标（同 tab 返回）则无需处理；仅跨 tab 返回有问题。
  3. 不推荐直接操作内部 `renderer.toggleStates`（无公开 API 的耦合写法，升级易碎）。
  4. 接受首帧动画 → 回归 P1-2 验收项失败，不推荐。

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
| **R-24** | **单 canvas 底部舞台 + DOM 文字 + 原生滚动遮挡矛盾**（F-4） | `[源码确认]` + `[源码推导]` | 先决策 F4-A/B/C/D；P1-3 原型验证滚动遮挡；过渡期可保留底栏小 canvas（F4-C） |
| **R-25** | **单例下 toggle 组残留/继承**：`toggleStates` 无清理 API；`hideTab` 重进首帧会动画 | `[源码确认]` 全 vendor 无 delete；`[已验证-P1]` P1-2 依赖卸载重建 | 最小 vendor API（reset/remove group）或明确接受并修改验收；稳定 groupId |
| **R-26** | **多元素场景模糊缓存滚动判定缺陷**（F-6） | `[源码推导]` `:419-420` | 写最小复现；必要时每帧统一判定的小 patch；或在滚动页关缓存并实测代价 |
| **R-27** | **全局 resize / `100dvh` 抖动导致整批 FBO 重建** | `[源码确认]` `resizeFBOs`；`[待真机验证]` | 高度策略防抖；真机地址栏/键盘/横竖屏测试；必要时固定 stage 高度 |
| **R-28** | **全舞台显存与初始化成本**（460×800 DPR2 常驻 FBO ≈65.6 MiB 级 + 附加） | `[源码推导]`；`[待真机验证]` | dpr 上限 2、减少 SDF 尺寸种类、避免不必要的 fg/SDF 缓存增长、真机内存基准 |
| **R-29** | **单例失败半径扩大**：context lost/init 失败影响全应用玻璃；无自动恢复 | `[源码确认]` 无 auto recover；`[已验证-P1]` 单组件回退 | 全局失败状态 + 统一 DOM 降级 + 显式 `reinit()`；不在 P1-3 实现自动恢复 |
| **R-30** | **全局开关语义冲突**：`setBackgroundColor` 使所有 independent 失效；`useBlurCache` 无法按路径关闭；`blurCacheMissesPerFrame=1` 全局限流 | `[源码确认]` | 仅由 Host 设置；S1 用 wallpaper 替代 backgroundColor；缓存策略与多元素性能按 §8.5 验证 |

> `05` 中已有 R-24..R-30 需按此登记；不删除任何既有风险。

---

## 12. 分阶段迁移与验收计划（建议，待审查）

| 阶段 | 内容 | 前置 | 验收 / 门 | 回退 |
|---|---|---|---|---|
| **P1-3**（本轮） | 本审计文档 + `03/05` 同步 | — | 文档评审通过 | — |
| **P1-4a** | 决策 F-4（§13 Q1）；若选 F4-C：保留 P1-2 底栏不动 | P1-3 评审 | 决策记录入库 | — |
| **P1-4b** | `GlassRendererHost` + 注册表 + `GlassStage` 骨架（可先无元素/仅调试元素），单 canvas/单 renderer，失败回退与空闲验证 | 决策 + 接口评审 | 单 canvas/单 context；`npm run build`；空舞台空闲 rAF 0；无泄漏 | 开关禁用 Stage，恢复 P1-2 |
| **S1** | 场景底图化（页面背景/渐变进入 Scene；页面背景透明化；滚动同步接入） | P1-4b；F-4 落地 | 页面视觉回归无白块/遮挡；P1-2 回归；1 canvas | 每项背景改动独立可回滚 |
| **S2** | 页面表面进入 Scene（逐卡片/面板） | S1 门通过 | 玻璃可见 Scene 色块；DOM 文字对齐 ≤1px；滚动无错位 | owner 注销恢复 DOM |
| **S3** | 底栏/卡片玻璃切 Scene 采样（按 §8.5 缓存策略） | S2 门通过；缓存策略验证 | 静态/滚动/动画/多玻璃验收；`frameMs` 基线内 | 单元素改回 A 模式 |
| **S4（可选）** | 文字/图标进入 Renderer | S3 稳定后 | 视评估结果定 | DOM 文字开关 |

（时长/优先级不在本轮定量；先以决策与门禁为准。）

---

## 13. 尚待确认的技术问题（附验证方法）

| 编号 | 问题 | 影响 | 验证方法 | 建议 |
|---|---|---|---|---|
| Q1（F-4） | 单 canvas 底部舞台如何解决 DOM 文字/卡片在滚动时覆盖玻璃？ | 底栏能否迁入统一舞台、滚动模型是否保持决策 2 | 实现最小原型：在 `/book` 滚动到底部，截图检查文字是否出现在玻璃之上；验证三种方案代价 | **优先决策**；若坚持决策 2，建议 F4-C（临时双 canvas）或 F4-B（文字入 Scene） |
| Q2（F-9） | 单例下 `toggleStates` 无法清理，TabBar `hideTab` 重进首帧动画 | P1-2 验收回归 | 单例下切到 `/checkin` 再回 `/mine`，记录首次 `setTabSelected` 后首帧 fraction | 建议评估最小 `resetToggleGroup` API（vendor patch），或明确接受行为变更 |
| Q3（F-6） | 多场景玻璃滚动时缓存误命中 | S3 正确性 | 两个 `independentBackdrop:false` + `blurRadius≥0.5` 玻璃，滚动 1px 后读各自像素/缓存命中 | 先复现；确认后决定小 patch 或滚动期关缓存 |
| Q4 | 舞台高度策略（`100dvh` vs 固定高度 vs 防抖 resize） | 地址栏/键盘抖动、resize 重建卡顿 | 真机滚动页面开合地址栏/弹键盘，记录 resize 次数与帧耗 | `[待真机验证]` |
| Q5 | 页面表面/背景迁移顺序与色彩一致性 | S1/S2 工作量与视觉 | 逐块迁移前截图对比；`plain-rect` 颜色取 CSS 变量实测色差 | 先静态无玻璃区域 |
| Q6 | DPR 上限与显存上限（2 vs 3），iOS 是否触发内存回收 | 视觉清晰度 vs 稳定性 | 真机 dpr2/3 测试，内存曲线与上下文丢失率 | `[待真机验证]` |
| Q7 | safe-area/横竖屏/键盘/visualViewport 对舞台与底栏坐标影响 | 坐标正确性 | 真机矩阵测试（安全区设备、横屏、键盘弹出） | `[待真机验证]` |
| Q8 | DOM 文字是否最终迁入 canvas（S4 时机） | 决定 F-4 长期方案 | 评估字体/字形/图标成本（R-09） | P2 之后 |
| Q9 | 单例初始化时机（App 挂载即创建 vs 首个玻璃 owner 懒创建） | 首屏耗时、空闲显存 | 打点冷启动；对照空页是否创建 | 建议懒创建 + 首个 owner 触发就绪 |

---

## 14. 明确不在本轮实施的内容

- 不创建 `GlassStage.vue`、`GlassRendererHost`、注册表、adapter 等任何新源码文件；
- 不修改 `App.vue`、`TabBar.vue`、`use-glass-tabbar.js`、`GlassTabBarCanvas.vue`、`renderer-host.js`、任何业务视图/组件/样式；
- 不修改 `vendor/renderer`、`vendor/shaders`、`VENDOR.md` 与已有 patch；
- 不删除或重写 `01`–`09` 任何历史文档与 `qa/` 记录（仅追加修订说明与链接）；
- 不实现 S1–S4 的任何一步、不进入 P2、不改变四项既定决策；
- 不实现自动 context 恢复、不做拖拽、不做 canvas 文字/图标；
- 不运行迁移、不产生新的构建产物以外的变更。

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
