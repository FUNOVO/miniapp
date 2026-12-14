# 06 · P0 独立运行验证方案

> 第二轮交付。基于 `01`–`05` 的源码审计，修正技术表述并给出可直接执行的 P0 实验设计。
> 本轮**不改业务代码、不开始 Renderer 移植**，只出方案。
> 上游根：`liquid-glass-webgl-main/`；Vue 根：`d:/TarimEDU/Developm/yuyue/server/miniapp`
> 行号格式：`文件:行号`，均来自实际源码。

---

## 0. 本轮修订摘要（与第一轮的差异）

| 项 | 第一轮表述 | 第二轮修正 | 依据 |
|---|---|---|---|
| 真实页面折射 | R-04 写作"不可实现" | 改为"WebGL 不能直接读取任意 DOM 的实时像素，但可通过 DOM 采集近似，或把页面视觉迁移进 WebGL 场景直接采样"；明确 A/B/C 三分类，**最终目标 C，B 仅为可选过渡** | 见 §1 |
| 纹理注入 | 推荐 `Object.assign` 原型外挂 `setWallpaperImage()` | 改为**最小修改 vendor 的 `methods-wallpaper.ts`**（抽出上传函数 + 新增 `loadWallpaperFromSource`）；不采用未经验证的原型外挂作为主方案 | 见 §3.3 |
| 许可 | "整入即需 AGPL 开源整个前端" | 改为"需按实际整合方式/分发方式/网络服务方式做许可评估"；风险提醒保留 | 见 `05` R-01 |
| P0 范围 | 只有一句"环境与链路验证" | 独立成文档，明确最小调用链、最小配置、页面结构、验收方法与门禁 | 本文 §2–§10 |

> **第三轮 S0 修订（2026-12-14）**：
> ① 明确 `loadWallpaperFromSource()` 负责全部状态更新并调用 `requestRender()`，**调用方不得重复调用**；上传前必须校验源宽高 > 0（§3.3、§2.1 ⑤）。
> ② 重新界定 A/B/C：A 与 B 走**外部纹理注入通道**，**C 不经过该通道**、直接采样 renderer 自绘场景 FBO；P0 的 A1 用 A，A2 验证 C 的核心采样路径（§1.1、§1.2）。
> ③ 删除两条脆弱判断（`renderGlassElementPass.toString()` 含 `uRefractionAmount`、原型方法数 `>= 80`），改为：关键方法存在 + DevTools 断点调用栈进入原版文件 + 原版 Program 链接成功 + 实际折射效果（§9.1）。
> ④ `readPixels` 降级为可选辅助，并补全 framebuffer 绑定、读取时机、CSS/设备像素换算、WebGL 左下原点与 `fboH - 1 - cy`（§9.2、U-5）。
> ⑤ 同步修正 `03` §3.1 第 4 条：`setElements()` 后不需要调用 `setInteractiveValue()`，仅 toggle/tab 等需要。
>
> **实施与验收结果见 `07-p0-acceptance-record.md`**（S1–S8 全部通过）。
>
> **当前状态：P0 已完成（2026-12-14）。** 本文 §1–§10 为实现前的原始验证方案，保留作为历史依据；§8 已补状态列，§11 已清理已解决项，§12 已替换为实际验收结论。P1 的前置检查见 `08-p1-tabbar-implementation-plan.md`。

---

## 1. 修正后的技术目标

### 1.1 三种纹理来源（必须区分）

| 分类 | 纹理从哪来 | 是否依赖外部纹理上传 | 与源码的对应 |
|---|---|---|---|
| **A. 图片 / Canvas 测试纹理** | 外部图片或离屏 Canvas，通过 `loadWallpaperFromSource()` 注入为 `wallpaperTexture` | **是**（走 `loadWallpaperFromSource`） | 独立采样走 `uWallpaperSampler` + `coverUv`（`methods-render-glass-element-pass.ts:81-85`、`element-utils.ts:184-207`） |
| **B. DOM 页面内容采集** | 第三方库把 DOM 截成位图，**同样作为外部纹理**经 A 的通道注入 | **是**（复用 A 的注入入口） | 仅是把源从 Canvas 换成截图位图；有延迟与跨域代价（单次 15–80 ms，待实测） |
| **C. Renderer 自绘场景** | `plain-rect` / `progressive-blur` / `text` / 渐变由 renderer 自己绘制进场景 FBO（`curTex`），玻璃直接采样 | **否**（不经过 `loadWallpaperFromSource`，不依赖任何外部截图） | 场景采样走 `uBackdrop = curTex` + `sceneUv`（`methods-render-glass-element-pass.ts:65`、`element-utils.ts:127-129`）；非玻璃元素绘制见 `methods-render-nonglass*.ts` |

### 1.2 路线结论

- **最终目标是 C**：页面视觉逐步由 renderer 绘制，玻璃采样 renderer 自己画的场景 FBO，**不依赖外部截图纹理上传**。
- **B 只是可选过渡**，且必须通过 A 的注入通道实现；**不得成为最终架构的必要依赖**。
- **A 与 C 走的是两条不同的采样路径，不是同一个上传通道**：
  - A 改变的是 `wallpaperTexture`，玻璃在 `uSampleWallpaper=1` 时采样它；
  - C 不触碰 `wallpaperTexture`，玻璃在 `uSampleWallpaper=0` 时采样 `curTex`（场景 FBO）；壁纸只是场景的第一层底图。
- **P0 的分工**：A1 验证 A（注入的 Canvas 纹理参与折射）；**A2 验证 C 的核心采样路径**（玻璃采样 renderer 自绘场景 FBO，不依赖 DOM 截图，也不依赖外部 Canvas 作为"场景内容"）。

### 1.3 能力边界（修正后的准确表述）

> WebGL **无法**在着色器里直接读取浏览器中任意 HTML 元素的实时像素——没有这样的 API。
> 但可以通过 **DOM 采集**（`html2canvas` / `modern-screenshot` / SVG `foreignObject`）把页面渲染成位图后上传，从而"近似"实时折射；也可以把页面视觉内容**迁移到 WebGL 场景**，让玻璃直接采样 renderer 自己绘制的纹理，这条路没有采集开销，也是本项目的最终形态。

---

## 2. 原版 Renderer 的 P0 调用流程

### 2.1 时序（源码级）

