# VENDOR — 上游 liquid-glass-webgl 源码副本说明

本目录存放从上游项目复制的 WebGL 渲染器源码，用于 P0 独立运行验证与后续移植。

## 1. 来源

| 项 | 值 |
|---|---|
| 上游仓库 | <https://github.com/martin65536/liquid-glass-webgl> |
| 获取方式 | GitHub 仓库 zip 快照（`liquid-glass-webgl-main.zip`，文件时间戳 `2026-10-09 00:24`） |
| 压缩包 SHA-256 | `fcfd5c3e7cde8962cdcc68c4b3addd8bc7ca97dae87c290b54e13218bddd48bc` |
| 压缩包注释记录的提交哈希 | `0b90f9fc1cea8c7e59825f9aff1cbb96674b5b80`（40 位十六进制，推断为下载时的 `main` HEAD；**无 `.git` 元数据，未能独立验证**） |
| 上游 worklog 提到的远端 `origin/main` tip | `8c2f315`（来自 `worklog.md:32`，是集成当时的记录，与上面的 zip 注释哈希不保证相同） |
| 许可证 | AGPL-3.0（见同目录 `LICENSE`，必须随源码保留） |

> 说明：zip 快照不含 `.git` 与两个 submodule（`AndroidLiquidGlass`、`Kyant-shapes` 为空目录）。本目录只复制 WebGL 渲染所需文件，不含 Kotlin 参考实现。

## 2. 复制范围

| 上游路径 | 目标路径 | 文件数 | 行数 | 说明 |
|---|---|---|---|---|
| `src/components/liquid-glass/renderer/` | `vendor/renderer/` | 52 | 12 797 | 含 `index.ts`、22 个 methods 包（全部通过 `Object.assign` 合并到原型）、types、spring、velocity-tracker、gl-utils、perf-monitor、continuous-*、inner-shadow-*、stroke-mask 等 |
| `src/components/liquid-glass/shaders/` | `vendor/shaders/` | 12 | 3 252 | GLSL 字符串与生成器（WebGL1 / GLSL ES 1.00） |
| `LICENSE` | `vendor/LICENSE` | 1 | 651 | AGPL-3.0 原文 |

合计 **65 个文件**（52 + 12 + 1）。S1 复制后已用 `diff -r` 与上游逐字节比对，结果一致。

**未复制**（不属于 P0 运行时）：`context/`、`context.tsx`、`catalog/`、`catalog.tsx`、`perf-monitor-overlay*`、`*-debug-overlay*`、`settings-import-export.tsx`、`text-glass-advanced-panel.tsx`、`shapes/`、`text-sdf.ts`、`src/app/**`、`src/components/ui/**`、`prisma/`、`examples/`、截图等。

> 上游 `renderer/` 中通过 `Object.assign` 合并的方法模块**全部包含**（`index.ts:1130-1151` 导入的 22 个 `xxxMethods` 记录 + `methods-render-glass-element-pass-{context,indicator,toggle}.ts` 等被间接引用的文件），未做筛选。

## 3. 本地修改记录

> 原则：除下表列出的补丁外，`vendor/` 内容与上游逐字节一致。**不把修改过的文件伪装成未修改的上游源码**；每处修改在此登记，并可在 `git log -p -- src/liquid-glass/vendor` 中追溯。

