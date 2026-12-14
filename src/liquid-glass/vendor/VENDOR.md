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
