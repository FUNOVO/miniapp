# 03 · 移植方案

> 输入：`01-upstream-audit.md`（上游源码）、`02-vue-audit.md`（目标项目）
> 目标：在**保留 Vue 3 业务架构**的前提下，把上游 Liquid Glass WebGL 的渲染能力移植进 miniapp，实现玻璃对**真实页面内容**的实时折射。
> 硬约束（来自任务）：不迁移 React、不重写 Renderer、原样复用 Shader/Renderer/Shapes/Spring/VelocityTracker/Framebuffer、只重写宿主层、渐进式迁移。

---

## 0. 一句话方案

**把上游 `renderer/` + `shaders/` 作为只读 vendor 代码直接放进 Vue 工程（Vite 原生转译 `.ts`），用一层 ~600 行的 Vue Adapter 替代 `context.tsx` + `context/*`，再把"页面内容"通过新增的 `setWallpaperImage()` 注入渲染器，用 4 个阶段把 DOM 玻璃层逐步替换成 renderer 自绘。**

---

## 1. 复用 / 修改 / 重写 三分法

### 1.1 可以原样复用（零改动，逐字节 vendor）

| 上游路径 | 文件数 | 行数 | 依据 |
|---|---|---|---|
| `src/components/liquid-glass/shaders/` | 12 | 3 252 | 纯 GLSL 字符串 + 纯数学，零 React/DOM import（`01` §13） |
| `src/components/liquid-glass/renderer/*.ts`（除 `index.ts` 首行 `'use client'`） | 43 | 11 600+ | 仅 `'use client'` 字符串；22 个 methods 包通过 `Object.assign` 合并（`index.ts:1153`） |
| `renderer/types.ts` | 1 | 775 | 纯类型（运行时零输出） |
| `renderer/{spring,velocity-tracker,gl-utils,continuous-curve,continuous-mask,inner-shadow-cache,inner-shadow-mask,perf-monitor}.ts` | 8 | ~1 500 | 纯数学/工具 |
| `catalog/helpers-elements.ts`、`helpers-layout.ts`、`constants.ts`、`palettes.ts`、`types.ts` | 5 | ~1 100 | 纯工厂函数 + 常量（`01` §13.1） |

**vendor 判定标准**：文件中不出现 `react` / `next` 的**运行时** import，且不出现 JSX。`'use client'` 作为字符串保留（无副作用）。

### 1.2 必须修改（最小侵入，优先用"外挂"方式，不改上游文件）

| 需要的能力 | 上游现状 | 处理方式 | 侵入度 |
|---|---|---|---|
| **注入非 URL 的纹理源**（页面截图/离屏 canvas/ImageBitmap） | `loadWallpaper(src:string)` 内部 `new Image()`（`methods-wallpaper.ts:29`） | **不改上游**：用与上游完全相同的 `Object.assign(LiquidGlassRenderer.prototype, {...})` 模式在 Adapter 里新增 `setWallpaperImage(source)` | 0（新增文件） |
| **把 DOM 滚动同步给 renderer** | renderer 自持 `scrollY`，`setScrollY` 已公开（`methods-scroll.ts`） | Adapter 监听 `window.scroll` → `renderer.setScrollY(window.scrollY - canvasTop)` | 0 |
| **DPR 上限与画布尺寸** | `resize()` 内 `dpr = min(devicePixelRatio, 3)`，`dpr` 外部可写（`methods-wallpaper.ts:267-280`） | Adapter 在首次 `resize()` 前写 `renderer.dpr` | 0 |
| **CSS 尺寸来源** | 由 React `ResizeObserver` + `getBoundingClientRect()` 驱动（`context.tsx:118-131`） | Adapter 用同款 `ResizeObserver` | 0 |
| **`useSeparableBlur` 字段语义** | 已退化为 no-op，真正判据是 `shouldUseSeparableBlur()`（`methods-render-glass-backdrop.ts:37-65`） | 不在配置里使用该字段 | 0 |
| **`catalog` 的 `MutableRefObject` 类型** | `React.MutableRefObject<T\|null>`（11 处） | 只在需要复用 catalog 时改为 `{current:T\|null}`；P1/P2 阶段不引入 catalog | 低 |
| **TS 文件在 JS 工程中被 import** | — | Vite/esbuild 原生支持（`02` §8）；**不引入 tsconfig、不加类型检查** | 0 |