| 阶段 | 文件 | 修改内容 | 上游依据 |
|---|---|---|---|
| S1 | — | 无修改（与上游 `diff -r` 一致） | — |
| S2 | `renderer/methods-wallpaper.ts` | 见 §3.1（M2 补丁：抽出 `uploadWallpaper()` + 新增 `loadWallpaperFromSource()`） | `methods-wallpaper.ts:29-66` 原 `loadWallpaper` 实现 |
| S8 | `renderer/methods-dispose.ts` | 见 §3.2（释放 `dummyTex`，修复上游 dispose 漏删 1 张纹理） | `renderer/index.ts:1038` 创建、`methods-dispose.ts:16-155` 原 dispose 未删除 |
| S1-B | `renderer/methods-toggle.ts` | 见 §3.3（新增最小方法 `removeToggleGroup(groupId): boolean`，仅按 groupId 删除单组 toggle 动态状态） | `renderer/index.ts:98` `toggleStates = new Map()`；原全 vendor 无 delete/clear 单组 API |
| S1-D | `renderer/index.ts`、`renderer/methods-render.ts`、`renderer/methods-render-glass-backdrop.ts` | 见 §3.4（R-26：scene 模糊缓存的“是否在滚动”判定改为帧级 `sceneScrollChangedThisFrame`） | `methods-render-glass-backdrop.ts:419-420` 逐元素比较并更新 `_lastBlurCacheScrollY`，导致同帧第二个场景玻璃误判为静态并命中旧缓存 |
| S1-E | `renderer/methods-render-background.ts` | 见 §3.5（R-31：solid 背景路径解绑纹理单元 0，消除帧缓冲/纹理反馈回路导致 draw 被丢弃） | `methods-render-background.ts` 的 `backgroundColor` 分支不重绑纹理单元，而上一帧末尾的 `drawCopy(curTex)` 把场景纹理留在单元 0 |
| S1-E | `renderer/index.ts`、`methods-elements.ts`、`methods-render-glass-backdrop.ts`、`methods-scroll.ts`、`methods-wallpaper.ts` | 见 §3.6（R-21：scene 模糊缓存条目带 scene 内容版本，内容变化即失效） | scene key `scene_<id>_<qRadius>_<k|g>` 不含内容版本，旧条目在滚动停止后会被重新命中 |
| S1-F | `renderer/index.ts`、`methods-elements.ts`、`methods-dirty.ts`、`methods-animation.ts` | 见 §3.7（S1-F：场景签名改为整份配置规范化 + 运行期状态依赖表面） | S1-E 的签名只覆盖少数字段，`enterProgress`/`scroll`/`text.maxLines` 等未纳入 |
| S2-A | `renderer/index.ts`、`methods-render.ts`、`methods-render-background.ts` | 见 §3.8（S2-A：可选透明画布 + 透明 Scene 清屏，用于全局 Stage 叠加在 DOM 页面之上） | 上游 context 固定 `alpha:false`，canvas 不透明；`render()` 无背景时早退，无法只绘制局部玻璃 |
| S2-B | `renderer/types.ts`、`renderer/methods-uniforms.ts`、`renderer/methods-render-nonglass-plain-rect.ts`、`shaders/scene-fg.ts` | 见 §3.9（S2-B：`plain-rect` 可选 `gradient` 线性/径向渐变填充 + 可选逐角 `cornerRadii`；默认 solid 路径不变） | 上游 `plain-rect` 仅支持单色 `plainRect.color`，无法表达 Home Hero 的 `radial-gradient + linear-gradient(150deg)`；`setSdfUniforms` 仅写入统一 cornerRadius |
| S2-B-fix | `renderer/methods-render-background.ts` | 见 §3.10（路由往返透明画布反馈回路修复：透明分支清屏前解绑纹理单元 0） | 透明模式 `renderBackground()` 清屏未重绑单元 0；上一帧 `drawCopy` 留下 `fboATex`，路由返回后重注册的 plain-rect 命中 `fboA` 反馈回路被 WebGL 静默丢弃 |

### 3.1 S2 补丁（M2：纹理注入）

- 保持 `loadWallpaper(src: string): Promise<void>` 的外部语义不变（`new Image()` + `onload/onerror` 后走上传）。
- 将原 `:38-66` 的上传与状态更新逻辑原样搬入模块级函数 `uploadWallpaper(r, source, w, h)`：
  - 释放旧 `wallpaperTexture`（`gl.deleteTexture`）
  - `pixelStorei(UNPACK_FLIP_Y_WEBGL, false)`
  - `texImage2D(TEXTURE_2D, 0, RGBA, RGBA, UNSIGNED_BYTE, source)`（6 参数重载，接受 Canvas/ImageBitmap/ImageData）
  - POT → `generateMipmap` + `LINEAR_MIPMAP_LINEAR`；NPOT → `LINEAR`
  - `MAG=LINEAR`、`WRAP_S/T=CLAMP_TO_EDGE`
  - `wallpaperTexture` / `wallpaperSize` / `wallpaperReady = true`
  - `clearBackdropBlurCache()`
  - `wallpaperVersion++`
  - `markAllDirty()`
  - `requestRender()`
- 新增 `loadWallpaperFromSource(source: TexImageSource, w?: number, h?: number): void`：
  - 同步、无 Promise；先校验有效宽高（`width > 0 && height > 0`），不合法则抛 `Error` 且不触碰任何现有状态
  - 尺寸优先级：显式 `w/h` → `source.width/height` → `source.naturalWidth/Height`
  - 之后走同一 `uploadWallpaper()`（内部已调用 `requestRender()`，调用方不得重复调用）
- 详细 diff 存放在 `vendor/VENDOR-PATCH-S2.diff`（由 `git diff` 生成，仅包含该方法文件）。

### 3.2 S8 补丁（dispose 释放 `dummyTex`）

- **发现**：P0 S8 用 `WebGLRenderingContext.prototype` 的 create/delete 计数器实测"重建渲染器"（旧实例 dispose + 新实例构造），结果为 texture `23/22`、framebuffer `19/19`、program `20/20`、buffer `1/1` —— 唯一净差 +1 张纹理。
- **源码定位**：构造函数在 `renderer/index.ts:1038` 创建 `this.dummyTex = gl.createTexture()`（1×1 透明纹理，用于绑定未使用的 sampler 单元），但 `methods-dispose.ts` 的 `dispose()` 从未删除它。
- **修复**：在 `methods-dispose.ts` 的 `dispose()` 末尾补 2 行：
  ```ts
  if (this.dummyTex) gl.deleteTexture(this.dummyTex)
  this.dummyTex = null
  ```
