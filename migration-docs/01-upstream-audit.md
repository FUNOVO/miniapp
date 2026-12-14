# 01 · 上游 liquid-glass-webgl 源码审计

> 审计对象：`liquid-glass-webgl-main.zip`（53.6 MB，1788 个条目，`D:/Users/14727/Downloads/`）
> 解压只读副本：`d:/TarimEDU/Developm/yuyue/.audit-upstream/liquid-glass-webgl-main/`（临时目录，审计完成可删）
> 上游地址：<https://github.com/martin65536/liquid-glass-webgl>
> 本文所有行号均相对 `liquid-glass-webgl-main/`，标注为 `文件:行号`。凡未读到实现的结论一律标注**待验证**。

---

## 0. 结论摘要

| 结论 | 依据 |
|---|---|
| 渲染器本身**不依赖 React**，只有文件首行 `'use client'` 指令字符串 | `src/components/liquid-glass/renderer/index.ts:1`；全目录 grep 无 `react` 运行时 import |
| 渲染器是**单 canvas 全自绘**模型：壁纸、玻璃、文字、图标、阴影全部由 WebGL/Canvas2D 画出，**不存在任何 DOM 采样/截图 API** | `renderer/index.ts:64-69`（类注释 "No DOM children — the canvas owns the entire visual surface"）；`methods-wallpaper.ts:29` 只接受图片 URL |
| 22 个 `methods-*.ts` 方法包通过一次 `Object.assign` 合并到原型 | `renderer/index.ts:1153-1176` |
| 真正需要重写的只有 React 宿主层：`context.tsx`(348) + `context/*.ts`(1407) | `context.tsx:81`（`export function LiquidGlassCanvas`）、`context/pointer-handlers.ts:63` |
| Shader 层是纯 GLSL 字符串 + 纯数学，**可 100% 原样复用** | `shaders/*.ts` 12 个文件零 React/DOM import（见 §13） |
| `catalog/` 是纯数据装配层，只依赖"ref 形状 + setState 形状 + `'use client'`"三类签名 | `catalog/index.ts:73`、`catalog/build-bottom-tabs.ts:31` |
| 许可证 **AGPL-3.0**，移植到对外服务的 Vue 项目需评估开源义务 | `package.json` 的 `license` 字段；`LICENSE:1` |

---

## 1. 仓库构成与技术栈

### 1.1 顶层目录（压缩包内实际存在的）

```
liquid-glass-webgl-main/
├── src/app/                     Next.js App Router（layout.tsx / page.tsx / globals.css / hooks/）
├── src/components/liquid-glass/ 121 个文件 —— 本次审计核心
├── src/components/ui/           shadcn 组件（54 个，与本技术无关）
├── src/lib/ src/hooks/          db / supabase / utils / use-toast
├── prisma/ db/                  Prisma schema 与本地 sqlite
├── AndroidLiquidGlass/          git submodule（压缩包内为空目录）
├── Kyant-shapes/                git submodule（压缩包内为空目录）
├── mini-services/ examples/     Node 辅助服务与示例
├── download/ tool-results/ verify-screenshots/   抓取产物与调试截图（无关）
├── *.png                        大量调试截图（hole-*/mask-*/v-*/settings-verify*）
└── worklog.md                   40 KB 开发日志
```

### 1.2 构建与依赖（`package.json`）

- `next ^16.1.1`、`react ^19.0.0`、`react-dom ^19.0.0`、`tailwindcss ^4`、`typescript ^5`
- 无任何 WebGL/3D 第三方库（无 three.js、无 gl-matrix）；渲染器全部手写
- `license: "AGPL-3.0"`，`LICENSE:1` 为 GNU AFFERO GPL v3

### 1.3 Git Submodule 的作用与依赖关系（`.gitmodules`）

```ini
[submodule "AndroidLiquidGlass"] path = AndroidLiquidGlass
        url = https://github.com/Kyant0/AndroidLiquidGlass.git
[submodule "Kyant-shapes"]      path = Kyant-shapes
        url = https://github.com/Kyant0/shapes.git
```

| Submodule | 作用（源码证据） | 与本项目代码的关系 |
|---|---|---|
| `AndroidLiquidGlass` | **只作为算法出处**，不参与 Web 构建。TS 代码注释反复引用其 Kotlin 类：`LiquidBottomTabs.kt`、`DampedDragAnimation.kt`、`InteractiveHighlight.kt`、`LiquidToggle.kt`、`LiquidSlider.kt`、`Highlight.kt`、`InnerShadowModifier.kt`、`SdfShader.kt`、`ProgressConverter.kt`、`UISensor.kt` | 无 import、无构建期依赖。移植时可**完全忽略**，但注释里保留了参数公式（如 `spring(0.6f, 250f)`），是核对参数的唯一依据 |
| `Kyant-shapes` | `renderer/continuous-curve.ts` 是其 Kotlin 形状库的 JS 移植（文件头与内部注释 "kyant-shapes 端口"，`continuous-curve.ts:43-234`） | 已内联为 TS 文件，**不需要 submodule 也能构建** |

> 两个 submodule 在 GitHub 的 zip 包内均为**空目录**（`unzip -l` 只有目录项，0 字节），因此本次审计**未能阅读 Kotlin 原始实现**，所有"faithful to *.kt"的说法只能采信注释。**待验证项 R-01**。

---

## 2. 模块分层

```
shaders/ (12)            纯 GLSL 字符串生成器 + 纯数学（采样点/高斯核）
   ↑ import
renderer/ (44)           LiquidGlassRenderer + 22 个 methods 包 + 数学/工具
   ↑ import type
catalog/ (35)            CatalogState × ThemePalette × 尺寸 → GlassElementConfig[]
   ↑ import
context.tsx + context/   React 宿主：canvas 挂载、指针手势、prop 同步、调试覆盖层
   ↑ import
app/page.tsx             Next 页面：用 React state 驱动 buildCatalog()
```

| 层 | 行数量级 | React 依赖 | 移植判定 |
|---|---|---|---|
| `shaders/` | 3 252 行 | 无 | **原样复用** |
| `renderer/` | 12 797 行 | 仅 `'use client'` 字符串 | **原样复用**（见 §14 的隐式依赖） |
| `catalog/` | 7 275 行 | 仅类型签名 + `'use client'` | **多数复用，业务部分重写** |
| `context/` | 1 755 行 | 深度依赖 hooks | **重写**（Vue Adapter） |
| `app/` | — | Next 16 | 丢弃 |

---

## 3. Renderer 初始化过程