> **原则：上游代码保持逐字节不变**，所有新增能力用"原型外挂 + Adapter 组合"实现。这样上游更新时可以整体覆盖 `vendor/`，冲突面为零。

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
│   │   ├── vendor/                         # ← 上游原样（只读，勿手改）
│   │   │   ├── LICENSE                     # AGPL-3.0（必须保留）
│   │   │   ├── shaders/                    # 12 个文件
│   │   │   ├── renderer/                   # 44 个文件
│   │   │   └── VENDOR.md                   # 来源 commit / 同步方法 / 改动记录
│   │   ├── adapter/
│   │   │   ├── render-context.js           # 单例 + provide/inject 键
│   │   │   ├── use-liquid-glass-canvas.js  # 生命周期（init/resize/dispose）
│   │   │   ├── use-glass-elements.js       # 注册表 → setElements
│   │   │   ├── glass-pointer.js            # 指针手势（移植 pointer-handlers）
│   │   │   ├── glass-prototype.js          # 原型外挂：setWallpaperImage 等
│   │   │   └── scene-texture.js            # 页面内容 → 纹理（见 §5）
│   │   ├── presets/
│   │   │   ├── tabbar.js                   # 底栏几何/参数（抄 build-bottom-tabs 常量）
│   │   │   └── card.js                     # 卡片/浮层通用参数
│   │   └── components/
│   │       ├── LiquidGlassSurface.vue      # <canvas> 容器（可选 overlay 槽）
│   │       └── LiquidGlassTabBar.vue       # 阶段 P1 产物
│   ├── components/ …                       # 现有组件不动
│   └── views/ …                            # 现有页面逐步接入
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
| 壁纸加载 | `renderer.loadWallpaper(src).then(...)` + `onReady` | 同款 + `setWallpaperImage()` 分支 | 新增纹理源 |
| 元素列表推送 | `useEffect(()=>{ r.setElements(elements) },[elements])`（`context.tsx:262`） | `watch(() => elements, ...)`，`deep:false`（依赖数组引用替换） | **必须换新数组引用**，否则 `setButtons` 的 diff 不触发 |
| 内容高度 | `setContentHeight`（`context.tsx:267`） | 同款 | 仅自管滚动时需要 |
| 滚动重置 | `setScrollY(0)`（`context.tsx:274`） | `onBeforeRouteLeave` 或 `watch(route)` | 无 |
| toggle 目标 | `toggleTargets` effect（`context.tsx:283`） | `watch(targets)`，跳过 `draggingGroups` | 需移植 `draggingGroups`（或 P1 不用 toggle） |
| tab 目标 | `tabTargets` effect（`context.tsx:294`） | `watch` → `setTabSelected` | P1 必需 |
| 指针手势 | `useGestureHandlers`（512 行） | `glassPointer.js`：`pointerdown/move/up/cancel/leave` 事件委托到 canvas | 去掉 React 事件对象，直接读 `clientX/clientY` |
| prop 同步 | 11 个 `useEffect` | 1 个 `watchEffect` + 11 个 `watch` | 无 |
| 调试覆盖层 | 6 个组件 + rAF 循环 | **不移植**；需要时单独做 | 无 |

### 3.1 生命周期契约（Vue 侧必须先满足的 8 条）

1. `canvas` 与 `container` 必须在 `onMounted` 后可见（有非零尺寸），否则 `resize(0,0)` 会创建 0×0 FBO
2. `renderer.dpr` 必须在**首次** `resize()` 前赋值（`resize` 只在 `dpr<=0` 时写默认值，`methods-wallpaper.ts:271-276`）
3. `blurDownsample` / `blurTapCap` 必须在**首次** `resize()` 前赋值（FBO 尺寸在 `resizeFBOs` 里确定）
4. `setElements` 后必须立刻 `setInteractiveValue`（`setButtons` 把 `interactiveValue` 初始化为 0，`methods-elements.ts:175`）
5. 元素 `id` 必须**跨帧稳定**（`buttonStates` / `elFboCache` / `fgTextures` 都以 id 为键）
6. 删除元素 = 从数组移除（渲染器会清 `buttonStates`/`fgTextures`/`elFboCache`），**不要**保留 id 复用给不同元素
7. `unmount` 必须调用 `dispose()`（156 行，释放约 20 类 FBO/program/texture）
8. 同一页面只允许**一个** `LiquidGlassSurface`（单 canvas 模型，`01` §0）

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