- 不改变任何渲染行为；仅补齐销毁时对已创建资源的释放。
- diff 存放在 `vendor/VENDOR-PATCH-S8.diff`。修复后同一计数实验为 texture `23/23`（净差 0）。

### 3.3 S1-B 补丁（D4：按 groupId 清理 toggle 状态）

- **发现**：`toggleStates` 为 `Map<groupId, ToggleGroupState>`（`renderer/index.ts:98`），全 vendor 无按 groupId 删除/清空的公开 API；`setElements()` 移除元素只清理 `buttonStates` / `fgTextures` / `fgDirtyIds` / `elFboCache`（`methods-elements.ts:156-168`），`ensureToggleState` 对已存在 group 不重置 `fraction/targetFraction`（`methods-toggle.ts:96-100`）。常驻单例下，owner 注销后其 toggle 状态会永久残留（R-25 / `10` §9.4）。
- **接口**：`removeToggleGroup(groupId: string): boolean`
  - 位置：`renderer/methods-toggle.ts`，声明合并进 `LiquidGlassRenderer` 接口，并加入 `toggleMethods`（经 `index.ts` 既有 `Object.assign` 注册到原型）。
  - 返回值：`true` 表示该 groupId 原先存在并已删除；`false` 表示不存在（幂等）。
  - **清理**：仅 `this.toggleStates.delete(groupId)` 对应的单组动态状态（`fraction/targetFraction/fractionVelocity/pressProgress/pressVelocity/targetPress/scaleX/Y/velocity/.../panelOffset` 等整个 `ToggleGroupState` 对象随 Map 条目移除）。
  - **不清理**：其他 group 的 `toggleStates` 条目与其字段；不执行 `toggleStates.clear()`；不动 `buttonStates`、`buttonConfigs`、`fgTextures`、`fgDirtyIds`、`elFboCache`、`backdropBlurCache`、FBO、program、buffer、shader 或任何 GL 资源；不重建 Renderer；不取消/新增 rAF（若被删组是唯一动画源，动画循环按既有逻辑在下一 tick 自然停止）；不调用 `requestRender()`（由注册表 `setElements` 提交及后续使用方按需触发）。
  - **首帧落位**：删除后再次 `setTabSelected(groupId, index, tabsCount)` 会走 `ensureToggleState` 首次创建路径，`fraction = targetFraction = index`，`targetFraction === tabIndex` 时直接早退 → 不播放 0→index 动画，保留 P1-2 行为；不影响旧 P1-2 TabBar（它使用独立 Renderer 且从不调用该方法）。
- diff 存放在 `vendor/VENDOR-PATCH-S1B.diff`。不修改任何 Shader、动画参数、渲染逻辑或其他方法。

### 3.4 S1-D 补丁（R-26：scene 模糊缓存的滚动判定改为帧级）

- **缺陷（R-26，已复现）**：`resolveBackdropTex()` 在 scene 分支里逐元素执行
  `const isScrolling = this.scrollY !== this._lastBlurCacheScrollY; this._lastBlurCacheScrollY = this.scrollY`。
  第一个场景玻璃把“滚动中”状态消费掉后，同帧后续场景玻璃会看到 `scrollY === _lastBlurCacheScrollY`，
  误判为静态场景并命中**旧**的 `scene_<id>_<qRadius>_<k|g>` 缓存（像素仍是滚动前的内容）。
  实测（修复前，真实 Renderer，DPR=1，两个场景玻璃 + 同帧“改色块 + `setScrollY(2)`”）：
  cache `.get` 日志出现 `scene_g1_8_k` **HIT**，第二块玻璃仍显示旧蓝色；交换两块玻璃的遍历顺序后，
  命中旧缓存的变成 `scene_g0_8_k`，证明缺陷跟随“第二个场景玻璃”，与元素 id 无关。
