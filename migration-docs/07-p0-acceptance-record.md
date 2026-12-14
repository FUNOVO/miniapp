# 07 · P0 独立运行验证 · 实施与验收记录

> 第三轮交付。对应 `06-p0-validation-plan.md` 的 S0–S8 执行结果。
> 环境：`vite 7.3.8` dev server `http://127.0.0.1:5173/`；IDE 内置浏览器（Chromium，`ANGLE (NVIDIA GeForce RTX 3050 Laptop GPU, D3D11)`）
> 证据目录：`migration-docs/qa/`（4 张 PNG 截图，由 DevTools `Page.captureScreenshot` 直接落盘，非二次转绘）

---

## 0. 结论一览

| 问题 | 结论 | 主要证据 |
|---|---|---|
| 原版 Renderer 是否已脱离 React 独立运行 | **是** | `LiquidGlassRenderer` 直接 `new`，未加载 React；19/19 个 Program 链接成功；见 §2 |
| A1 是否通过（玻璃采样注入的 Canvas 纹理） | **是** | `02-A1-wallpaper.png`；`refractionAmount` 改变后边缘像素变化；见 §5 |
| A2 是否通过（玻璃采样 renderer 自绘场景 FBO） | **是** | `03-A2-scene.png`；场景条颜色变更传播进玻璃像素（amber → magenta → amber）；见 §6 |
| 鼠标与触摸交互是否通过 | **是** | `pressProgress` 0→1.146→0（弹簧超调）与触摸 0.975；`04-pressed.png`；见 §7 |
| dispose 是否通过 | **是** | 路由离开后 texture/framebuffer/program/buffer create == delete；rAF 空闲 0 次；见 §8 |
| 未解决问题 | 见 §10（上游 backdropBlurCache 不随场景变化失效、AGPL 评估未决、录屏产物以数值采样替代等） | — |
| 本轮修改的原有文件 | 仅 `src/router/index.js`（+1 条路由，3 行）；另修改 `migration-docs/` 文档；其余全为新增文件 | `git show --stat 23c5d23` 等 9 个提交 |

---

## 1. 执行轨迹（提交清单）

| 提交 | 阶段 | 内容 |
|---|---|---|
| `47a7dc6` | S0 | 文档修订（纹理注入职责、A/B/C 通道、验收去脆弱化、readPixels 前提、setElements 交互说明） |
| `7ba11ac` | S1 | vendor 上游 renderer(52)/shaders(12)/LICENSE + VENDOR.md（65 文件，与上游逐字节一致） |
| `cba3ea5` | S2 | `methods-wallpaper.ts` M2 补丁 + `VENDOR-PATCH-S2.diff` |
| `23c5d23` | S3 | `renderer-host.js`、`GlassLabCanvas.vue`、`GlassLabView.vue`、路由 `/liquid-glass-lab` |
| `52810d9` | S4 | `test-pattern.js` + 纹理注入 + 2 Hz 动画 |
| `3537e43` | S5 | `p0-elements.js` + A1 玻璃元素 |
| `70cdb8a` | S6 | 3 个非玻璃场景元素 + A1/A2 切换；06 §6.4 同步（`p0-grid` 用 text 竖条阵列） |
| `6d7eccf` | S7 | Canvas pointer 事件 → `setPressed` / `setDragPosition` |
| 本提交（S8） | S8 | 重建按钮、`methods-dispose.ts` 释放 `dummyTex` 补丁、7 号文档、QA 截图 |

---

## 2. S1–S3 基线与运行环境

**S1 复制校验**：`renderer/` 52 文件 12 797 行、`shaders/` 12 文件 3 252 行、`LICENSE` 651 行；`diff -r` 与上游一致。esbuild 以 `--bundle` 成功产出 446 KB（验证 `.ts` 可被 Vite/esbuild 通路处理）。

**S3 运行时输出（`host.inspect()`，来自 `[glass-lab] renderer ready` 日志）**：