### 5.1 事实约束

- 上游 renderer **没有任何 DOM 捕获能力**：`grep` 全目录没有 `html2canvas` / `foreignObject` / `toDataURL`，`loadWallpaper()` 只接受 URL（`methods-wallpaper.ts:29-64`）
- canvas 模型是"自绘一切"（`index.ts:64-69` 注释）：壁纸、玻璃、文字、图标都在 canvas 里
- 因此"真实页面折射"= **把页面像素喂给 renderer**，这是**新增能力**，不是复用

### 5.2 四种可选纹理源（按保真度/成本排序）

| 方案 | 实现 | 保真度 | 成本 | 适用阶段 |
|---|---|---|---|---|
| **T1 路由级快照** | 进入页面时用 `html2canvas`/`modern-screenshot` 截 `.app-shell` → `canvas` → `setWallpaperImage()` | 高（含渐变、图片、文字） | 一次性 15–80 ms；滚动时背景是"冻结图"，不随滚动 | P0 验证折射链路 |
| **T2 背景自绘** | 用 renderer 的 `plain-rect` / `progressive-blur` / 渐变纹理自绘页面背景层 | 中高（可控） | 零截图成本，帧率最好 | P2+ 目标形态 |
| **T3 壁纸化** | 把页面背景（hero 渐变/图片）**离屏 Canvas2D 画一次** → `setWallpaperImage()`；上游 `independentBackdrop` 路径直接采样它 | 中（只含背景，不含 DOM 卡片） | 极低（<5 ms 一次） | **P1 首选** |
| **T4 实时 DOM 捕获** | 每帧截图 | 最高 | 不可行（460×900 截图 10–30 ms/帧，且无法触发重排同步） | 排除 |

> **结论**：不存在"每帧真实 DOM 折射"的可行实现。行业做法都是 T1/T2/T3 组合。本文档推荐 **T3 → T2** 的演进路线，T1 仅用于 P0 一次性验证"折射确实在采样我给的像素"。

### 5.3 注入 API（Adapter 侧新增，不改上游）

```js
// adapter/glass-prototype.js
import { LiquidGlassRenderer } from '../vendor/renderer/index.ts'

// 复用上游已有的合并手法（index.ts:1153 的 Object.assign 同款）
Object.assign(LiquidGlassRenderer.prototype, {
  /** 接受 CanvasImageSource（HTMLCanvasElement / ImageBitmap / HTMLImageElement） */
  setWallpaperImage(source) {
    const gl = this.gl
    if (this.wallpaperTexture) gl.deleteTexture(this.wallpaperTexture)
    const tex = gl.createTexture()
    gl.bindTexture(gl.TEXTURE_2D, tex)
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    this.wallpaperTexture = tex
    this.wallpaperSize = [source.width || source.naturalWidth || 1, source.height || source.naturalHeight || 1]
    this.wallpaperReady = true
    this.clearBackdropBlurCache()
    this.wallpaperVersion++
    this.markAllDirty()
    this.requestRender()
  },
})
```

> 与上游 `loadWallpaper()`（`methods-wallpaper.ts:29-64`）**逐行同构**，只是省掉 `new Image()` 加载与 mipmap 分支（非 POT 场景）。

### 5.4 如何逐步减少 DOM 截图依赖（分阶段路线）

| 阶段 | 纹理来源 | DOM 角色 | 截图频率 |
|---|---|---|---|
| P0 | T1 一次性截图（临时装 `modern-screenshot`，验证后即卸） | 完整 DOM | 每路由 1 次 |
| P1 | T3 离屏 Canvas2D 画渐变（`createLinearGradient` + 圆角） | 完整 DOM，玻璃只覆盖固定层 | **0 次截图** |
| P2 | T3 + 局部 T2（卡片背景 `plain-rect` 自绘） | 文字/输入仍在 DOM，叠在 canvas 之上 | 0 |
| P3 | T2 为主（hero、卡片、列表背景自绘） | 只剩交互控件与语义标签 | 0 |
| P4（可选） | 全 T2 | DOM 仅承载 a11y/表单 | 0 |