- **改动点（3 个文件、纯判定逻辑）**：
  1. `renderer/index.ts`：新增字段 `sceneScrollChangedThisFrame = false`；`_lastBlurCacheScrollY` 语义改为
     “上一次 render() 帧的 scrollY”（原先是逐元素更新的滚动比较基准）。
  2. `renderer/methods-render.ts`：在 `render()` 帧首计算一次
     `const sceneScrollChangedThisFrame = this.scrollY !== this.lastRenderedScrollY`，
     写入 `this.sceneScrollChangedThisFrame`，并把 `this._lastBlurCacheScrollY = this.scrollY` 从
     “逐元素”移到“每帧一次”；原有的 `if (this.allDirty || scrollY !== lastRenderedScrollY)` 脏矩形判定
     复用同一个布尔值，语义不变。
  3. `renderer/methods-render-glass-backdrop.ts`：scene 分支改为**只读**帧级标志
     `const isScrolling = this.sceneScrollChangedThisFrame || this.scrollY !== this._lastBlurCacheScrollY`，
     删除逐元素更新 `_lastBlurCacheScrollY` 的语句。第二个子句只在 `resolveBackdropTex` 于 `render()` 帧外
     被调用时生效（调试路径），保证帧外调用仍然保守地视为“可能在滚动”。
- **不改动**：不修改 `useBlurCache`（默认仍为 true）、不清空 `backdropBlurCache`、不给 scene key 增加内容版本、
  不改 `blurCacheMissesPerFrame`、不改任何 Shader/动画参数/绘制顺序/blur 算法、不新增或删除公开 API
  （新增字段为内部下划线/驼峰私有状态）。
- **行为变化**：滚动帧内**所有**场景玻璃都不再使用 scene cache（原先是第一个跳过、其余命中旧缓存），
  即滚动期间每帧重新计算场景模糊（仍受 `blurCacheMissesPerFrame=1` 的逐帧 miss 限流约束）；
  静止帧的缓存命中完全不变。属于正确性优先的取舍，性能影响在 S2/S3 实测（配合 R-30 的全局开关策略）。
- **残留（不属本补丁范围）**：滚动期间场景内容变化后，缓存条目本身仍是旧内容；滚动停止后可能再次命中旧条目。
  这属于 R-21（scene key 不含内容版本），Stage/Host 通过“scene 层元素变化时统一
  `clearBackdropBlurCache()`”缓解；本补丁不改变该行为，也未以全局关闭 blur cache 的方式掩盖。
- **差异文件**：本补丁单独 diff → `vendor/VENDOR-PATCH-R26.diff`；当前 vendor 相对上游的**全量**差异
  （S2 / S8 / S1-B / S1-D 四个补丁）→ `vendor/VENDOR-DIFF-UPSTREAM.diff`。

### 3.5 S1-E 补丁（R-31：solid 背景路径的帧缓冲/纹理反馈回路）

- **缺陷**：使用 `setBackgroundColor(...)`（而非 `loadWallpaperFromSource()` 注入 wallpaper）时，非玻璃场景元素
  （`kind:'plain-rect'`）**只在第一帧被绘制**，第二帧起从场景 FBO 消失；`markAllDirty()` 后仍复现。
- **根因（实测定位）**：`renderBackground()` 的 solid 分支只调用 `drawSolidFill()`，**不重绑纹理单元**；
  而上一帧末尾的最终 blit（`drawCopy(curTex)`）把场景纹理 `fboATex` 留在 **纹理单元 0**。下一帧
  `bindFBO(fboA)` 时，`fboA` 的颜色附件正是 `fboATex` → 构成 **WebGL 帧缓冲/纹理反馈回路**，
  WebGL 会**静默丢弃**命中反馈回路的 draw。plain-rect 程序声明了 `uContinuousSdf` sampler（默认采样单元 0），
  因此被丢弃；wallpaper 分支恰好会重绑单元 0（改为壁纸纹理），所以不复现。
  实测证据：失败帧采样到 `units[0]=fboATex` 且当前 FBO=fboA；每帧绘制前解绑纹理单元后连续三帧均正常。
- **修复**：`methods-render-background.ts` 的 `backgroundColor` 分支在 `drawSolidFill()` 之前
  `gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, null)`（与 wallpaper 分支“占用单元 0 前先重绑”
  的既有约定一致）。**只改这一处**，不动 Shader、绘制顺序、玻璃折射算法或任何其它方法。
- **影响**：solid 背景路径下 plain-rect / progressive-blur / text 场景表面可逐帧正确绘制与更新；
  wallpaper 路径行为完全不变（该分支未被修改）。
- **差异文件**：本轮相对上一提交的差异 → `vendor/VENDOR-PATCH-S1E-R31.diff`（24 行）。

### 3.6 S1-E 补丁（R-21：scene 模糊缓存的内容版本）

- **缺陷**：scene 模糊缓存的 key 为 `scene_<id>_<qRadius>_<k|g>`，**不含内容版本**。场景内容变化后，
  旧条目仍然存在：滚动期间因为“跳过缓存”而看不到旧内容，但**滚动停止后旧条目会被重新命中**，
  玻璃又显示变化前的场景（第十二轮 QA §五 复现）。