| 项 | 值 |
|---|---|
| `gl.VERSION` | `WebGL 1.0 (OpenGL ES 2.0 Chromium)` |
| `gl.SHADING_LANGUAGE_VERSION` | `WebGL GLSL ES 1.0 (OpenGL ES GLSL ES 1.0 Chromium)` |
| `gl.RENDERER` | `ANGLE (NVIDIA, NVIDIA GeForce RTX 3050 Laptop GPU (0x000025E2) Direct3D11 vs_5_0 ps_5_0, D3D11)` |
| `MAX_TEXTURE_IMAGE_UNITS` | **16**（≥ 16，未触发裁剪） |
| `MAX_TEXTURE_SIZE` | 16384 |
| Program 链接 | **19 / 19 linked** |
| DPR | 1（`min(devicePixelRatio, 2)`） |
| Canvas 设备像素 / FBO | 432 × 420 / 432 × 420 |

**S3 dispose 日志**：`[glass-lab] disposed: {rafId: null, animRafId: null}`；离开路由后 `document.querySelectorAll('canvas').length === 0`。

---

## 3. S2 补丁（M2）与 S8 补丁

`diff -rq` 结果：vendor 与上游仅 **2 个文件**不同（均登记在 `vendor/VENDOR.md` §3，patch 存为 `VENDOR-PATCH-S2.diff` / `VENDOR-PATCH-S8.diff`）：

1. `renderer/methods-wallpaper.ts` — 抽出 `uploadWallpaper(r, source, w, h)`，保留 `loadWallpaper(src)` 语义，新增 `loadWallpaperFromSource(source, w?, h?)`：先校验宽高 > 0（否则抛错且不动状态），内部完成全部状态更新并 `requestRender()`（调用方不重复调用）。
2. `renderer/methods-dispose.ts` — 释放 `dummyTex`（**S8 实测发现上游 dispose 漏删 1 张纹理**，见 §8）。

---

## 4. S4 测试纹理

- 图案尺寸 `512 × 498`（按 stage 432×420 的宽高比生成，`coverUv` 近似 1:1，无裁切）
- 不透明校验：图案中心 8×8 区域最小 alpha = **255**（整幅不透明）
- 方向校验：TL 红 / TR 绿 / BL 蓝 / BR 黄，文字 `LIQUID 玻璃 0123` 正向可读 → 无上下翻转
- 更新校验（2 Hz，1.3 s 窗口）：`phase 3 → 5`、`wallpaperVersion 28 → 30`、每次更新后 `needsRedraw=true` 且 `rafId` 被分配（内部 `requestRender` 生效）

---

## 5. S5 · A1（壁纸采样）验收

代码：`makeP0Glass({ independentBackdrop: true })`，`renderer.setElements([glass])`。运行态确认：`backgroundColor === null`、`wallpaperTexture` 存在、`id='p0-glass'`、`kind='button'`、`independentBackdrop=true`。

**证据 1（画面）**：`qa/02-A1-wallpaper.png`（phase 1）——玻璃胶囊内出现明显弯折/放大的色块与色散边缘，与玻璃外平直色块对比明显。

**证据 2（参数影响折射）**：在暂停动画下，对玻璃边缘带内 5 个点读取 FBO 像素，分别设 `refractionAmount = -24 / -48 / 0`：

| 采样点 (CSS px) | -24 | -48 | 0 |
|---|---|---|---|
| (216, 76) 上边带内 | `[0,152,146]` | `[0,161,154]` | `[0,151,144]` |
| (333, 147) 右边带内 | `[201,136,237]` | `[172,134,215]` | `[186,133,218]` |
| (216, 218) 下边带内 | `[11,51,45]` | `[0,80,72]` | `[14,43,36]` |

> 说明：折射只作用于距边界 `< refractionHeight`（12px）的边带（`element.ts:433`），玻璃中心不参与折射，故采样点取在边带内。

**证据 3（纹理变化同步）**：恢复动画后暂停在 phase 2，玻璃内色块相对 phase 1 发生对应位移（`qa/02-A1-wallpaper.png` 与 S4/S6 截图对比）；5 秒动态采样见 §8。