```
① new LiquidGlassRenderer(canvas)          renderer/index.ts:948
      ├─ canvas.getContext('webgl', {...})  :969-977   ← 必须成功，否则抛错
      ├─ 19 个 createProgram               :980-1000
      ├─ quadBuffer + 19 个 aPos           :1003-1031
      ├─ fgCanvas(2d) + dummyTex           :1034-1050
      ├─ cacheUniforms()                   :1053
      └─ detectSoftwareRenderer()          :1065,1085

② renderer.setBackgroundColor(null)        methods-scroll.ts（默认就是 null，可省）
   ⚠️ 一旦设置 backgroundColor，`independent` 会被强制为 false（transform:294-295）

③ renderer.dpr = min(devicePixelRatio, 2)  ← 必须在 resize 之前
   renderer.blurDownsample = 4（可选）      ← 必须在 resize 之前（决定模糊 FBO 尺寸）

④ renderer.resize(cssW, cssH)              methods-wallpaper.ts:267
      ├─ canvas.width/height = round(css*dpr) ; gl.viewport
      ├─ resizeFBOs(w,h)  → 懒创建 10+ 组 FBO   methods-fbo.ts:96
      ├─ 清空 elFboCache ; markAllDirty ; requestRender

⑤ await renderer.loadWallpaper(src)          methods-wallpaper.ts:29
   ／ renderer.loadWallpaperFromSource(canvas)  ← 本方案新增（§3）
      ├─ 校验源宽高 > 0（否则抛错，不动旧状态）
      └─ 上传纹理 + wallpaperTexture/Size/Ready + 释放旧纹理
         + clearBackdropBlurCache + wallpaperVersion++ + markAllDirty + requestRender
         ⚠️ 内部已含 requestRender，调用方不得再补调

⑥ renderer.setElements([最小配置])           methods-elements.ts:76 → :81
      ├─ 建 ElementState（interactiveValue=0）  :170-190
      ├─ 前景脏标记 / 缓存签名 diff            :96-160, 207-215
      └─ requestRender

⑦ （可选）renderer.setInteractiveValue(id, v) ← 只有 toggle/slider/tab 需要
   （P0 不用）

⑧ 交互：renderer.setPressed(id, true, {x,y}) methods-elements.ts:267
        renderer.setDragPosition(id,{x,y})   :318
        renderer.setPressed(id, false)       :267
      └─ 内部 startAnimation() 起弹簧循环    :303-315

⑨ 卸载：renderer.dispose()                   methods-dispose.ts:16
      ├─ cancelAnimationFrame(rafId)
      ├─ cancelAnimationFrame(animRafId)
      └─ 删除约 20 类 texture/framebuffer/program + quadBuffer
```

### 2.2 每一步的硬约束（不满足会静默失败）

| # | 约束 | 源码依据 | 违反后果 |
|---|---|---|---|
| 1 | canvas 必须能拿到 `webgl` 上下文（**不是 webgl2**） | `index.ts:969` 固定字符串 `'webgl'` | 直接抛 `WebGL not supported` |
| 2 | `dpr` 必须在**首次** `resize()` 前赋值 | `resize()` 只在 `this.dpr<=0` 时写默认值（`methods-wallpaper.ts:271-276`） | 后续设置的 dpr 不会重算 FBO，画面糊/过大 |
| 3 | `blurDownsample` 必须在**首次** `resize()` 前赋值 | FBO 尺寸在 `resizeFBOs` 内确定（`methods-fbo.ts:196-200`） | 模糊半径与缓冲区不匹配 |
| 4 | 纹理必须在上传后置 `wallpaperReady=true` | `render()` 早退：`if (!this.wallpaperReady && !this.backgroundColor) return`（`methods-render.ts:78-81`） | 一直黑屏，且 `needsRedraw` 已被清空 |
| 5 | 元素 `id` 必须稳定 | `buttonStates`/`elFboCache`/`fgTextures` 均以 id 为键（`methods-elements.ts:170-215`） | 状态错位、按压无效 |
| 6 | `setElements` 后不需要 `setInteractiveValue`（除非用 toggle/tab） | 新建时 `interactiveValue=0`（`:175`），但 `pressProgress` 独立 | 无影响 |
| 7 | 卸载必须 `dispose()` | `methods-dispose.ts:16-155` | rAF 泄漏 + WebGL 上下文常驻 |
| 8 | 不要给容器加 `transform/filter` 祖先 | CSS 层面约束（见 `02` §11） | canvas 尺寸测量正常但视觉偏移 |

### 2.3 React 宿主是否提供了 P0 必需的状态？

逐项核对 `context.tsx` 与 `context/use-renderer-prop-sync.ts` 推送的字段：

| 宿主动作 | P0 是否需要 | 说明 |
|---|---|---|
| `setBackgroundColor(backgroundColor)` | 否 | 默认 null；设置后 `independent` 恒 false（`transform:294-295`） |
| `loadWallpaper(src)` | **是（改造成注入 Canvas）** | 见 §3 |
| `loadSdfTexture('/clock_sdf.webp')` | 否 | 只服务锁屏时钟 SDF 玻璃 |
| `dpr` | **是** | 直接影响清晰度 |
| `blurTapCap` / `blurDownsample` / `dynamicBlurDownsample` | 可选 | 默认 9 / 4 / false 可用 |
| `cornerStyle` | 否 | 默认 1，且 shader 未读该值（`sdf.ts:9` 死 uniform） |
| `usePerElementFbo` / `quickToggles.perElementFbo` | 否 | 默认 false → ping-pong 路径（P0 更直观） |
| `useKawaseBlur` / `useBlurCache` / `kawaseQuality` | 否 | 默认 true / true / 1.0 |
| `capsuleSdfQuality` / `noContinuousSdf` | 否 | 默认 0.5 / true |
| `directBackdropSample` | 否 | renderer 级默认 **true**（`index.ts` 字段），但元素级 `directBackdropSample` 未设时不会让元素变独立 |
| `setContentHeight` / `setScrollY` | 否 | P0 不做滚动 |
| `toggleTargets` / `tabTargets` | 否 | P0 不做 toggle/tab |
| `perfMonitorEnabled` | 可选 | 调试读数用 |