构造入口：`renderer/index.ts:948` `constructor(canvas: HTMLCanvasElement)`。

| 步骤 | 行为 | 位置 |
|---|---|---|
| 1 | 取 `webgl`（**WebGL1**）上下文，属性：`premultipliedAlpha:false, alpha:false, antialias:false, preserveDrawingBuffer:false, powerPreference:'low-power'`；失败抛 `WebGL not supported` | `index.ts:969-977` |
| 2 | 编译并链接 **19 个 program**：element / shadow / wallpaper / foreground / highlight / tint / rimHighlight / highlightStroke / highlightComposite / strokeMaskComposite / innerShadowMaskComposite / plainRect / progressiveBlur / copy / solidFill / colorControls / sceneTint / elFboComposite / elFboCrop | `index.ts:980-1000` |
| 3 | 创建全屏 quad：6 个顶点 `[-1,-1, 1,-1, -1,1, -1,1, 1,-1, 1,1]`，`STATIC_DRAW` | `index.ts:1003-1009` |
| 4 | 逐个 `getAttribLocation(prog,'aPos')` 缓存到 `aPosLocEl/Sh/Wp/...`（19 个字段） | `index.ts:1011-1030` |
| 5 | 创建离屏 2D canvas（前景文字光栅化用），`getContext('2d',{alpha:true})` | `index.ts:1033-1036` |
| 6 | 创建 **1×1 透明 dummyTex**：WebGL1 要求所有声明的 sampler 都指向完整纹理，否则 `drawArrays` 报 `GL_INVALID_OPERATION`（注释明确记录这是"返回按钮背景消失"bug 的根因） | `index.ts:1041-1050` |
| 7 | `this.cacheUniforms()`，把 19 个程序的 uniform location 全部缓存到 `uEl/uSh/uWp/uFg/uHl/uTn/uRm/uHs/uHc/uSm/uIs/uPr/uPb/uCp/uSf/uCc/uSt/uEf/uEc` | `index.ts:1053`；实现 `methods-uniforms.ts` |
| 8 | `perfMonitor.attachGl(gl)`，采集 vendor/renderer/maxTextureSize/扩展 | `index.ts:1056` |
| 9 | `detectSoftwareRenderer()`：读 `WEBGL_debug_renderer_info`，匹配 `swiftshader/llvmpipe/softpipe/swrast/software/basic render/mesa software/apple software`，置 `isSoftwareRenderer` | `index.ts:1065`、`index.ts:1085-1105` |
| 10 | 把 `isSoftwareRenderer` 同步给 perfMonitor | `index.ts:1067` |

**构造期不创建任何 FBO**：`fboA/fboB/tabsBackdrop/blur*/elFbo/...` 全部为 `null`，由 `resizeFBOs()` 在**首帧 render 时**懒创建（`methods-render.ts:87`）。

`resize(cssW, cssH)`（`methods-wallpaper.ts:267`）：
- 若 `dpr<=0` 则 `dpr = min(devicePixelRatio, 3)`（注释记录从 1.5 提到 3 的原因：SDF 纹理在高 DPR 下模糊）
- `canvas.width/height = round(css * dpr)`，`gl.viewport(0,0,w,h)`，尺寸变化时 `resizeFBOs(w,h)`
- 标记所有前景 `fgDirtyIds`；**清空并释放全部 `elFboCache`**；`markAllDirty()` + `requestRender()`

---

## 4. Renderer 销毁过程

`methods-dispose.ts:16` `dispose()`，按顺序释放：

1. `cancelAnimationFrame(rafId)` / `cancelAnimationFrame(animRafId)` 并置空
2. 纹理：`wallpaperTexture`、`fgTextures.values()`、`strokeMaskCache` 的 `tex`、`innerShadowMaskCache`（`destroyCache`）
3. 场景 FBO：`fboA/fboATex/fboB/fboBTex`、`tabsBackdrop*`
4. 模糊 FBO：`wallpaperBlur*`、`blurFboA/B*`、`dsBlurFbo*`、`dsBlurLevels[].fboA/texA/fboB/texB`
5. 高光/对话框/隔离背景：`highlightMask*`、`dialogBackdrop*`、`bgOnly*`
6. 逐元素：`elFbo/elFboTex`、`backdropCrop*`、`elBlurFboA/B*`、`elFboCache` 全量
7. program：`blurPrograms`、`highlightBlurPrograms`、`kawasePrograms`、以及 §3 的 19 个 program
8. 缓存：`backdropBlurCache`、`backdropBlurCacheFboPool`、`cacheCopyReadFbo`
9. SDF：`sdfTexture`、`textSdfTexture`、`continuousSdfPool`、`_debugUploadedSdfTexMap`
10. `gl.deleteBuffer(quadBuffer)`

**销毁不完整项**：`dummyTex`、`quadBuffer` 之外的 `fgCanvas`（DOM 对象，交给 GC）无需处理；但 `strokeMaskCache` 的 `canvas` 引用随 Map 清空释放。未调用 `WEBGL_lose_context`。

---

## 5. Renderer 完整公开 API

原型上共 **83 个方法**（22 个 `xxxMethods` 记录 + `glassRenderMethods` 的 3 个以 shorthand 形式提供的渲染入口）。按模块列出：

### 5.1 元素与交互（`methods-elements.ts`，5）

| 方法 | 语义 | 行号 |
|---|---|---|
| `setElements(configs)` | = `setButtons`，推荐入口 | `:76` |
| `setButtons(configs)` | 全量替换元素列表；做 diff 并触发前景重光栅、缓存失效 | `:81` |
| `setInteractiveValue(id,v)` | toggle/slider 的 0..1，tab 的整数索引；弹簧跟随 | `:241` |
| `setPressed(id,pressed,pos?)` | 按压/拖拽高光；`pos` 为 canvas CSS 像素（左上原点） | `:267` |
| `setDragPosition(id,pos)` | 拖拽中实时跟手（无弹簧滞后） | `:318` |

### 5.2 脏标记（`methods-dirty.ts`，6）

`markElementDirty(id)` / `markAllDirty()` / `markGroupDirty(groupId)` / `markGravityDirty()` / `hasDirtyElements()` / `deleteElFboCacheEntry(id)`（`methods-dirty.ts:46-133`）

### 5.3 动画与重绘（`methods-animation.ts`，2）

`startAnimation()`（`methods-animation.ts:29`）、`requestRender()`（`:365`）

### 5.4 FBO / 纹理管线（`methods-fbo.ts`，14）