- **修复**：给 scene 缓存条目增加**场景内容版本**，版本不匹配的条目视为 miss（不删除、不禁用缓存、不改 key 格式）：
  1. `index.ts`：新增内部字段 `sceneContentVersion = 0`；`backdropBlurCache` 条目类型增加可选 `sceneVersion`。
  2. `methods-elements.ts`：`setButtons()` 计算**非玻璃表面元素**（`plain-rect` / `progressive-blur` / `text`）的
     签名（rect + 颜色/内容/字号等绘制相关字段），与上一份元素表比较；增删改任一表面元素即 `sceneContentVersion++`。
     玻璃元素（`button` / `glass-shape`）**不**参与版本计算 —— 指示器/按压动画不得清空场景缓存（决策 4）。
  3. `methods-render-glass-backdrop.ts`：scene 分支查表时校验 `entry.sceneVersion === this.sceneContentVersion`，
     不匹配即按 miss 处理（随后用新模糊覆盖同一 key）；写入条目时记录当前 `sceneContentVersion`。
  4. `methods-scroll.ts`：`setBackgroundColor()` 真正改变颜色时 `sceneContentVersion++`（背景是场景内容）。
  5. `methods-wallpaper.ts`：`uploadWallpaper()` 上传新壁纸后 `sceneContentVersion++`（壁纸是场景内容）。
- **不改动**：不改 `useBlurCache`（保持默认 true）、不清空 `backdropBlurCache`、不改 scene key 格式、
  不改 `blurCacheMissesPerFrame`、不改 Shader / blur 算法 / 绘制顺序 / 动画参数、不新增公开 API
  （`sceneContentVersion` 为实例字段）。
- **生命周期**：版本只随“场景内容”变化递增；条目在版本失配时被当作 miss 并被同 key 的新条目覆盖，
  不产生额外 key 膨胀（LRU 上限 64 机制不变）。
- **残留**：运行期**非配置驱动**的表面重绘（例如将来带 enterProgress 动画的表面）不改变配置签名，
  不会被版本机制发现；此时仍需由上层（Host/Stage）显式失效缓存。
- **差异文件**：本轮相对上一提交的差异 → `vendor/VENDOR-PATCH-S1E-R21.diff`（161 行）；
  当前 vendor 相对上游的**全量**差异（S2 / S8 / S1-B / S1-D / S1-E）→ `vendor/VENDOR-DIFF-UPSTREAM.diff`（401 行）。

### 3.7 S1-F 补丁（场景签名覆盖补齐 + 运行期状态依赖）

> 第十四轮审查意见：S1-E 的 `sceneSurfaceSignature()` 只覆盖少数字段（缺 `enterProgress`、
> `enterStretchFactor`、`scroll`、`text.maxLines`、`text.icon` 等），无法保证未来所有表面变化都能失效缓存。
> 本补丁只补齐覆盖范围，不改变 R-21/R-26 的机制。

- **1）整份配置的规范化签名**（`methods-elements.ts`）
  - 新增 `NON_VISUAL_SURFACE_FIELDS = { hitRect, id }` 与 `canonicalValue()`（键排序的确定性序列化，
    语义与 JSON 一致：undefined/function/symbol 视为缺省）。
  - `sceneSurfaceSignature(el)` 改为：玻璃元素（`button` / `glass-shape`）返回 `''`；
    非玻璃表面（`plain-rect` / `progressive-blur` / `text`）返回 **整份元素配置的规范化签名**。
  - 覆盖范围因此自动包含：`rect`、`clipRect`、`cornerRadius`、`useContinuousSdf`、
    `enterProgress` / `enterSafeProgress` / `enterStretchFactor`、`scroll`、`plainRect.color`、
    `progressiveBlur.*`、以及 text 的全部字段（`content` / `color` / `fontSizePx` / `fontWeight` /
    `align` / `wrap` / `maxLines` / `valign` / `paddingPx` / `halo` / `icon`）。
  - 未来新增的绘制相关字段会自动进入签名，无需再逐轮补审计。
- **2）运行期状态依赖的表面**（`index.ts`、`methods-elements.ts`、`methods-dirty.ts`、`methods-animation.ts`）
  - `setButtons()` 维护两个集合：`surfaceIds`（非玻璃表面元素 id）、`surfaceGroupIds`
    （驱动表面的 toggle 组：`isToggleTrack` / `isSliderFill` / `isBottomTabContent`）。
  - `markElementDirty(id)`：若 id 属于 `surfaceIds` → `sceneContentVersion++`
    （表面被标脏 = 其像素变了：按压着色、动画填充、文本重栅格化）。
  - 动画循环：若正在动画的 toggle 组属于 `surfaceGroupIds` → `sceneContentVersion++`
    （轨道颜色 / 填充宽度 / tab 内容缩放随分数变化，配置未变但场景内容在变）。