**结论：P0 必须由宿主补齐的只有 3 项——`dpr`、`resize`、纹理注入。** 其余全部有安全默认值。这也是"Renderer 可以脱离 React 独立运行"的直接证据：`context.tsx` 的 348 行里，真正驱动渲染的只有上述 3 个 + 事件 + 元素推送。

---

## 3. 纹理来源与更新方式

### 3.1 原版 `loadWallpaper()` 的完整执行过程

`methods-wallpaper.ts:29-66`：

| 步骤 | 代码行为 | 作用 |
|---|---|---|
| 1 | `const img = new Image(); img.crossOrigin='anonymous'` | 只接受 URL；跨域图片需要 CORS 头 |
| 2 | `await` `onload/onerror` 的 Promise | 失败抛 `Failed to load wallpaper` |
| 3 | `if (this.wallpaperTexture) gl.deleteTexture(...)` | **旧纹理立即释放** |
| 4 | `createTexture` + `bindTexture` | — |
| 5 | `pixelStorei(UNPACK_FLIP_Y_WEBGL, false)` | 纹理第 0 行 = 图像顶部（**不翻转**） |
| 6 | `texImage2D(TEXTURE_2D, 0, RGBA, RGBA, UNSIGNED_BYTE, img)` | 6 参数重载，接受任意 `TexImageSource` |
| 7 | `w=img.naturalWidth; h=img.naturalHeight` | 尺寸来源 |
| 8 | POT → `generateMipmap` + `LINEAR_MIPMAP_LINEAR`；非 POT → `LINEAR` | WebGL1 对 NPOT 禁止 mipmap |
| 9 | `MAG=LINEAR`、`WRAP_S/T=CLAMP_TO_EDGE` | — |
| 10 | `wallpaperTexture=tex`、`wallpaperSize=[w,h]`、`wallpaperReady=true` | 三个渲染期读取的状态 |
| 11 | `clearBackdropBlurCache()` | 模糊结果按半径缓存，壁纸变了必须全清（`methods-fbo.ts:248-261`） |
| 12 | `wallpaperVersion++` | 独立元素的 `elFboCache` 版本戳（`methods-render-glass-pef-cache-resolve.ts:81,131,148`） |
| 13 | `markAllDirty()` | 所有缓存条目 `valid=false` |
| 14 | `requestRender()` | 置 `needsRedraw=true` 并申请一帧（`methods-animation.ts:365`） |

> 第 11–14 项缺一不可：漏 `clearBackdropBlurCache` → 玻璃里是旧背景的模糊；漏 `wallpaperVersion++` → PEF 缓存命中旧玻璃；漏 `requestRender` → 画面不更新（`needsRedraw` 已是 false）。

### 3.2 `texImage2D` 能否直接接收 Canvas/ImageBitmap？

**能。** 原版用的就是接受 `TexImageSource` 的 6 参数重载（`gl.texImage2D(target, level, internalformat, format, type, source)`，`methods-wallpaper.ts:44`）。规范上 `TexImageSource = HTMLImageElement | HTMLCanvasElement | HTMLVideoElement | ImageBitmap | ImageData | OffscreenCanvas` 均可。约束：

- 内部格式必须 `RGBA` + `UNSIGNED_BYTE`（原版即是）；
- 传入 `ImageData` 时宽高取 `source.width/height`；传入 `HTMLCanvasElement` 时取 `canvas.width/height`（**设备像素，不是 CSS 像素**）；
- `UNPACK_FLIP_Y_WEBGL=false` 必须保持，因为 `coverUv()` 以"画布左上原点、y 向下"映射 UV（`shaders/sdf.ts:157-173`），与"纹理第 0 行 = 源顶部"配套。上传时翻转会得到上下颠倒的背景。

### 3.3 三种注入实现方式的比较与推荐

| 方案 | 做法 | 改动面 | 状态更新完整性 | 上游升级冲突 | 评价 |
|---|---|---|---|---|---|
| **M1** 改 `loadWallpaper` 签名 | 接收 `string \| TexImageSource`，内部按类型取源 | 约 10 行（`:29-47`） | 完整（仍是同一段上传代码） | 小（1 处签名 + 1 处尺寸取值） | 可行但类型语义变模糊 |
| **M2** 抽出上传函数 + 新增 `loadWallpaperFromSource(source)` | 把 `:38-66` 的上传/状态更新抽成模块级 `uploadWallpaper(r, source, w, h)`；`loadWallpaper` 变薄；新增一个薄方法 | 约 35 行（其中 25 行是**搬运**，非重写） | **完整**（单一实现，不可能漏状态） | 中（搬运会产生 diff，但可整段 re-apply） | **推荐** |
| **M3** 原型外挂 `setWallpaperImage()` | `Object.assign(LiquidGlassRenderer.prototype, {...})`，复制 40 行上传逻辑 | 0 行改动 vendor | **靠复制**，10 项状态任一遗漏即隐性 bug | 0，但上游字段改名时**静默失配** | 不推荐作为主方案（正是任务指出的"未经验证的原型外挂"） |
| **M4** Adapter 直接改 renderer 字段 | Adapter 内 `gl.createTexture(...)` 后写 `r.wallpaperTexture = tex; r.wallpaperSize=...` | 0 行改动 vendor | 依赖 Adapter 复述 10 项状态 | 字段改名即断，且破坏封装 | 不推荐 |

**推荐 M2**，理由：

1. **正确性**：上传与状态更新只有一份实现，`loadWallpaper` 与 `loadWallpaperFromSource` 共用；不存在"两处逻辑漂移"。
2. **可审查**：patch 集中在一个文件、约 35 行，可在 `VENDOR.md` 里完整记录 `git diff`，升级上游时按 patch 重放。
3. **可回退**：若某次上游大改，可丢弃 patch 退回 M3 应急，但 M3 必须先补齐 §3.1 的 10 项状态（本方案已把清单写成验收项）。
4. **类型自然**：`TexImageSource` 是 `lib.dom` 标准类型，`loadWallpaper(string)` 的语义保持不变。

**M2 的签名与语义（设计，不实现）**

```
loadWallpaper(src: string): Promise<void>              // 原样保留（内部改为 load→uploadWallpaper）
loadWallpaperFromSource(source: TexImageSource, w?, h?): void   // 新增；同步上传，不返回 Promise
```