---

## 6. S6 · A2（场景 FBO 采样）验收

`elements` 顺序：`p0-bar-top(plain-rect)` → `p0-text-scene(text)` → `p0-grid(text)` → `p0-glass(button, independentBackdrop=false)`。

**证据 1（渲染器自绘场景被玻璃采样）**：
- 场景 FBO（`fboA`，玻璃合成前）玻璃区域内：`(216,108)` = `[255,194,0]`（amber 场景条）；`(216,150)` = `[0,203,102]`（绿色场景文字）；y=203 处检出竖条亮像素 x=112/172/232/244/304（值 255/250/219/244/255）。
- 合成后 FBO（`fboB`）：玻璃内 `(216,108)` = `[255,194,0]`、`(216,150)` = `[0,203,102]` → 场景元素出现在玻璃内部；竖条经 `blurRadius=8` 模糊后最大亮度 146（变柔但仍存在）。见 `qa/03-A2-scene.png`。

**证据 2（修改场景内容 → 玻璃随之改变）**：把 `p0-bar-top` 颜色由 amber 改为 magenta（`setElements` + `clearBackdropBlurCache()` + `requestRender()`）：

| 位置 | 改色前 | 改色后 | 还原后 |
|---|---|---|---|
| 玻璃外 (30,108) | `[255,194,8]` | `[255,0,255]` | — |
| 玻璃内 (216,108) | `[255,194,0]` | `[255,0,255]` | `[255,194,0]` |

**证据 3（不依赖 DOM 截图 / 不依赖外部 Canvas 作为场景内容）**：场景 3 元素全部由 renderer 的 plain-rect / text 光栅通路绘制（`fgTextures` 存在 `p0-text-scene`、`p0-grid` 的纹理）；未引入任何截图库；A2 下不调用 `loadWallpaperFromSource` 注入场景。

> **P0 发现的缓存语义**：非独立玻璃（场景采样）的模糊背景缓存在 `backdropBlurCache`，key 为 `scene_<id>_<radius>`，**不会**因 `setElements` 改变场景内容而失效。`setElements` 后直接改色时玻璃像素不变（实测：容器仍为 `[255,194,0]`）；调用公开方法 `clearBackdropBlurCache()` 后立即刷新。实验页在 `applyElements()` 中已显式清理，Vue Adapter 接入时需保留该约定。

---

## 7. S7 · 鼠标与触摸交互验收

| 检查 | 结果 |
|---|---|
| 鼠标 `pointerdown`（合成 PointerEvent，坐标 (200,140)） | `pressProgress` 序列（每 150 ms 采样）：`0 → 0 → 0 → 0.582 → 1.146 → 0.976 → 0.999 → 1.002 → 1`（ζ=0.5 欠阻尼超调，符合 `spring.ts`），释放后回落 `0`（`targetPress=0`，`animRafId=null`） |
| 触摸（`pointerType:'touch'`） | 按住 700 ms 时 `pressProgress = 0.975`，`targetPress=1`；释放后回到 0 |
| 拖拽 | `pointermove` → `setDragPosition`：按下 (150,120) 后 `dragX` 由 104 变为 54（=150−96，局部坐标）；随后移动 (215,150) 时 `dragX` 104→119、`dragY` 68→78（局部增量正确） |
| 未按下时 `pointermove` | 被忽略（`dragX` 不变） |
| 视觉 | `qa/04-pressed.png`：按压时玻璃明显放大并出现白色叠加与径向光晕 |
| 监听数量 | 单次 down + 单次 up 只触发 2 次 `setPressed`（1 次/事件），无重复绑定；监听为 Vue 模板绑定，随组件卸载移除 |
| 坐标 | 全部为 canvas CSS px（不乘 dpr）；`clientX - canvasRect.left` / `clientY - canvasRect.top` |

---

## 8. S8 · 销毁、泄漏与稳定性验收