`createFBO` `resizeFBOs` `clearBackdropBlurCache` `evictBackdropBlurCacheIfNeeded` `acquireCacheFBO` `releaseCacheFBO` `bindFBO` `drawCopy` `drawSolidFill` `drawColorControls` `ensureElementFBO` `cropAndBlurBackdrop` `drawElFboComposite` `intersectClipScissor`（`methods-fbo.ts:76-589`）

### 5.5 模糊（`methods-blur.ts`，8）

`ensureBlurPrograms` `pickDsBlurLevel` `runBlurPasses` `blurTexture` `ensureKawaseProgram` `kawaseBlurTexture` `ensureHighlightBlurPrograms` `blurHighlightMask`

### 5.6 背景 / 壁纸 / SDF（`methods-wallpaper.ts` 5 + `methods-render-background.ts` 3）

| 方法 | 语义 | 行号 |
|---|---|---|
| `loadWallpaper(src: string)` | **只能传 URL**，内部 `new Image()` + `crossOrigin='anonymous'` + `texImage2D`；POT 时生成 mipmap | `methods-wallpaper.ts:29` |
| `loadSdfTexture(src)` | 锁屏时钟 SDF 贴图 | `methods-wallpaper.ts:69` |
| `loadSdfTextureFromData` / `loadTextSdfTextureFromData` | 直接上传 RGBA SDF 像素（文字玻璃用） | `:106` / `:113` |
| `loadContinuousSdf(w,h,radius)` | 生成/复用 G2 连续圆角 SDF 纹理（CPU Canvas2D + chamfer） | `:150` |
| `resize(cssW,cssH)` | 见 §3 | `:267` |
| `setSdfUniforms` / `renderBackground` / `renderDialogBackdrop` | SDF uniform 快捷设置；壁纸/纯色→fboA；壁纸+蒙层+调色→dialogBackdropFbo（带 key 缓存） | `methods-render-background.ts:29/58/99` |

### 5.7 渲染（`methods-render*.ts`，7）

`render()`（主循环，`methods-render.ts:20`）、`renderBackground`（同上）、`renderNonGlassElement` + `renderPlainRectElement` / `renderProgressiveBlurElement` / `renderTextElement`、`renderGlassElement`（入口+分发）、`renderGlassElementPerFbo`、`renderGlassShadowPass`、`renderGlassElementPass`、`renderGlassPostPasses`

### 5.8 滚动 / 开关 / 标签栏（`methods-scroll.ts` 9 + `methods-toggle.ts` 9 + `methods-tabs.ts` 6）

- 滚动：`setContentHeight` `setScrollY` `setScrollVelocity` `getScrollY` `getScrollVelocity` `clampScrollValue` `clampScrollY` `setBackgroundColor` `setGravityAngle`
- 开关/滑块：`ensureToggleState` `setToggleTarget` `beginToggleDrag` `dragToggle` `endToggleDrag` `endSliderDrag` `getToggleFraction` `setSliderDragPosition` `getToggleTarget`
- 标签栏：`setTabSelected` `beginTabDrag` `dragTab` `endTabDrag` `getTabFraction` `getTabTarget`

### 5.9 其他

`rasterizeForeground` / `rasterizeText` / `uploadForegroundTexture`（`methods-raster.ts`）、`cacheUniforms`（`methods-uniforms.ts`）、
`debugReadEdgeScanline` / `debugCycleEdgeScanTarget` / `debugClearEdgeScan` / `_debugFlushPendingEdgeScan`（`methods-debug.ts`）、`dispose`。

### 5.10 公开只读字段（Vue 侧会直接读的）

`needsRedraw`、`dirtyElementIds`、`allDirty`、`toggleStates`、`buttonStates`、`buttonConfigs`、`quickToggles`（8 个开关）、`dpr`、`cssWidth/cssHeight`、`fboW/fboH`、`wallpaperReady`、`isSoftwareRenderer`、`perfMonitor`，以及 **9 个 `show*` 调试开关**（`showPefBbox/showBlurDebug/showShadowBbox/showCullDebug/showPlainRectDebug/showPefPassDebug/showDirtyMarkers/showBlurCacheCheckerboard/showBlurCachePreview`）。

---

## 6. `GlassElementConfig` 的真实类型

定义：`renderer/types.ts:159` `export interface GlassElementConfig extends GlassButtonConfig`。
**它继承 `GlassButtonConfig`（`:39-157`），所以"玻璃按钮"的全部字段都在里面**，共 **约 45 个字段 + 9 个可选语义块**。按用途分组：

### 6.1 几何与标识（必有）

| 字段 | 类型 | 说明 | 行号 |
|---|---|---|---|
| `id` | `string` | 跨帧追踪的唯键；`buttonStates` / `elFboCache` / `fgTextures` 都以它为键 | `:40` |
| `rect` | `GlassRect{x,y,w,h}` | CSS px，canvas 左上原点 | `:42` |
| `cornerRadius` | `number` | 统一圆角（胶囊 = min(w,h)/2） | `:44` |
| `kind` | `'button'\|'glass-shape'\|'plain-rect'\|'progressive-blur'\|'text'` | 分派到不同渲染分支 | `:157-162`(ElementKind) |

### 6.2 玻璃光学（决定 elFbo 缓存签名）

`refractionHeight`(:45)、`refractionAmount`(:47, 已取负)、`depthEffect`(:48)、`chromaticAberration`(:49)、`blurRadius`(:50)、`saturation`(:51)、`brightness`(:52)、`contrast`(:53)、`tintColor`(:55)、`surfaceColor`(:57)、`highlight: GlassHighlight\|null`(:58)、`outerShadow`(:59)、`innerShadow`(:198)

### 6.3 内容

`label`(:69)、`labelColor`(:71)、`labelFontSizePx?`(:77)、`showChevron`(:79)、`icon?{path,size,color,viewport?,layoutSize?}`(:183)、`plainRect?{color}`(:166)、`progressiveBlur?{blurRadius,tintColor,tintIntensity}`(:170)、`text?TextSpec`(:172)

### 6.4 交互与变换

`isInteractive`(:81)、`pressTintColor?`(:92)、`hitRect?`(:207, 扩大触摸区)、`scroll?`(:203, rect.y 相对内容区)、`elementRotation?`(:216, 弧度)、`elementScaleX/Y?`(:230/232)、`clipRect?`(:222, 视口坐标裁剪)、`renderOnTop?`(:600, 第二趟渲染)、`enterProgress?`(:571)、`enterSafeProgress?`(:580)、`enterStretchFactor?`(:589)