- 尺寸：优先用显式 `w/h`，否则 `source.width/height`，再否则 `naturalWidth/Height`
- **入参校验**：上传之前必须校验有效宽高，`width > 0 && height > 0` 才继续；否则抛 `Error`（不触碰任何现有状态，避免把旧纹理删掉后留下空窗）
- 返回 `void`（无异步加载）
- **调用职责（第三轮 S0 明确）**：`loadWallpaperFromSource()` 内部完整负责以下全部动作——上传纹理、释放旧纹理、更新 `wallpaperTexture`/`wallpaperSize`/`wallpaperReady`、`clearBackdropBlurCache()`、`wallpaperVersion++`、`markAllDirty()`、`requestRender()`。**调用方只调用它一次，不得再重复调用 `requestRender()`**。
- 不放宽 `wallpaperReady`/`wallpaperSize`/`wallpaperVersion` 的任何一步

### 3.4 动画背景的更新策略

P0 要验证"背景变化 → 玻璃内容随之变化"，因此需要重复上传。三种粒度：

| 策略 | 调用 | 成本 | 适用 |
|---|---|---|---|
| **全量刷新**（P0 采用） | 每次调用 `loadWallpaperFromSource(canvas)`（内部已 requestRender，调用方**不再**补调） | 1 次 texImage2D + 清空模糊缓存 + `markAllDirty` + 1 次 requestRender | 2–5 Hz 更新足够观察；512² 上传约 1–3 ms（待实测） |
| 仅像素刷新 | 新增 `updateWallpaperPixels(source)`：只做 texImage2D + `requestRender` | 更低 | 需同时把 `useBlurCache=false`，否则模糊缓存返回旧内容；且独立元素 PEF 缓存需要 `wallpaperVersion++` 才失效 |
| 持续 60 Hz | 同全量 | 每帧清空 64 项缓存 + 全元素重光栅 | 不建议，P0 无此需求 |

**P0 采用"全量刷新 + 2 Hz"**：逻辑最简、正确性最强；把性能优化留到 P1 之后再评估。

### 3.5 新增纹理注入后，FBO 与缓存如何失效（清单）

| 对象 | 是否需要手动处理 | 依据 |
|---|---|---|
| `fboA/fboB/tabsBackdrop/...` | **不需要重建** | 尺寸只与 canvas 相关；`resizeFBOs` 与纹理无关（`methods-fbo.ts:96-247`） |
| `wallpaperBlurFbo` | **不需要**，每帧 `renderBackground` 都会重画 | `methods-render-background.ts:58-73` |
| `backdropBlurCache`（模糊缓存） | **必须清空** | key 只含半径（`methods-render-glass-backdrop.ts:194-200` 一带），不含纹理版本 |
| `elFboCache`（独立元素玻璃体） | 通过 `wallpaperVersion++` + `markAllDirty()` 失效 | `methods-render-glass-pef-cache-resolve.ts:81` |
| `continuousSdfPool` | 不需要 | 与纹理无关 |
| `fgTextures`（文字纹理） | 不需要 | 只与 label/字体有关 |

---

## 4. 最小可用 `GlassElementConfig`

### 4.1 类型定义位置

`renderer/types.ts:39`（`GlassButtonConfig`）+ `:159`（`GlassElementConfig extends GlassButtonConfig`）。**没有"部分字段可选"的运行时校验**，缺字段会直接进入 `gl.uniform1f(undefined)`（NaN）。

### 4.2 P0 最小配置（逐字段，含源码依据）

| 字段 | 值（P0） | 必填 | 缺失后果 | 依据 |
|---|---|---|---|---|
| `id` | `'p0-glass'` | **是** | 状态/缓存全部错位 | `methods-elements.ts:170-215` |
| `kind` | `'button'` | **是** | `'glass-shape'` 不响应按压 | 按压缩放 `transform:91`；光晕 `post-passes-glow.ts:78-82` |
| `rect` | `{x:80,y:120,w:200,h:120}` | **是** | 几何为 NaN | — |
| `cornerRadius` | `28` | **是** | SDF 半径 undefined | `backdrop:130` |
| `refractionHeight` | `12` | **是** | `uniform1f(NaN)` → 折射区全黑 | `element-pass:200` |
| `refractionAmount` | `-24` | **是** | 同上 | `element-pass:201` |
| `depthEffect` | `false` | **是** | `el.depthEffect ? 1 : 0` 安全，但建议显式 | `element-pass:202` |
| `chromaticAberration` | `true`（P0 建议开，色散最直观） | **是** | `&&` 短路后为 0，安全 | `element-pass:206-209` |
| `blurRadius` | `8` | **是** | `uBlurRadius=NaN` | `element-pass:231`；`shouldUseSeparableBlur` 要求 `>=0.5`（`backdrop:50`） |
| `saturation` / `brightness` / `contrast` | `1.5` / `0` / `1` | **是** | 三个 `uniform1f` 直接读取 | `element-pass:232-234` |
| `tintColor` | `[0,0,0,0]` | **是** | **无保护直接索引 `[0..3]`** → 抛 TypeError | `element-pass:237-244` |
| `surfaceColor` | `[0,0,0,0]` | **是** | **无保护直接索引** | `element-pass:244-250` |
| `highlight` | `{mode:0,color:[1,1,1],angle:0.7853981633974483,falloff:1,alpha:0.5,widthDp:0.5}` | 否（`null` 安全） | 无边缘高光 | `element-pass:253` 有 `if (el.highlight)` |
| `outerShadow` | `null` | 否 | 无投影 | `shadow:20` 有 guard |
| `innerShadow` | `null` | 否 | 无内阴影 | `post-passes-inner-shadow.ts:33` 有 guard |
| `label` | `'Liquid Glass'` | 否 | 用 `''` 则前景 pass 跳过 | `post-passes.ts:42` `el.label \|\| el.icon` |
| `labelColor` | `[0,0,0,1]` | 否 | 无 label 时不用；`setButtons` 比较安全 | `methods-elements.ts:132` |
| `showChevron` | `false` | 否 | `undefined` 与 `false` 等价分支 | `methods-elements.ts:131` |
| `isInteractive` | `true` | **按压必需** | 无缩放/无光晕 | `transform:91`、`glow:80` |
| `scroll` | `false` | 否 | 缺省视为不滚动 | `methods-render.ts:141` |
| `independentBackdrop` | `false`（P0-A 用 `true`） | 否 | 见 §4.3 | `transform:294` |
| `directBackdropSample` | 不设 | 否 | 元素级未设 → 不独立 | `transform:294` |
| `useSeparableBlur` | 不设 | 否 | 已退化，真正判据是 `shouldUseSeparableBlur()` | `backdrop:37-65` |