- **不改动**：不改 `useBlurCache`、不清 `backdropBlurCache`、不改 scene key 格式、
  不改 `blurCacheMissesPerFrame`、不改 Shader / blur 算法 / 绘制顺序 / 动画参数、不新增公开 API；
  玻璃元素变化**仍然不**失效 scene cache（决策 4）。
- **代价与残留**：动画表面（`enterProgress` 等）每帧改配置 → 每帧版本自增 → scene 缓存逐帧重算
  （正确但有成本，需在 S2 真实规模下评估）；规范化签名开销随元素数线性增长（当前元素数个位数，实测无感知）。
- **差异文件**：本轮相对上一提交的差异 → `vendor/VENDOR-PATCH-S1F.diff`（161 行）；
  当前 vendor 相对上游的**全量**差异（S2 / S8 / S1-B / S1-D / S1-E / S1-F）→ `vendor/VENDOR-DIFF-UPSTREAM.diff`（488 行）。

### 3.8 S2-A 补丁（可选透明画布 + 透明 Scene 清屏）

> 用途：让**全局 Stage**（全视口 canvas）叠加在 DOM 页面之上时，只在绘制了玻璃元素的区域不透明，
> 其余区域保持透明，从而可以只迁移一张真实卡片而不遮挡整页。

- **修改点 1 — `index.ts` 构造函数**：`constructor(canvas, options = {})` 新增可选参数
  `options.alpha`。`alpha === true` 时：`this.transparentCanvas = true`，并以
  `getContext('webgl', { alpha: true, premultipliedAlpha: true, ... })` 创建 context；
  默认（`alpha !== true`）保持上游的 `alpha:false / premultipliedAlpha:false`，
  因此**旧用户（P1-2 底栏 canvas、P0 lab 页）行为完全不变**。
  - `premultipliedAlpha: true` 的原因：元素着色器输出的是**预乘**颜色（`vec4(rgb*alpha, alpha)`），
    透明画布必须以预乘方式合成，否则边缘发黑。
  - 新增实例字段 `transparentCanvas = false`。
- **修改点 2 — `methods-render.ts`**：`render()` 的早退条件增加 `&& !this.transparentCanvas`，
  即透明模式下即使没有壁纸/背景色也继续渲染（否则永远没有帧）。
- **修改点 3 — `methods-render-background.ts`**：`renderBackground()` 在 `transparentCanvas` 时
  不再填充壁纸/纯色背景，而是把 scene FBO 清为 `(0,0,0,0)`（`gl.clearColor(0,0,0,0)` + `gl.clear`），
  使 canvas 在未绘制区域保持透明。
  - 透明模式下**不应**再注入全屏壁纸：那会让 canvas 重新变成不透明并盖住页面。
  - 最终 blit 使用的 `COPY_FRAGMENT_SHADER` 本就是 `gl_FragColor = texture2D(uTexture, uv)`，
    会保留 alpha，无需额外改动。
- **不改动**：不改 Shader 源码、不改元素/玻璃参数、不改 `useBlurCache`、不改缓存 key、不改绘制顺序、
  不改任何公开方法签名之外的行为；不引入新依赖。
- **行为边界**：透明模式仅供“Scene-only”的全局舞台使用（元素 + 局部背景表面）；
  独立壁纸采样路径（`wallpaper_*` 缓存）在该模式下不适用。
- **差异文件**：本轮相对上一提交的差异 → `vendor/VENDOR-PATCH-S2A.diff`（79 行）；
  当前 vendor 相对上游的**全量**差异（S2 / S8 / S1-B / S1-D / S1-E / S1-F / S2-A）
  → `vendor/VENDOR-DIFF-UPSTREAM.diff`（552 行）。

### 3.9 S2-B 补丁（`plain-rect` 可选渐变填充 + 逐角圆角）

> 用途：将 Home Hero 的 CSS 背景（`radial-gradient(...) + linear-gradient(150deg, ...)`）真实绘制进
> 全局 Scene，使 S2-A 统计卡片的玻璃采样到 Hero 渐变；禁止使用 DOM 截图或外部图片上传。

- **配置扩展（`types.ts`）**：
  - `PlainRectGradientSpec { type: 'linear' | 'radial'; angleDeg?; center?: [x,y]; radius?: [x,y]; stops: PlainRectGradientStop[] }`
    （`stops` 最多使用 3 个；`offset` 为 0..1）。
  - `PlainRectSpec` 新增可选 `gradient?: PlainRectGradientSpec` 与 `cornerRadii?: [TL,TR,BR,BL]`；
    `color` 仍为必填字段，渐变元素用于 fallback / 调试。