### 6.5 背景采样语义（**移植时最关键的一组**）

| 字段 | 语义 | 行号 |
|---|---|---|
| `sampleWallpaper?` | 折射采样干净壁纸而非场景 FBO（对话框/控制中心的返回键） | `:610` |
| `scrimColor?` | 仅 `sampleWallpaper` 时生效，壁纸先叠该蒙层 | `:617` |
| `backdropFbo?` | 采样 `dialogBackdropFbo`（壁纸+蒙层+调色，一次成型） | `:625` |
| `sceneBlurRadius?` | 在背景之后、元素之前对 fboA 做全局模糊（控制中心） | `:634` |
| `useContinuousSdf?` | 用 G2 连续圆角 SDF 纹理代替解析 SDF | `:648` |
| `independentBackdrop?` | 直接采样壁纸（可完全跳过 ping-pong blit） | `:658` |
| `directBackdropSample?` | 运行时开关：把"原设计为 LayerBackdrop"的元素按壁纸采样处理 | `:674` |
| `useSeparableBlur?` | **已退化**：`methods-render-glass-backdrop.ts:37-65` 的 `shouldUseSeparableBlur()` 才是真正的判据，此字段"kept only for backward compatibility" | `:563` |
| `useGravityAngle?` | rim 高光角度跟随 `renderer.gravityAngle` | `:643` |

### 6.6 复合控件语义块（决定 `layerBlock` 变换）

`isToggleKnob`(:234, 含 `trackColorOff/On/trackW/H/trackOriginalX/Y/solidBackdropColor`)，
`isToggleTrack`(:316)、`isSliderFill`(:328)、
`isBottomTabContainer`(:341)、`isBottomTabContent`(:348)、`isBottomTabIndicator`(:369, 含 `dragWidth/dimColor/accentColor/containerRect/containerCenter*/containerWidth/tabContentIds/tabContentRects`)，
`isSdfTexture`(:408, 含 ~20 个染色/哑光/反折射子字段)、`isMagnifier`(:548)

### 6.7 状态类型

- `ElementState`（`:664`）：`pressProgress/pressVelocity/targetPress`、`dragX/Y/Vx/Vy/targetDrag*/startDrag*`、`interactiveValue/interactiveVelocity/targetInteractiveValue`
- `ToggleGroupState`（`:709`）：fraction/press/scaleX/scaleY/velocity 六组弹簧状态 + `isDragging` + `trackVelocityAfterRelease` + `velocityTracker: VelocityTracker1D` + `pressedScale` + `valueRangeSpan` + `panelOffset*`

> **注意**：`ElementState` 的 `interactiveValue` 在 `setButtons` 新建时恒为 0（`methods-elements.ts:175`），真实值必须由宿主层随后调用 `setInteractiveValue()` 推入——React 侧由 `context.tsx` 的 `toggleTargets` effect 完成（`context.tsx:294-302`）。Vue Adapter 必须复制这一步，否则 toggle/slider/tab 首帧位置全错。

---

## 7. Renderer 如何管理玻璃元素

单一数组 `buttonConfigs: GlassElementConfig[]`（`index.ts:100`）+ 三张并行表：

| 表 | 键 | 生命周期 |
|---|---|---|
| `buttonStates: Map<string, ElementState>` | 元素 id | 新增元素时插入默认值；**只按 id 删除**（`methods-elements.ts:156-167`） |
| `toggleStates: Map<string, ToggleGroupState>` | **groupId**（不是 id） | 首次 `ensureToggleState` 时创建，**永不清除**，跨页面重建仍然存活 |
| `elFboCache: Map<string,{fb,tex,w,h,ex0,ey0Top,valid,wallpaperVersion,dpr}>` | 元素 id | 删除元素时 `deleteElFboCacheEntry` 真正 `deleteFramebuffer/Texture` |

`setButtons()` 的核心流程（`methods-elements.ts:81-245`）：

1. 求 `prevIds/nextIds`，新 id 加入 `fgDirtyIds`（前景需重光栅）
2. 逐元素比较 `label/labelColor/showChevron/rect.w/h/text.content/text.* 视觉属性/icon` → 只把变化的加入 `fgDirtyIds`（`eq4()` 逐通道比较，避免新数组引用导致全量脏）
3. 对被移除的 id：删 `buttonStates`、删 `fgTextures`（并 `gl.deleteTexture`）、删 `fgDirtyIds`、`deleteElFboCacheEntry`
4. 为新 id 建默认 `ElementState`
5. 用 `elementCacheSignature(el)`（`methods-elements.ts:29-68`，30 个字段的 `JSON.stringify`）**逐元素**比较玻璃体签名，变化则 `markElementDirty(id)`——**不是** `markAllDirty`
6. 检测"进入底栏页"（新列表首次出现 `isBottomTabIndicator`）→ `pendingExtraRenders = 1`（`methods-elements.ts:230-236`，解决首帧指示器内层缺失）
7. `this.buttonConfigs = configs` 后 `requestRender()`

> 签名里**故意排除** `rect.x/y`（位置变化由 elFboCache 的 `ex0/ey0Top` 检查兜住）、`scroll`、前景属性、`renderOnTop`、`elementScaleX/Y`；**故意包含** `refractionHeight/Amount/depthEffect`（注释记录了"GP 折射滑块不刷新玻璃体"的根因）。

---

## 8. 多玻璃元素的渲染方式

### 8.1 顺序即 z 序

`methods-render.ts:120-135` 明确：**按声明顺序渲染，不做批次分组**，因为 ping-pong 让后画的元素天然叠在先画的之上。两个例外：

- `renderOnTop` 元素被收集到**第二趟**（`methods-render.ts:266-330`），用于控制中心的暗色蒙层压在所有玻璃之上
- `__back__`/主题按钮等由 catalog 主动 `splice` 到数组末尾（`catalog/index.ts:150-174`）

### 8.2 每帧流程（`methods-render.ts:20-345`）