### 4.3 P0 必须测的两条采样路径

`transform:294-295`：

```ts
const eligibleForDirect = el.independentBackdrop || (el.directBackdropSample && this.directBackdropSample)
const independent = !!(eligibleForDirect && !this.backgroundColor && this.wallpaperTexture)
```

| 路径 | 配置 | shader 采样源 | 证明什么 |
|---|---|---|---|
| **A1 壁纸采样** | `independentBackdrop: true` | `uWallpaperSampler`（`element-utils.ts:184-207`，`coverUv`） | 注入的 Canvas 纹理**参与折射** |
| **A2 场景采样** | `independentBackdrop: false` + 前置 `plain-rect` 元素 | `uBackdrop = curTex`（`element-pass:65`，`sceneUv`） | renderer **自绘的场景**被玻璃采样 → **C 方向的直接证据** |

> P0 必须同时测 A1 与 A2。只测 A1 只能证明"折射了一张图"，无法区分"玻璃采样的是壁纸还是场景"，也就无法为 C 路线背书。

### 4.4 按压交互的真实条件（源码确认）

- 按压缩放：`if (isButton && el.isInteractive && st)`（`transform:91`），`scale = 1 + PRESS_SCALE_RATIO * p`，`PRESS_SCALE_RATIO = 4/48`（`transform:59`）
- 白色叠加 + 径向光晕：`isButton && el.isInteractive && st && p > 0.001`（`glow:78-82`）
- `p` 来自 `st.pressProgress`，由 `setPressed()` 设 `targetPress` 后经弹簧逼近（`methods-elements.ts:303-310`、`methods-animation.ts:47-77`）
- **`kind:'glass-shape'` 不产生任何按压效果**——这是 P0 选 `'button'` 的原因

---

## 5. Vue Adapter 的最小职责（P0 版）

只要 6 件事，约 180 行：

| # | 职责 | 实现要点 | 对应上游 |
|---|---|---|---|
| 1 | 创建 | `onMounted` 后 `new LiquidGlassRenderer(canvas)`；断言 `gl` 非空 | `context.tsx:98-101` |
| 2 | 尺寸与 DPR | 先写 `renderer.dpr`，再 `resize(cssW,cssH)`；`ResizeObserver` 监听容器 | `context.tsx:118-131`、`:216-221` |
| 3 | 背景注入 | 生成测试图案 → `loadWallpaperFromSource(canvas)`；定时更新 | 新增（§3） |
| 4 | 元素注册 | `renderer.setElements([...])`；id 稳定 | `context.tsx:262-264` |
| 5 | 指针 | `pointerdown/move/up/cancel/leave` → `setPressed` / `setDragPosition`；坐标 = `clientX - rect.left` | `pointer-handlers.ts:72-140`、`velocity.ts:17-24` |
| 6 | 销毁 | 停 rAF/定时器 → `dispose()` → 断开观察器 → 移除监听 | `context.tsx:196-199`、`methods-dispose.ts:16` |

**不做**：手势状态机（多指/滚动/transform）、prop 同步 11 项、调试覆盖层、catalog、toggle/tab。

---

## 6. P0 页面结构

### 6.1 路由

```js
{ path: '/liquid-glass-lab', name: 'glass-lab', component: () => import('../views/GlassLabView.vue'),
  meta: { title: 'Liquid Glass Lab', hideTab: true } }
```

- hash 模式实际地址：`http://127.0.0.1:5173/#/liquid-glass-lab`
- `hideTab: true` 复用现有机制（`App.vue:12`、`router/index.js:24`），避免底栏干扰
- 不加入 TabBar 的 `tabs` 数组，不影响业务导航

### 6.2 DOM 结构

```
GlassLabView.vue
├ header.lab-head            标题 + 返回（router.back）
├ section.lab-stage          固定高度 420px；position:relative；touch-action:none
│   └ canvas.lab-canvas      100% × 100%，DPR 由 adapter 处理
├ section.lab-toolbar        3 个按钮：
│     ① 切换采样路径（A1 壁纸 / A2 场景）
│     ② 暂停/恢复图案动画
│     ③ 重建渲染器（重复 dispose/构造，测泄漏）
└ section.lab-readout        只读指标：
      dpr / drawCalls / needsRedraw / pressProgress / gl.RENDERER / 纹理尺寸
```

### 6.3 测试图案（关键）

`test-pattern.js` 生成一张离屏 Canvas，内容必须同时满足"能看出折射"和"能看出采样源"：

| 元素 | 规格 | 验收用途 |
|---|---|---|
| 不透明底色 | 深色 `#0b1f1a` 整幅填充 | 2D canvas 默认透明；透明会让纹理 alpha=0 → 玻璃发黑 |
| 彩色方块阵列 | 8 色高饱和，40×40，间距 8 | 折射位移最直观（方块边缘弯折） |
| 1px 网格 | 每 16px 一条 `rgba(255,255,255,.25)` | 量化折射位移（网格在玻璃内平移像素数） |
| 4 个角标 | 左上红/右上绿/左下蓝/右下黄 | **验证纹理方向**：若上下/左右颠倒，角标顺序会错 |
| 中英文字 | `LIQUID 玻璃 0123` | 验证文字边缘的色散 |
| 尺寸 | `512 × round(512 / stageAspect)`（POT 高，宽可能 NPOT） | 既走 POT 分支也走 NPOT 分支（`LINEAR` 无 mipmap） |
| 动画 | 每 500 ms 平移方块 16px + 色相旋转 1 步 | 证明"画面变化 → 玻璃变化" |

### 6.4 元素清单（顺序即 z 序）

| 顺序 | id | kind | 作用 |
|---|---|---|---|
| 1 | `p0-bar-top` | `plain-rect` | 场景内容：横向色条（横穿玻璃下方，用于观察弯折） |
| 2 | `p0-text-scene` | `text` | 场景内容：`玻璃后面的文字`（验证文字被折射时是否可读/弯曲） |
| 3 | `p0-grid` | `text`（竖条字符阵列；`plain-rect` 只能画单个纯色圆角矩形，故用 renderer 自己的文字光栅器绘制，仍是自绘场景内容） | 场景内容：细长竖条阵列（量化位移） |
| 4 | **`p0-glass`** | **`button`** | **被测玻璃**：200×120，r=28，折射 12/-24，blur 8，色散开 |