- **Shader（`shaders/scene-fg.ts`）**：`PLAIN_RECT_FRAGMENT_SHADER` 新增 `uGradientMode`（0 solid / 1 linear / 2 radial）、
  `uGradientDir/uGradientLength`（CSS 线性渐变角度与渐变线长度，top-left 坐标 y 向下）、
  `uGradientCenter/uGradientRadius`（椭圆径向渐变相对元素 rect 的归一化位置/半径）、
  3 个颜色停止（`uGradientColor0..2`）与 3 个 offset（`uGradientOffsets`）。
  `uGradientMode=0` 时执行原有 `uColor` solid 路径；渐变路径中 `uColor.a` 承载 `enterProgress` 的 alpha 乘子。
- **Renderer（`methods-render-nonglass-plain-rect.ts` / `methods-uniforms.ts`）**：
  - `cacheUniforms()` 增加上述 plain-rect uniform location。
  - 仅对非 toggle/slider 的 `plain-rect` 读取 `plainRect.gradient`；设置对应 uniform；无渐变时强制 `uGradientMode=0`（避免上一个元素的 uniform 残留）。
  - `plainRect.cornerRadii` 存在时覆盖 `setSdfUniforms()` 写入的统一 `uCornerRadii`（用于 Hero 的 `0 0 30px 30px`）；此时使用解析 SDF（`useContinuousSdf=false`）。
  - 渐变模式下 `uColor.a = enterA`；solid 模式保持 `uColor.a = color.a * enterA`。
  - 颜色停止插值使用非预乘 RGBA；径向叠加层由调用方将透明停止写成同色 alpha=0，以避免深色边缘（与 CSS 预乘插值观感一致）。
- **默认行为不变**：未提供 `gradient`/`cornerRadii` 的所有既有 `plain-rect`（底栏、卡片背景、toggle/slider 等）走完全相同的 solid 路径；
  不修改任何其他 ElementKind、Shader、缓存 key、绘制顺序、`useBlurCache` 或动画参数。
- **不新增公开方法**；新增配置字段自动进入 S1-F 的整份配置规范化场景签名（渐变参数变化会触发 `sceneContentVersion++`）。
- **差异文件**：本轮相对上一提交的差异 → `vendor/VENDOR-PATCH-S2B.diff`（209 行）；
  当前 vendor 相对上游的**全量**差异（S2 / S8 / S1-B / S1-D / S1-E / S1-F / S2-A / S2-B / S2-B-fix）
  → `vendor/VENDOR-DIFF-UPSTREAM.diff`（765 行；含 `--strip-trailing-cr` 行尾归一化）。

### 3.10 S2-B-fix 补丁（路由往返透明画布反馈回路修复）

> 故障：首页 → 选座 → 返回首页后，Hero 渐变背景与卡片背景 surface 消失、玻璃卡片只留下黑色轮廓，Console 出现
> `GL_INVALID_OPERATION: glDrawArrays: Feedback loop formed between Framebuffer and active Texture.`（3 次）。

- **根因**：透明 Stage 模式 `renderBackground()`（`methods-render-background.ts` 的 `transparentCanvas` 分支）只做
  `bindFBO(fboA)` + clear，**没有重绑纹理单元 0**。上一帧末尾的最终 blit `drawCopy(curTex)`（`methods-fbo.ts:326-337`）
  把场景纹理 `fboATex` 留在纹理单元 0；离开首页时元素表清空、返回后 `setElements()` 重新加入 3 个 `plain-rect`
  （Hero linear/radial + 卡片 backdrop），它们的 `plainRectProgram` 声明 sampler `uContinuousSdf`（默认单元 0），
  而当前 FBO `fboA` 的颜色附件正是 `fboATex` → WebGL 判定帧缓冲/纹理反馈回路并**静默丢弃 draw**。
  S2-A 只有 1 个 plain-rect 且当时未逐像素验证路由返回后的画面；S2-B 新增 2 个渐变 plain-rect 后问题稳定复现。
  该缺陷与 §3.5（S1-E R-31）同类，但当时只修复了 `backgroundColor` 分支，透明分支（S2-A 引入）遗漏。
- **修复（最小改动，1 处 2 行）**：在 `transparentCanvas` 分支 `gl.clearColor/gl.clear` 之前增加
  `gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, null)`，与 solid（R-31）/ wallpaper 分支约定一致。
- **不改动**：不改 Shader、不重建 Renderer/Canvas、不清 blur cache、不关 `useBlurCache`、不改 Registry/Host、
  不改 plain-rect 其他绘制路径/绘制顺序/动画参数；不新增公开 API。
- **验证**：真实 Renderer 透明模式 `setElements([gradient]) → render → setElements([]) → render → setElements([gradient]) → render`
  像素由 `[0,129,126,255] → [0,0,0,0] → [0,129,126,255]`（修复前返回帧会被丢弃为 `[0,0,0,0]`）；
  实际首页真实点击往返 5 次，每次 owner=3 / 元素=4 / Stage ready / Canvas 同一节点 / 无 GL 警告，
  截图 `s2-b-route-return-after.png` 与首次加载一致；R-21/R-26/R-31 回归通过。