```
if (!needsRedraw) return
needsRedraw = false
重置 dirtyRectsThisFrame / 调试列表 / _blurCacheMissesThisFrame
if (allDirty || scrollY 变化) push 全屏脏区
perfMonitor.frameStart()
if (!wallpaperReady && !backgroundColor) return
resizeFBOs(canvas.width, canvas.height)        // 懒创建
逐元素 rasterizeForeground (fgDirtyIds)
renderBackground()                             // → fboA (+ wallpaperBlurFbo)
if (无元素) blit fboA → 屏幕; return
sceneBlurRadius 元素 → 模糊 fboA 并回拷
enable(BLEND, SRC_ALPHA/ONE_MINUS_SRC_ALPHA)
[isolate] 复制 fboA → bgOnlyFbo
for el of buttonConfigs:                       // 主趟
    if (renderOnTop) continue
    视口 cull (margin = max(120, rect.h))
    if (renderNonGlassElement(el, r, st, curFbo)) { 记录脏区; [isolate] 再画一次到 bgOnly; continue }
    if (backdropFbo && scrimColor) renderDialogBackdrop(...)
    if (useContinuousSdf) loadContinuousSdf(w,h,r)
    ({curFbo,curTex,otherFbo,otherTex} = renderGlassElement(...))
    if (isBottomTabContainer) 快照 curTex → tabsBackdropFbo
for el of buttonConfigs:                       // renderOnTop 趟
    ...同上
bindFBO(null); drawCopy(curTex)                // 最终上屏
[_pendingEdgeScan] 同步 readPixels
dirtyElementIds.clear(); allDirty = false
if (pendingExtraRenders>0) 标脏指示器组 + requestRender()
perfMonitor.frameEnd()
```

### 8.3 单元素玻璃渲染的两条路径

`renderGlassElement`（`methods-render-glass-pingpong.ts:20-138`）：

1. `computeElementTransform()` 算出 `sx,sy,sw,sh,scaleX,scaleY,...`（按压/开关/标签/控制中心变换在此）
2. **PEF 路径**（`quickToggles.perElementFbo === true`）：`renderGlassElementPerFbo()`，元素渲到 bbox 大小的 elFbo，**不交换 curFbo**，可命中 `elFboCache`
3. **Ping-Pong 路径**（默认 false）：`drawCopy(curTex → otherFbo)` 全屏复制 → 设 scissor（`sx-MARGIN` 与 `cssHeight-(sy+sh+MARGIN)` 换算到 GL 左下原点）→ `renderGlassShadowPass` → `resolveBackdropTex` → `renderGlassElementPass` → `renderGlassPostPasses` → 交换 cur/other

> 两条路径**都必须**经过 `buildGlassRenderState`（`methods-render-glass-backdrop.ts:76-150`），`GlassRenderState` 是 shader uniform 的中间表示。

---

## 9. Framebuffer / Ping-Pong / 背景纹理工作流

### 9.1 FBO 清单（全部由 `resizeFBOs` 创建，`methods-fbo.ts:96-247`）

| FBO | 尺寸 | 用途 |
|---|---|---|
| `fboA/fboB` | 全屏 `canvas.width×height` | 场景双缓冲（ping-pong），A 初始承载壁纸 |
| `tabsBackdropFbo` | 全屏 | 底栏容器玻璃的"隐藏染色层"，供指示器二次采样 |
| `wallpaperBlurFbo` | 全屏 | 干净壁纸副本（模糊缓存的 source） |
| `blurFboA/blurFboB` | 全屏 | 全分辨率临时（对话框 colorControls 需要） |
| `dsBlurFboA/dsBlurFboB` | `floor(w/ds) × floor(h/ds)`，ds = `blurDownsample × dpr`（`blurDownsample<=1` 时为 1） | 传统降采样模糊对 |
| `dsBlurLevels[]` | 每级 pow2 ds（1,2,4…） | 动态降采样池 |
| `highlightMaskFbo` | 全屏 | 高光描边遮罩（当前路径未用于 3-pass，见 §10.5） |
| `dialogBackdropFbo` | 全屏 | 壁纸+蒙层+调色的一次性图层（key 缓存） |
| `bgOnlyFbo` | 全屏 | "只含壁纸+非玻璃元素"的隔离背景 |
| `elFbo` / `elFboCache.<id>.fb` | 元素 bbox（上限 1024 设备像素） | 单元素玻璃体 |
| `backdropCropFbo` | 元素 bbox + blur margin | 裁剪后的背景（PEF 用） |
| `elBlurFboA/B` | 同 elFbo | PEF 的 2-pass 模糊 |
| `backdropBlurCache` 内每项 | 缓存纹理尺寸 | 模糊结果缓存，上限 `backdropBlurCacheMax = 64` |

### 9.2 Ping-Pong 的具体含义

- `curFbo/curTex` = 已积累的场景；`otherFbo/otherTex` = 目标
- 单个玻璃元素：先把 `curTex` 全屏拷贝到 `otherFbo`（`drawCopy`），再在 `otherFbo` 上画阴影/玻璃/前景；最后**交换**（`methods-render-glass-pingpong.ts:126-137`）
- 因此"玻璃折射的是它下面所有已绘制内容"——这是 z 序正确性的来源
- 每次 ping-pong 有一次全屏 blit（~`fboW×fboH` 像素），注释称"Dpr 1.5 下约 850K 像素"，是主要开销；因此有 PEF 路径与 `independentBackdrop`（直接采样壁纸，可完全不 blit）

### 9.3 背景纹理的选取优先级（`resolveBackdropTex`，`methods-render-glass-backdrop.ts:173-586`）

```
独立/可缓存分支（194-384）：
  缓存 key = `wallpaper_${qRadius}_${blurType}`  → 命中直接返回
  未命中 → blurTexture(壁纸) → 存入 cache（LRU 超 64 项淘汰）→ 返回
  independent && 不需要模糊 → 直接返回 curTex（390-392）
场景分支（394-578）：
  shouldUseSeparableBlur(el,state) && quickToggles.backdropBlur
     源 = backdropFbo ? dialogBackdropTex : (isolateBackdrop ? bgOnlyTex : curTex)
     sceneCacheKey → 命中返回；未命中 blurTexture → 缓存
  否则：
     isolateBackdrop && bgOnlyTex && !backdropFbo → bgOnlyTex
     否则 → curTex（585）
每帧未命中次数受 `blurCacheMissesPerFrame = 1` 限流（`index.ts` 字段注释；`:232/441/545`）
```

`shouldUseSeparableBlur()` 的排除规则（`methods-render-glass-backdrop.ts:44-62`）：`isToggleKnob`、`isBottomTabIndicator`、`blurRadius<0.5`、`sampleWallpaper`、`isSdfTexture && !useSeparableBlur` 一律**不用**可分离模糊（它们的 backdrop 是"壁纸+颜色"的合成体，必须走 shader 内联模糊）。

---

## 10. Shader 如何实现折射 / 模糊 / 色散 / 边缘高光

### 10.1 统一前提