> 前 3 个元素必须是"非玻璃"，否则它们会被画进 ping-pong 的另一侧缓冲，导致玻璃采不到。依据：`renderNonGlassElement` 返回 true 时直接画到当前 FBO（`methods-render.ts:184-205`）。

### 6.5 指针映射

```
pointerdown  → const {x,y} = localPos(e, canvas)     // clientX - rect.left
               renderer.setPressed('p0-glass', true, {x,y})
pointermove  → if (pressed) renderer.setDragPosition('p0-glass', {x,y})
pointerup / cancel / leave → renderer.setPressed('p0-glass', false)
```

- `touch-action: none` 必须写在 canvas/stage 上（上游用内联样式，`context.tsx:341`）
- 不要 `preventDefault` 阻断页面的其它交互；lab 页本身不滚动
- 坐标系是 **canvas CSS 像素、左上原点**，不乘 dpr（`velocity.ts:17-24`、`methods-elements.ts:295-300`）

---

## 7. 需要新增的文件清单（P0）

| # | 路径 | 类型 | 预估行数 | 说明 |
|---|---|---|---|---|
| 1 | `src/liquid-glass/vendor/LICENSE` | 新增 | 661 | AGPL-3.0 原文（必须随源码） |
| 2 | `src/liquid-glass/vendor/VENDOR.md` | 新增 | ~60 | 来源仓库/commit、patch 清单、同步方法 |
| 3 | `src/liquid-glass/vendor/renderer/**` | 复制 | ~11 600 | 44 个文件，**含 1 处 patch**（`methods-wallpaper.ts`） |
| 4 | `src/liquid-glass/vendor/shaders/**` | 复制 | ~3 250 | 12 个文件，逐字节 |
| 5 | `src/liquid-glass/adapter/renderer-host.js` | 新增 | ~90 | 构造/dpr/resize/dispose + 断言 |
| 6 | `src/liquid-glass/adapter/test-pattern.js` | 新增 | ~110 | 离屏 Canvas 图案 + 动画 tick |
| 7 | `src/liquid-glass/adapter/p0-elements.js` | 新增 | ~70 | 4 个元素的配置工厂 |
| 8 | `src/liquid-glass/components/GlassLabCanvas.vue` | 新增 | ~120 | canvas + ResizeObserver + 事件绑定 |
| 9 | `src/views/GlassLabView.vue` | 新增 | ~160 | 页面骨架 + 工具栏 + 读数面板 |
| 10 | `src/router/index.js` | **修改（+3 行）** | — | 唯一触碰的现有文件 |

**不新增依赖**；若开发期想用 `vite` 的 TS 转译（默认支持），无需改 `vite.config.js`。

---

## 8. P0 开发顺序（每步都可独立验证）

| 步 | 内容 | 完成标志 | 状态（提交） |
|---|---|---|---|
| S1 | 复制 `vendor/`（renderer + shaders + LICENSE）+ 写 `VENDOR.md` | `npm run dev` 无报错；`import` 不报解析错误 | ✅ 完成 `7ba11ac` |
| S2 | patch `methods-wallpaper.ts`（抽出 `uploadWallpaper` + 新增 `loadWallpaperFromSource`） | `git diff` 只有该文件；`loadWallpaper('...')` 行为不变（可用 data-URL 图片手测） | ✅ 完成 `cba3ea5` |
| S3 | `renderer-host.js`：构造 + dpr + resize + dispose | 控制台打印 19 个 program、`gl.RENDERER`、`fboW/H`；dispose 后无 rAF | ✅ 完成 `23c5d23` |
| S4 | `test-pattern.js` + 注入静态图案 | 画面出现图案（无玻璃）；4 个角标颜色位置正确 | ✅ 完成 `52810d9` |
| S5 | `p0-elements.js` + 单个玻璃（A1 壁纸采样） | 玻璃内部出现图案的弯折/放大 | ✅ 完成 `3537e43` |
| S6 | 加 3 个非玻璃元素 + 切到 A2 场景采样 | 玻璃内能看到`p0-bar-top` 的弯折 | ✅ 完成 `70cdb8a` |
| S7 | 指针按压 | `pressProgress` 0→1，玻璃轻微放大 + 白色光晕 | ✅ 完成 `6d7eccf` |
| S8 | 泄漏检测 + 验收记录 | 见 §9 的 8 条全过 | ✅ 完成 `7e90bb4`（另修复上游 `dummyTex` 未释放） |

> 执行结果与证据：`07-p0-acceptance-record.md`。S8 期间发现并修补了上游 `dispose()` 漏删 `dummyTex`（`vendor/VENDOR.md` §3.2）。

---

## 9. 验收标准与测试方法

### 9.1 八条验收标准（逐条给可观测证据）