**减少截图依赖的两个具体动作**：
1. 把页面里的"大面积视觉"（hero 渐变、卡片底色、分隔线）从 CSS 迁到 renderer 的 `plain-rect` / `progressive-blur`（这两个 kind 的上游实现不依赖任何 DOM，`methods-render-nonglass-plain-rect.ts`）
2. 把 `backdrop-filter` 的 7 处（`02` §9.1）逐个换成玻璃元素；每换一处就删一段 CSS，形成"可回滚"的清单

---

## 6. 让多个玻璃元素共用 Renderer

上游模型天然支持：**一个 canvas + 一个数组 + 数组顺序即 z 序**（`01` §8）。

### 6.1 单例作用域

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
| TabBar 玻璃 | `z-index: 100`（与 `.tabbar` 同层，canvas 元素自身 `pointer-events:none`，DOM 底栏透明化后叠在其上） | 保持弹窗/Toast 仍在玻璃之上 |
| 卡片玻璃 | `z-index: 1`（页面内，用**每页一个 canvas** 或一个 canvas + 高 z-index 但元素只在页面范围内） | 避免与固定层冲突 |
| 弹窗玻璃 | `z-index: 155`（sheet 150 之上、dialog 160 之下按需） | 弹窗玻璃需压住底层玻璃 |

> **结论**：P1 阶段用"**单 canvas + 固定层玻璃**"最稳；P2 引入页面内卡片玻璃时，要么给每页一个 canvas（独立 renderer，成本是重建 19 program ≈ 30–60 ms，可接受），要么把单 canvas 提到 `position:fixed` 并把页面滚动同步给 `setScrollY`（复杂但统一）。

### 6.3 多元素共用的三条纪律

1. **id 全局唯一**：不同页面的元素加 scope 前缀（`home.hero-card`、`checkin.result`）
2. **groupId 全局唯一**：`toggleStates` 以 groupId 为键且**永不清除**（`01` §7），复用了 `'tabs3'` 这类名字会串状态
3. **单帧内元素数控制在 ~30 以内**：上游 `CULL_MARGIN=120` + 逐元素 ping-pong blit，元素越多全屏拷贝越多；`perfMonitor` 可直接观测

---

## 7. 渐进式迁移阶段

### P0 · 环境与链路验证（0.5–1 天）

| 步骤 | 内容 | 验收 |
|---|---|---|
| 1 | 复制 `vendor/`（renderer + shaders + LICENSE + VENDOR.md） | `npm run dev` 不报错 |
| 2 | 新建 `/glass-lab` 临时路由（不在 TabBar 出现），挂 `<LiquidGlassSurface>` | 页面出现 canvas |
| 3 | 用 `presets/card.js` 注册 1 个 `glass-shape`（320×160，radius 24，refraction 12/-24，blur 8） | 看到玻璃卡片且背景有折射 |
| 4 | 用 T1 截图把测试页渐变喂成纹理 | 折射内容 = 页面真实像素（可用"网格图"验证位移方向） |
| 5 | 打印 `gl.getParameter(MAX_TEXTURE_IMAGE_UNITS)` / `MAX_TEXTURE_SIZE` / `perfMonitor` | 记录基线数值 |

**P0 失败判据**：shader 链接失败（sampler 超限）、`GL_INVALID_OPERATION`、WebGL1 不可用 → 立即触发风险 R-05/R-03 的降级决策。

### P1 · 底部导航玻璃化（1–2 天，收益最直观）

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
- 需要新增：`scene-texture.js` 的 T3 实现（把 `.page` 的背景色/渐变画到离屏 canvas）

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
| 新增运行时依赖 | **P1–P3 为 0**（renderer 全部手写，无 three.js/gl-matrix） |
| P0 临时依赖 | `modern-screenshot` 或 `html2canvas`（仅验证用，P1 起删除） |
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
| V-14 | 目标设备 `MAX_TEXTURE_IMAGE_UNITS >= 16` | P0 步骤 5 `gl.getParameter` |
| V-15 | 单 canvas 全屏 + `pointer-events:none` 不影响现有 `router-link`/滚动 | P1 真机 |
| V-16 | fixed canvas 与 `.app-shell` 460px 居中的像素级对齐 | P1 截图比对 |
| V-17 | 离屏 Canvas2D 渐变纹理与 CSS 渐变的色差可接受 | P2 截图比对 |
| V-18 | AGPL-3.0 义务在"内部/校园网服务"场景的适用性 | **需法务/作者确认**，见 `05-risk-list.md` R-01 |