- **差异文件**：`vendor/VENDOR-PATCH-S2B-ROUTE-RETURN.diff`（23 行）；
  全量差异见 `vendor/VENDOR-DIFF-UPSTREAM.diff`（765 行）。

## 4. 上游已知问题（来自 `worklog.md` 阅读结论）

S1 阶段通读 `worklog.md`（418 行）后，与纹理 / FBO / Shader 相关的已知记录：

1. **模糊缓存容量与 LRU**：`backdropBlurCacheMax = 64`（`renderer/index.ts` 字段）；独立路径 key 为 `wallpaper_<qRadius>_<type>`，场景路径为 `scene_<id>_<qRadius>_<type>`；半径按 CSS px 量化到 0.1，**不含 dpr**；超出上限按 Map 插入顺序淘汰并回收到 FBO 池（`methods-fbo.ts` 的 `evictBackdropBlurCacheIfNeeded` / `acquireCacheFBO` / `releaseCacheFBO`）。
2. **每帧 blur cache miss 限流**：`blurCacheMissesPerFrame = 1`；缓存开启时，一帧内超出预算的 miss 退回 `didBlur=false`（渐进填缓存）；缓存关闭（`useBlurCache=false`）时该限流不再生效（否则会丢 blur）。
3. **`useBlurCache` 切换**：关闭时 `clearBackdropBlurCache()` + `markAllDirty()`；上游 benchmark 时强制关闭。
4. **`readPixels` 很慢**：worklog 记录 SwiftShader 下 64×64 回读 14–228 ms；仅用于 debug overlay 的 snapshot，且受 `showBlurCachePreview` 开关控制。P0 不启用这些 overlay。
5. **场景缓存 key 曾误含 dpr**（已修复）：现两条路径统一用 CSS px 半径量化。
6. **HMR / 多实例**：`worklog.md` 中未发现与 `loadWallpaper` 注入非 URL 纹理相关的既有实现；上游只有 `loadWallpaper(string)` 一条路径。

## 5. 后续同步方式

1. 取上游新版本（zip 或 `git clone https://github.com/martin65536/liquid-glass-webgl`），记录新的 commit / 压缩包哈希到本文件 §1。
2. 用 `diff -r <上游>/src/components/liquid-glass/renderer vendor/renderer` 与 `shaders` 对比，确认除 §3 记录的补丁外无其他差异。
3. 若上游修改了 `methods-wallpaper.ts`：先还原为上游新版，再按 §3.1 重新应用 M2 补丁（`VENDOR-PATCH-S2.diff` 为参考），确保 `loadWallpaper` 行为不变、`loadWallpaperFromSource` 保留宽高校验与职责边界。
4. 重跑 P0 验收门（`migration-docs/06-p0-validation-plan.md` §9）后再进入下一阶段。
5. 任何新增本地补丁都必须先登记到本文件 §3，不得静默修改。

## S3 · 2026-12-16

S3 透明 Stage 的底栏阴影和指示器暗色覆盖使用 blendFuncSeparate。RGB 保持原混合，Alpha 用 ONE / ONE_MINUS_SRC_ALPHA 保留场景覆盖率，避免底层 CSS 透出冲淡选中反馈。见 VENDOR-PATCH-S3.diff 和累计 diff。

## Dock 按压镜片与缩放

见 VENDOR-PATCH-DOCK-LENS.diff。首次上传高光遮罩前显式切到 TEXTURE12，避免覆盖 TEXTURE11 的底栏快照。无壁纸时 uIndicatorBackdrop=2，镜片超出胶囊部分也用 sceneUv 采样快照，避免把 Hero 当作镜片下方背景。原壁纸模式仍为 1。

透明 Stage 无壁纸时，底栏快照已包含底座高光。为避免长按时镜片下缘叠成白圈，跳过底座按压白光和模式 2 的内圈描边，底座与镜片的边缘高光随按压分别降至原强度的 8% 和 45%。松手后恢复。

### 底栏手势来源

`tab-drag.ts` 提取自同一上游快照 `catalog/helpers-drag.ts` 的 `makeTabDragInteractions`。保留 getTabTarget、相对位移、3px 判定及 endTabDrag 后选择的顺序。Host 按手势保存状态，替代 React ref 类型和模块级集合。Vue 接管指针捕获、4px 移动阈值、180ms 静止长按、取消和路由。材质对照 `catalog/build-bottom-tabs.ts`、`constants.ts`、`palettes.ts` 的浅色配置。保留应用的固定定位、Scene 采样、DOM 图标和文字。

传入 dockHeight 时，浮起镜片宽度按实测 Tab 宽、镜片高度增量和底座圆弧中心外移量计算。长按稳定后端头与上下边等距，拖动保留速度拉伸。