| # | 标准 | 测试方法（源码层 / DevTools / 画面） | 通过阈值 |
|---|---|---|---|
| **1** | 不是 CSS `backdrop-filter` | ① 页面里除 `vendor` 与 lab 组件外**没有新增任何 CSS 模糊**；② DevTools → Elements 选中 canvas → Computed 里 `backdrop-filter: none`；③ 关掉所有页面 CSS（`document.styleSheets` 全 disable）后玻璃仍在 | 三条同时成立 |
| **2** | 不是普通半透明矩形 | ① 网格背景在玻璃边缘出现**弯折**（非直线通过）；② 截图放大 4× 后，玻璃内侧的网格线与外侧连线错位 ≥ 2px | 位移可测且随 `refractionAmount` 变化 |
| **3** | 不是自制简化 shader | ① Sources 断点在 `vendor/renderer/methods-render.ts` 的 `render()`，操作 lab 页触发渲染，暂停时调用栈出现 `LiquidGlassRenderer.render` → `renderGlassElement` → `renderGlassElementPass`；② 在 `vendor/renderer/methods-render-glass-element-pass.ts` 中给 `uRefractionAmount` 的赋值行下断点，命中；③ 原版 19 个 `WebGLProgram` 创建且链接成功（`renderer.elementProgram` 等为 `WebGLProgram`，`gl.getProgramParameter(p, gl.LINK_STATUS) === true`） | ① ② ③ 同时成立，且画面有折射 |
| **4** | 确实调用原版 Renderer | ① `renderer instanceof LiquidGlassRenderer`（与页面 import 的是同一模块实例）；② 关键方法存在且 `typeof === 'function'`：`render`、`renderGlassElement`、`renderGlassElementPass`、`renderGlassElementPerFbo`、`setElements`、`setPressed`、`resize`、`dispose`、`loadWallpaperFromSource`；③ `renderer.gl instanceof WebGLRenderingContext` 且 `gl.getParameter(gl.VERSION)` 以 `WebGL 1.0` 开头；④ DevTools 断点调用栈进入 `vendor/renderer/*.ts` | 四项全真 |
| **5** | 背景纹理参与折射采样 | ① **画面**：把图案中的红色方块移到玻璃正下方，玻璃内出现红色（移开后消失）；② **画面**：改 `refractionAmount`（如 -24 → -12），玻璃内网格线的位移量明显变化；③ （可选、非必须）`readPixels` 数值比对——只有在满足 §9.2 全部前提时才有意义，读不到不算失败 | ① ② 成立（主证据） |
| **6** | 背景图案变化时玻璃对应变化 | 图案动画开启（2 Hz），录屏 5 s；暂停动画后画面静止（`needsRedraw=false`） | 变化同步、无延迟 |
| **7** | 鼠标和触摸按压有交互 | ① 鼠标按下：`renderer.buttonStates.get('p0-glass').pressProgress` 从 0 升至 >0.9；② 触摸（DevTools 设备模式或真机）同样；③ 松手后回落至 0 | 两种输入均触发 |
| **8** | 销毁后无动画循环 / 资源泄漏 | ① `renderer.rafId === null && renderer.animRafId === null`；② 在 `new` 之前给 `WebGLRenderingContext.prototype` 的 `createTexture/deleteTexture/createFramebuffer/deleteFramebuffer/createProgram/deleteProgram/createBuffer/deleteBuffer` 打计数钩子，`dispose()` 后 `create - delete == 0`（texture/framebuffer/program）且 `buffer` 也归零；③ Performance 面板空闲 5 s 无脚本活动；④ 路由来回 10 次，`document.querySelectorAll('canvas').length` 回到基线 | 四项同时成立 |

### 9.2 可选的数值化辅助证据（readPixels，仅作辅助）

**前提修正（S0）**：`readPixels` 读取的是**当前绑定的 framebuffer** 的像素，**不等于**最终屏幕画面；默认帧缓冲在 `preserveDrawingBuffer:false` 下会在 rAF 回调返回后被清空（`renderer/index.ts` 创建上下文时即 `preserveDrawingBuffer:false`）。因此不能假定"调一下 readPixels 就能拿到屏幕颜色"。若要做数值读取，必须同时满足以下条件：

| 条件 | 说明 |
|---|---|
| **绑定** | `render()` 结束时会执行 `bindFBO(null)` + `drawCopy(curTex)`（`methods-render.ts` 尾部），所以调用方默认拿到的是默认帧缓冲；要读场景像素必须显式 `gl.bindFramebuffer(gl.FRAMEBUFFER, fb)` 指定 FBO，读完再 `bindFramebuffer(gl.FRAMEBUFFER, null)` |
| **读哪个 FBO** | 有玻璃元素时 `curFbo` 会在 `fboA`/`fboB` 之间 ping-pong 交换（`methods-render-glass-pingpong.ts:126-137`），最终场景落在哪一个取决于玻璃元素个数；不能在外部静态假设"就是 fboA" |
| **时机** | 只能在 `render()` 完成之后、同一帧 rAF 回调返回前读取；`requestRender()` 的 rAF 回调（`methods-animation.ts:365-372`）只调用 `render()`，没有对外暴露"渲染后钩子"，因此要么在 `render()` 内部临时插桩，要么直接读 FBO 纹理（读 FBO 不受 `preserveDrawingBuffer` 影响） |
| **分辨率换算** | 元素 `rect` 是 CSS px，FBO 尺寸是设备 px（`canvas.width = round(cssW*dpr)`）；`cx = round((rect.x + rect.w/2) * dpr)`，`cy = round((rect.y + rect.h/2) * dpr)` |
| **Y 轴** | framebuffer 原点在**左下**，元素 rect 原点在**左上**；全屏 FBO 高度为 `renderer.fboH`（= `canvas.height`，未 resize 前为 0）。设备坐标 y 应为 `renderer.fboH - 1 - cy`，不是 `fboH - cy` |
| **通道** | 场景 FBO 的玻璃输出是**预乘 alpha**（`element.ts:577-585`），非玻璃元素是普通 SrcOver 混合；读出的 RGB 只适合做定性比较 |

示意（仅供辅助，不是验收必须）：

```js
const gl = renderer.gl
const dpr = renderer.dpr
const el = renderer.buttonConfigs.find(e => e.id === 'p0-glass')
const cx = Math.round((el.rect.x + el.rect.w / 2) * dpr)
const cy = Math.round((el.rect.y + el.rect.h / 2) * dpr)

// 注意：需先确认最终场景在哪一个 FBO（fboA 或 fboB）——外部无法静态假定
const fb = renderer.fboA
const fbH = renderer.fboH
gl.bindFramebuffer(gl.FRAMEBUFFER, fb)
const px = new Uint8Array(4)
gl.readPixels(cx, fbH - 1 - cy, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px)
gl.bindFramebuffer(gl.FRAMEBUFFER, null)
```

**结论**：数值读取只作为辅助证据，**主要验收一律采用实际画面、截图与 DevTools 调用栈**；不读像素不影响验收通过。

### 9.3 必须留下的验收产物

- 4 张截图：无玻璃 / A1 壁纸采样 / A2 场景采样 / 按压中（已落盘 `migration-docs/qa/01–04`）
- 1 段 5 s 录屏（图案动画 + 玻璃同步变化）
  - **实际状态：未完成。** 当前浏览器自动化工具链无法产出视频文件；已用"5 秒 × 逐秒的玻璃像素/相位/版本采样 + 多相位截图"替代（`07` §8.4）。若必须视频，需人工在桌面录制。