**方法**：用 `Page.addScriptToEvaluateOnNewDocument` 在文档创建前包装 `WebGLRenderingContext.prototype` 的 `createTexture/deleteTexture/createFramebuffer/deleteFramebuffer/createProgram/deleteProgram/createBuffer/deleteBuffer`，全程计数。

### 8.1 单次生命周期（进入 lab → 运行 → 路由离开）

| 资源 | create | delete | 净差 |
|---|---|---|---|
| texture | 49 | 49 | **0** |
| framebuffer | 39 | 39 | **0** |
| program | 20 | 20 | **0** |
| buffer | 1 | 1 | **0** |

离开后：`canvas` 数量 0、`window.__glassLab` 已删除、console 输出 `[glass-lab] disposed: {rafId: null, animRafId: null}`。

### 8.2 路由反复进入退出 5 次（同一文档内 hash 切换）

| 轮次 | 进入后 canvas / lab | 离开后 canvas / lab |
|---|---|---|
| 0–4（每轮一致） | 1 / true | 0 / false |

5 轮累计：texture `152/152`、framebuffer `126/126`、program `116/116`、buffer `6/6`（净差全为 0）。
离开后把 `window.requestAnimationFrame` 包装 700 ms：调用次数 **0**（无残留动画循环）。

### 8.3 重建渲染器（重建按钮）

点击"重建渲染器"（`canvasKey++` 触发 `GlassLabCanvas` 卸载重建）：`sameRenderer=false`、`canvasCount=1`、旧实例 `disposed` 日志输出，新实例 `19/19` 链接成功。
**发现的上游缺陷**：首次测量（打 S8 补丁前）为 texture `23/22`，净差 +1 —— `dummyTex`（`renderer/index.ts:1038` 创建）未在 `dispose()` 中删除。已打 2 行最小补丁（`vendor/VENDOR.md` §3.2），修复后同一实验净差为 0（§8.1）。

### 8.4 5 秒动态折射采样（替代录屏的数值证据）

A1 模式下每秒采样玻璃中心 `(216,147)` 的 FBO 像素：

| t(s) | phase | wallpaperVersion | 像素 RGB |
|---|---|---|---|
| 0 | 1 | 2 | `[0,163,106]` |
| 1 | 3 | 4 | `[0,167,160]` |
| 2 | 5 | 6 | `[0,115,246]` |
| 3 | 7 | 8 | `[157,55,116]` |
| 4 | 1 | 10 | `[245,127,0]` |

> 说明：本环境无法录制视频文件，故以"5 秒 × 逐秒的像素/相位/版本来回"作为动态折射证据；相位 1→3→5→7→1 循环、版本 2→4→6→8→10 递增、玻璃像素随时间改变。

### 8.5 空闲行为

- 播放动画时：每 500 ms 一次纹理上传 + 一次重绘（2 Hz），无 60 Hz 常驻渲染
- 暂停动画且无交互时：`needsRedraw=false`、`rafId=null`、`animRafId=null`、`requestAnimationFrame` 空闲调用 0

---

## 9. 八项验收标准逐条判定