- **GLSL ES 1.00 / WebGL1**：全部 12 个 shader 文件无 `#version`（`grep -rn "#version" shaders/*.ts` 为空），使用 `texture2D` / `gl_FragColor` / `attribute` / `precision highp float`
- 顶点着色器只有一个：`shaders/scene-bg.ts:7` `VERTEX_SHADER`，`attribute vec2 aPos; gl_Position=vec4(aPos,0,1);`
- 输出**预乘 alpha**：`element.ts:585`、`highlight.ts:277/496/593`、`inner-shadow.ts:94` 都输出预乘；宿主侧必须用 `ONE, ONE_MINUS_SRC_ALPHA`（`methods-render-glass-post-passes-rim-highlight.ts:186-198`），否则出现暗边

### 10.2 折射（`shaders/element.ts:433-463`）

无 `ior`、无 `thickness` 变量（全库 grep 为空）。用**圆弧穹顶高度场 + SDF 梯度**近似：

```glsl
433: if (uRefractionHeight > 0.5 && (-sd) < uRefractionHeight) {
435:   float d = circleMap(1.0 - (-sdClamped) / uRefractionHeight) * uRefractionAmount;
437:   float gradRadius = min(origRadius * 1.5, min(origHalfSize.x, origHalfSize.y));
438:   vec2 grad = gradSdRoundedRect(centeredOrigRot, origHalfSize, gradRadius);
447:   if (gradLen > 1e-6) grad = gradSum / gradLen;
458:   vec2 refractedOffsetOrig = d * grad;
462:   vec2 refractedOffsetScreen = rotateBy(refractedOffsetOrig, rot) * layerScale;
463:   vec2 refractedScreen = screenCoord + refractedOffsetScreen;
```

- `circleMap(x)=1-sqrt(1-x²)`（`element-utils.ts:82-84`）→ 球面剖面
- `uRefractionHeight` 是"玻璃厚度"（catalog 默认 12dp），`uRefractionAmount` 是位移幅度（catalog 默认 **-24dp**，负号决定向内采样）
- `uDepthEffect` 额外把法线朝径向混一次（`element.ts:445`）
- SDF 纹理路径（文字玻璃/时钟）用**预烘焙法线**：`element-utils.ts:97-111`，`normal = normalize(v.gb*2-1)`、`intensity = circleMap(1-min(1,-sd*uSdfHighlightScale))`

### 10.3 模糊（两套独立实现）

| 实现 | 位置 | 机制 |
|---|---|---|
| **shader 内联高斯盘** | `element-utils.ts:18-64` | JS 端用黄金角 Vogel disc 生成 **16** 个采样点（`DEFAULT_BLUR_TAPS=16`），σ=radius、3σ 截断，展开成字面量 GLSL；`radius<0.5` 退化为 1 tap |
| **可分离 2-pass 高斯** | `separable-blur.ts:49-99` | JS 生成 1D 核，tap 数 `2*ceil(3σ)+1`、上限 33；`σ = radius*0.57735+0.5`（Skia `convertRadiusToSigma`）；**只模糊 RGB，alpha 取原图**（保轮廓锐利） |
| **Kawase**（默认开） | `kawase-blur.ts:64-93` | 单 pass 4 个对角 tap，迭代 2–8 次（`MAX_KAWASE_ITERS=8`），`dMax = uRadius*sqrt(6N/((N+1)(2N+1)))`；`useKawaseBlur` 默认 `true`（`index.ts:280`） |

backdrop 预模糊后，元素 pass 会把 `uBlurRadius` 置 0 避免二次模糊（`methods-render-glass-element-pass.ts:227-231`）。

### 10.4 色散（`element.ts:470-528`）

不是三通道，是 **7 通道（ROYGBV + purple）**：

```glsl
476: float dispersionIntensity = 1.0 * ((centeredOrigRot.x * centeredOrigRot.y) / (origHalfSize.x * origHalfSize.y));
487-493: 采样偏移因子 {+1, +2/3, +1/3, 0, -1/3, -2/3, -1} × dispersedOffsetScreen
498-524: 通道权重硬编码 R:(1/3.5,1/3.5,1/3.5,1/7) G:(1/7,1/3.5,1/3.5,1/3.5) B:(1/3,1/3,1/3) alpha 全体 /7
```

`dispersionIntensity` 是**对角归一化**：中心与边缘为 0，四角最大。参数只有一个 `uChromaticAberration`（0/1 开关），**没有独立强度参数**。

### 10.5 边缘高光 / rim（`highlight.ts`）

**没有菲涅尔项**（全库无 `view/eye/fresnel`）。实际是"2D 外法线 · 光线方向"的幂律：

```glsl
581-587 (STROKE_MASK_COMPOSITE_FRAGMENT_SHADER):
  vec2 grad = gradSdRoundedRect(centeredOrigRot, origHalfSize, gradRadius);
  vec2 normal = vec2(cos(uHighlightAngle), sin(uHighlightAngle));
  d = dot(grad, normal);
  intensity = pow(abs(d), uHighlightFalloff);
```

- 三种模式（`highlight.ts:591-605`）：`Default` = Plus 加色；`Ambient` = 亮侧加光、暗侧用预乘 SrcOver 压暗（伪 3D 球）；`Plain` = 纯色
- 遮罩本体由 **Canvas2D** `clip(path)+filter:blur()+stroke()` 生成（`methods-render-glass-post-passes-rim-highlight.ts:158-169`），再走 `STROKE_MASK_COMPOSITE`
- `RIM_HIGHLIGHT_FRAGMENT_SHADER`（纯 GLSL 3-tap 版，`highlight.ts:170-320`）**是死代码**：`uRm/uHs/uHc` 只取过 location 从未赋值（§14）
- 按压光晕：`HIGHLIGHT_FRAGMENT_SHADER` 的 `smoothstep(uRadius, uRadius*0.5, dist)`（`highlight.ts:72-73`），半径 `minDim*1.5`

### 10.6 SDF / 连续圆角

- 解析式：`sdf.ts:26-44` `radiusAt/sdRoundedRect`，梯度 `sdf.ts:110-122`
- **真正的 G2 连续圆角来自预生成纹理**，不是 GLSL：`sdContinuousRoundedRect()`（`sdf.ts:57`）直接 `return sdRoundedRect(...)` 且**全库无调用**；`uCornerStyle` 只声明不读
- 纹理生成在 CPU：`continuous-curve.ts`（每角 3 段三次贝塞尔/20 控制点）→ `continuous-mask.ts:168-460`（2× 过采样 POT、chamfer 距离变换，权重 5/7/11，`/5.0` 归一化）；纹理布局 **R=覆盖度、G=SDF(128=边界)、A=255**（`continuous-mask.ts:450`）
- shader 侧：`sampleClipMask` 读 R 做裁剪+边缘 AA，`sampleClipSdf` 读 G 做折射 SDF（`sdf.ts:63-88`）；`uNoContinuousSdfInRefraction=1` 时折射强制走解析式（`sdf.ts:101-105`）