- 1 份控制台日志：`gl.RENDERER`、`MAX_TEXTURE_IMAGE_UNITS`、`MAX_TEXTURE_SIZE`、19 program 编译结果、`frameMs` 分布（关键行已摘录进 `07` §2）
- 1 份泄漏检测输出：create/delete 计数表（`07` §8）

---

## 10. P0 仍存在的技术风险

| 编号 | 风险 | 对 P0 的影响 | 缓解 |
|---|---|---|---|
| P0-R1 | **sampler 数量不足**（element 程序约 15 个 sampler，WebGL1 只保证 8） | program 链接失败 → 玻璃不出现 | S3 立刻打印 `MAX_TEXTURE_IMAGE_UNITS`；<16 时裁剪 `uTabContentTex*` 分支 |
| P0-R2 | **Vite 无法转译 vendor `.ts`**（`declare module` / `export type`） | S1 阻塞 | esbuild 预编译为 `.js` 兜底 |
| P0-R3 | **预乘 alpha 契约**（`premultipliedAlpha:false` + shader 输出预乘） | 玻璃边缘发黑/发白 | 不改 blendFunc；对照 `methods-render-glass-pingpong.ts:81-82` |
| P0-R4 | **纹理方向/裁剪**（`coverUv` 居中裁切） | 图案被裁、角标不完整 | 图案 aspect 匹配 stage；用 4 角标验证方向 |
| P0-R5 | **2D canvas 透明背景** | 纹理 alpha=0 → 玻璃发黑 | 整幅填不透明底色 |
| P0-R6 | **NPOT 纹理无 mipmap** | 缩略时有锯齿（P0 可接受） | 保持 `LINEAR`；不改 mipmap |
| P0-R7 | **动画背景的缓存抖动** | 2 Hz 更新 + `markAllDirty` → 每次全量重光栅 | P0 只有 4 个元素，可接受；后续用 `useBlurCache=false` + 像素级更新 |
| P0-R8 | **DPR 与 CSS 尺寸** | 画面糊 / FBO 过大 | 显式 `renderer.dpr = min(devicePixelRatio,2)` 后再 resize |
| P0-R9 | **AGPL 未决** | 不阻塞 P0（实验代码），阻塞 P2 之后 | 见 `05` R-01，需法务评估 |

---

## 11. 尚未确认的问题（第四轮清理后）

仅保留 P0 结束时**确实未验证**的项；已解决的项移至下方 §11.1 归档，不删除历史记录。

| 编号 | 问题 | 影响 | 何时确认 |
|---|---|---|---|
| U-6 | iOS Safari 上 `highp` + 15 sampler 的实际链接结果；`backdrop-filter` 与 WebGL 同层混排表现 | P0 仅在 Chromium/Windows 验证，iOS 全链路未测 | P1 真机阶段 |
| U-9 | 真机触摸（非合成 `PointerEvent`） | P0 用 `pointerType:'touch'` 的合成事件验证；真实触摸屏/滚动竞争未测 | P1 真机阶段 |

### 11.1 已解决 / 已归档（勿再当作待确认项）

| 编号 | 原问题 | 结论 | 证据 |
|---|---|---|---|
| U-1 | `MAX_TEXTURE_IMAGE_UNITS` | 实测 **16**，无需裁剪 sampler | `07` §2 |
| U-2 | Vite 7 对 vendor `.ts` 的转译 | 正常；`npm run build` 成功，仅 `'use client'` 指令被忽略的提示 | `07` §2、本文件 §12 |
| U-3 | 512² Canvas `texImage2D` 耗时 | 2 Hz 更新下无卡顿；未单独计时（暂按可接受处理） | `07` §4 |
| U-4 | `coverUv` 裁切/方向 | 按 stage 宽高比生成图案后近似 1:1，四角标方向正确 | `07` §4 |
| U-5 | `readPixels` 时机/FBO/坐标 | 已降级为辅助证据；`readPixels` 需显式绑 FBO、`fboH-1-cy`、且带同步开销，不纳入验收 | 本文件 §9.2 |
| U-7 | `loadWallpaperFromSource` patch 的 diff | 已定稿，`VENDOR-PATCH-S2.diff`（138 行），vendor 与上游仅 2 文件差异 | `vendor/VENDOR.md` §3.1 |
| U-8 | 上游 `worklog.md` 已知问题 | 已通读；记录 blur 缓存上限 64/LRU 池、每帧 1 次 miss 限流、`useBlurCache`、`readPixels` 慢等 | `vendor/VENDOR.md` §4 |

---

## 12. P0 实际验收结论（原「是否具备开始 P0 的条件」）

**P0 已通过。** 结论与依据（详细证据见 `07-p0-acceptance-record.md`）：

1. **原版 Renderer 已脱离 React 独立运行**：`new LiquidGlassRenderer` 直接可用，19/19 Program 链接成功，WebGL 1.0、`MAX_TEXTURE_IMAGE_UNITS=16`。
2. **A1 通过**：注入离屏 Canvas 纹理后玻璃产生折射；`refractionAmount` 改变时边带像素随之变化。
3. **A2 通过**：玻璃采样 renderer 自绘的 plain-rect/text 场景 FBO；场景条改色后玻璃像素同步变化（amber → magenta → amber）。
4. **交互通过**：鼠标与合成 touch 的 `pressProgress` 均达 ~1 并回落；拖拽坐标正确；无重复监听。
5. **销毁通过**：单次生命周期 texture 49/49、FBO 39/39、Program 20/20、Buffer 1/1；5 轮路由往返累计 152/152 等；空闲 `requestAnimationFrame` 0 次。
6. **已知限制**：5 秒"录屏"未能产出视频文件，以 5 秒逐秒像素/相位/版本采样 + 4 张截图替代（见 `07` §8.4 与 `qa/`）。
7. **遗留未解**：iOS Safari 与真机触摸未验证；AGPL 评估未决；上游 `backdropBlurCache` 不随场景变化自动失效（需 adapter 显式清理）。

> 原「启动条件」的 6 条门槛（调用链闭合 / 宿主依赖收敛 / 纹理注入方案 / 最小配置 / 验收可量化 / 无业务耦合）在 S0 时用于评审，现已被上述实测结果替代，原始方案正文（§1–§10）保持不动作为历史依据。