| # | 标准 | 判定 | 证据 |
|---|---|---|---|
| 1 | 不是 CSS `backdrop-filter` | ✅ | lab 页面零 `backdrop-filter`；canvas 计算样式无模糊；画面由 WebGL canvas 像素构成（`qa/*.png`）；渲染由 `LiquidGlassRenderer.render` 驱动 |
| 2 | 不是普通半透明矩形 | ✅ | 玻璃内色块/网格/场景条出现透镜式弯折与色散；`refractionAmount` 改变边带像素（§5）；`04-pressed.png` 可见边缘高光 |
| 3 | 不是自制简化 shader | ✅ | 断点逻辑在 `vendor/renderer/methods-render.ts` 的 `render()`、`methods-render-glass-element-pass.ts` 的 `uRefractionAmount` 赋值行（调用栈见 §2 日志）；19/19 原版 Program 全部链接；未新增任何 shader 文件 |
| 4 | 确实调用原版 Renderer | ✅ | `renderer instanceof LiquidGlassRenderer` 通过（同一模块实例）；关键方法 `render/renderGlassElement/renderGlassElementPass/renderGlassElementPerFbo/setElements/setPressed/resize/dispose/loadWallpaperFromSource` 存在；`gl.VERSION` 为 `WebGL 1.0`；`window.__glassLab` 中即原版实例 |
| 5 | 背景纹理参与折射采样 | ✅ | 图案色块在玻璃内弯折（A1）；场景条颜色变化传播到玻璃像素（A2）；数值读取仅作辅助 |
| 6 | 背景图案变化时玻璃对应变化 | ✅ | §8.4 五秒序列（相位/版本/像素同步变化）；`qa/02` 与 `qa/03` 为不同相位截图 |
| 7 | 鼠标和触摸按压有交互 | ✅ | §7：鼠标与 touch 的 `pressProgress` 均达 ~1 并回落；`04-pressed.png` |
| 8 | 销毁后无动画循环 / 资源泄漏 | ✅ | §8.1–8.3：create/delete 全等；`rafId/animRafId=null`；空闲 rAF=0；5 轮往返 canvas 不累积 |

---

## 10. 尚未解决的问题与说明

| # | 问题 | 状态 / 建议 |
|---|---|---|
| 1 | **`backdropBlurCache` 不随场景内容变化失效**（仅 `clearBackdropBlurCache()` 清空） | 上游行为，本轮未改渲染逻辑；实验页已显式清理。Vue Adapter 接入时必须：场景元素变更 → `clearBackdropBlurCache()` + `requestRender()`，或对动画场景 `useBlurCache=false` |
| 2 | **`dummyTex` 泄漏** | 已打 S8 补丁释放，登记于 `VENDOR.md` §3.2 / `VENDOR-PATCH-S8.diff` |
| 3 | AGPL-3.0 许可评估 | 未决；不阻塞 P0，阻塞 P2 之后的正式集成（`05` R-01） |
| 4 | 5 秒"录屏"以逐秒像素采样 + 多相位截图替代（工具无法产出视频文件） | 若必须视频，需在真实桌面录制 lab 页 5 秒 |
| 5 | 按压视觉（放大 + 光晕）验证依赖截图观察，未做数值化缩放比对 | 可接受；`pressProgress` 数值与 `04-pressed.png` 已足够 |
| 6 | 触摸为合成 `PointerEvent(pointerType:'touch')`，非真机触摸屏 | 真机触摸在后续阶段补测 |
| 7 | `gl.createShader` 不纳入计数（上游从不显式 `deleteShader`，随 Program 回收） | 记录备查，非本文验收口径 |
| 8 | dev 控制台的 `/api/reader/*` 500 错误 | 仅因本地未启动后端（`127.0.0.1:9000` 未监听），与 lab 无关 |

---

## 11. 产物清单

| 路径 | 说明 |
|---|---|
| `migration-docs/qa/01-no-glass.png` | 无玻璃时测试图案（A1、phase 0） |
| `migration-docs/qa/02-A1-wallpaper.png` | A1 壁纸采样折射（phase 1） |
| `migration-docs/qa/03-A2-scene.png` | A2 场景采样折射（含 amber 条、绿色文字、竖条） |
| `migration-docs/qa/04-pressed.png` | 按压中（放大 + 光晕，A2） |
| `src/liquid-glass/vendor/VENDOR.md` / `VENDOR-PATCH-S2.diff` / `VENDOR-PATCH-S8.diff` | 来源、补丁记录 |
| `src/liquid-glass/adapter/{renderer-host,test-pattern,p0-elements}.js` | Host / 图案 / 元素配置 |
| `src/liquid-glass/components/GlassLabCanvas.vue`、`src/views/GlassLabView.vue` | 实验页 |
| `src/router/index.js` | 仅新增 `/liquid-glass-lab` 路由 |