---

## 11. Pointer Events → Renderer 坐标

| 环节 | 实现 | 位置 |
|---|---|---|
| 屏幕 → canvas CSS px | `localPos(e,canvasRef)` = `clientX - rect.left`，**CSS px，左上原点，不乘 dpr** | `context/velocity.ts:17-24` |
| 命中测试顺序 | 从数组**末尾**（最上层）向前遍历 | `context/pointer-handlers.ts:87-140` |
| 触摸区 | 优先用 `el.hitRect ?? el.rect`；滑块可见 6dp、触摸区 ~48dp | `pointer-handlers.ts:97` |
| 滚动补偿 | `visibleHY = el.scroll ? hr.y - scrollY : hr.y` | `pointer-handlers.ts:98` |
| 旋转/缩放 | 以 rect 中心为轴**反旋转 + 反缩放**后再测（因为 Compose 的 `pointerInput` 工作在未变换局部空间） | `pointer-handlers.ts:109-124` |
| 裁剪门 | 指针在 `clipRect` 外则跳过该元素 | `pointer-handlers.ts:88-93` |
| 装饰元素穿透 | 无 interaction 且 `!isInteractive` → `continue`，让下层接住 | `pointer-handlers.ts:126-131` |
| 传给 renderer | `setPressed(id,true,{x,y})` / `setDragPosition(id,{x,y})`，坐标仍是 canvas CSS px | `pointer-handlers.ts` 后续段落；`methods-elements.ts:267-336` |
| 内部换算 | `localX = pos.x - btn.rect.x`（元素局部坐标）；渲染时再乘 dpr | `methods-elements.ts:295-300` |
| GL 侧 Y 翻转 | 所有 `gl.scissor` 用左下原点：`y = cssHeight - (sy + sh + margin)`；shader 里 `sceneUv` 做 `1 - y/H` | `methods-render-glass-pingpong.ts:99`；`element-utils.ts:127-129` |

滚动不是 DOM 滚动：renderer 自己持有 `scrollY`，指针拖动直接改（无弹簧），松手后速度指数衰减（4.0/s），到边界直接停（`methods-animation.ts:325-350`）；wheel 事件直接加 `deltaY`（`context.tsx:186-195`）。

---

## 12. 动画循环与 `needsRedraw`

两条独立的 rAF：

| 循环 | 句柄 | 启动条件 | 停止条件 |
|---|---|---|---|
| **渲染** | `rafId` | 任意 `requestRender()` | 单帧执行后置 null（**非常驻**） |
| **物理** | `animRafId` | `startAnimation()`（按压/拖拽/toggle/tab/滚动惯性） | 本帧 `stillAnimating===false` 时置 null |

`requestRender()`（`methods-animation.ts:365-372`）：

```ts
this.needsRedraw = true
if (this.rafId !== null) return
this.rafId = requestAnimationFrame(() => { this.rafId = null; this.render() })
```

`render()` 第一行即 `if (!this.needsRedraw) return`，随后 `needsRedraw = false`（`methods-render.ts:26-28`）。因此 **`needsRedraw` 是唯一的重绘闸门**：

- 置 true：`requestRender()`、任何 `set*` setter、`markAllDirty` 后的请求、resize、壁纸/SDF 加载完成
- 置 false：每帧 render 开头
- 逐元素脏：`dirtyElementIds: Set<string>` 由 `markElementDirty` 写入、render 末尾 `clear()`；`allDirty` 是全局版本
- 物理积分：`startAnimation` 的 tick 只在 `stillAnimating` 时继续申请 rAF，但**最后一帧仍会 requestRender()**（`methods-animation.ts:352-363`）——注释明确这是为修"空闲仍 60fps 重绘导致高功耗"的 bug
- dt 上限 50ms（`methods-animation.ts:34`）

弹簧常数（`spring.ts`）：一般动画 `k=300, ζ=0.5`（`SPRING_K/SPRING_DAMPING_RATIO`）；toggle 值 `k=1000` 临界阻尼；scaleX `k=250, ζ=0.6`；scaleY `k=250, ζ=0.7`；面板偏移 `ω=sqrt(300)` 临界阻尼。收敛阈值 `SPRING_THRESHOLD = 0.003`。

---

## 13. 哪些文件依赖 React，哪些可直接复用

全目录 121 个文件，含 React/Next 依赖（含 `'use client'`）的 **30 个**：

```
*.tsx 覆盖层 6 个：blur-cache-debug-overlay / capsule-sdf-debug-overlay / capsule-sdf-debug-overlay/*
perf-monitor-overlay 5 个、settings-import-export、text-glass-advanced-panel
context.tsx + context/(types, pointer-handlers, use-renderer-prop-sync, velocity) 5 个
catalog/(index, build-bottom-tabs, build-glass-playground, build-perf-benchmark,
         build-settings, build-slider, build-text-glass, build-toggle,
         helpers-drag, helpers-settings-toggle, helpers-slider) 11 个
renderer/index.ts（仅第 1 行 'use client'，无 React import）
```

**可直接原样复用（零 React、零 Next）**：

| 范围 | 文件数 | 说明 |
|---|---|---|
| `renderer/` 除 index.ts 顶部指令外全部 | 43 | 含 22 个 methods 包、types、spring、velocity-tracker、gl-utils、perf-monitor、continuous-mask、continuous-curve、inner-shadow-*、stroke-mask |
| `shaders/` 全部 | 12 | 纯字符串/纯数学 |
| `catalog/` 中 24 个文件 | 24 | 仅 `MutableRefObject` 类型签名与 `setState` 形状需适配（见 §13.1） |

### 13.1 catalog 的三类 React 耦合（仅签名级）

1. `rendererRef: React.MutableRefObject<LiquidGlassRenderer|null>`（11 处，如 `catalog/index.ts:73`、`build-bottom-tabs.ts:31`）→ 改为 `{current:T|null}` 结构即可
2. `setState(patch | (prev)=>patch)` 形状（React `Dispatch<SetStateAction>`）→ Vue 侧包一层 `Object.assign(state, typeof p==='function'?p(state):p)`
3. `'use client'` 两处（`catalog.tsx:1`、`catalog/index.ts:1`）无副作用

### 13.2 模块级可变状态（多实例/多次挂载需注意）

`catalog/types.ts:39` `draggingGroups: Set`、`catalog/helpers-drag.ts:12` `dragStates: Map`（**永不清理**）、`catalog/control-center-anim.ts:9` `ccAnim`、`catalog/constants.ts:18` `let gravityAngle`、`catalog/text-utils.ts:6` `_measureCtx`、`catalog/build-control-center.ts:24-25` `ccDragRAF/ccDragPendingRaw`。

---

## 14. `Object.assign` 合并与隐式运行时依赖

### 14.1 合并清单（`index.ts:1153-1176`）

```ts
Object.assign(
  LiquidGlassRenderer.prototype,
  fboMethods, wallpaperMethods, scrollMethods, toggleMethods, tabsMethods,
  elementMethods, animationMethods, rasterMethods, renderMethods,
  backgroundMethods, nonGlassMethods, nonGlassPlainRectMethods,
  nonGlassTextMethods, nonGlassProgressiveBlurMethods,
  glassRenderMethods, glassElementPassMethods, glassPostPassMethods,
  dirtyTrackingMethods, debugMethods, uniformMethods, blurMethods, disposeMethods
)
```

共 **22 个 record**，其中 `glassRenderMethods` 是 shorthand（`methods-render-glass.ts:39-43`：`{renderGlassElement, renderGlassElementPerFbo, renderGlassShadowPass}`）。

每个 methods 文件都用 `declare module './index' { interface LiquidGlassRenderer { ... } }` 做类型增强，**这是纯类型层，运行时不产生任何代码**。

### 14.2 静态核查结果（脚本遍历 44 个 renderer 文件）

收集 `export const xxxMethods = {...}` 的键共 **82 个方法名**，与全部 `this.xxx()` 调用点比对后，**不存在真正缺失的原型方法**。下列 8 个曾疑似缺失，逐个确认后均为误报：

| 名字 | 实际情况 |
|---|---|
| `renderGlassElement` / `renderGlassElementPerFbo` / `renderGlassShadowPass` | 由 `glassRenderMethods` shorthand 提供 |
| `detectSoftwareRenderer` | 类内 `private` 方法（`index.ts:1085`），构造期调用 |
| `buildEvenCornerBezierPoints` / `buildUnevenCornerBezierPoints` | `ContinuousCurvatureRoundedRectangleCornerBuilder` 实例的 `this`，不是 renderer |
| `collectGpuInfo` | `PerfMonitor` 实例的 `this` |
| `wallpaperVersion` | 字段，不是方法 |

**结论：不存在"未被显式导入但运行时必须存在"的原型方法。** 但存在两类**隐式资源契约**，移植时必须保留：

1. **`dummyTex` 必须绑定**：WebGL1 下未被赋值的 sampler 会让 `drawArrays` 报 `GL_INVALID_OPERATION`（`index.ts:1041` 注释）
2. **sampler 单元预算**：element 程序声明 ~15 个 `sampler2D`（`uBackdrop/uWallpaperSampler/uTabsGlassLayer/uSdfTexSampler/uContinuousSdf/uInnerStrokeMask/uTabContentTex0..7`），**超过 WebGL1 保证的 8 个纹理单元**；未使用的会被编译器消除，但不同驱动的计数策略不同 → 低端 GPU 可能链接失败（**风险 R-05**）
3. **`uTabContentRects[8]`**：shader 循环固定 8 次（`element-utils.ts:393`），JS 侧必须以 `uTabContentRects[0..7]` 命名（`methods-uniforms.ts:34-35`）

---

## 15. 死代码与"编译但不上屏"清单（移植可跳过）

| 类别 | 项 | 证据 |
|---|---|---|
| 整个 program | `RIM_HIGHLIGHT_FRAGMENT_SHADER`、`HIGHLIGHT_STROKE_FRAGMENT_SHADER`、`HIGHLIGHT_COMPOSITE_FRAGMENT_SHADER` | `useProgram(rimHighlightProgram)` 全库 0 命中；`uRm/uHs/uHc` 仅取 location 从未赋值（`methods-uniforms.ts:76-93`） |
| 整个 program | `INNER_SHADOW_FRAGMENT_SHADER` | `uInnerShadow*` 无赋值点 |
| 整个文件 | `renderer/continuous-sdf.ts`、`renderer/stroke-mask.ts`、`shapes/continuous-corners.ts` | 无任何 import（`continuous-curve.ts` + `continuous-mask.ts` 才是活路径） |
| GLSL 函数 | `sdContinuousRoundedRect`（`sdf.ts:57`）、`erfApprox`（`sdf.ts:137`） | 无调用 |
| 死 uniform | `uInsetPx`、`uTabsBackdropSampler`、`uSdfTexSize`、`uContainerCenter`、`uContainerScale`、`uBackdropRect`、`uCornerStyle` | 只声明/赋值，shader 内 0 引用 |
| 死 API | `CatalogResult.stateful`（`catalog/types.ts:98`）、`getGravityAngle()`（`catalog/constants.ts:20`） | 全库无调用 |
| 注释不一致 | `element.ts:590` 写 "25 taps" 实际 16；`sdf.ts:12` 注释说派发到 `sdContinuousCurvature` 实际到 `sampleClipSdf`；`catalog/index.ts:167` 的 "created AFTER the loop" 与实际顺序 165 vs 220 相反 | 逐文件核对 |

---

## 16. 待验证清单（本审计未能确认的点）

| 编号 | 事项 | 原因 |
|---|---|---|
| V-01 | Kotlin 原实现（`AndroidLiquidGlass`）的参数与算法是否与注释一致 | submodule 在 zip 内为空目录 |
| V-02 | `Kyant-shapes` 原实现与 `continuous-curve.ts` 的差异 | 同上 |
| V-03 | iOS Safari 下 `precision highp float` + 15 sampler 的实际链接结果 | 需真机 |
| V-04 | `gl.uniform1f(undefined, v)` 的实际行为（`uUseContinuousSdf` 等未进 `tnNames` 却仍被赋值） | 需运行时验证，见 `methods-render-glass-post-passes-glow.ts:59-72` |
| V-05 | `catalog/` 中各 `build-*.ts` 的业务参数（dp 值）是否与设计稿一致 | 无设计稿，仅注释 |
| V-06 | `worklog.md` 记录的已知限制 | 40 KB 未逐段阅读 |
| V-07 | 上游默认 `dpr` 上限 3 在目标设备上的性能表现 | 需实测 |
