# 11 · S1-A 全局 Glass Stage 最小可运行骨架 · 实施与验收记录

> 第十轮交付。严格按第十轮任务书仅实施 **S1-A**：建立应用级 Glass Stage 骨架（唯一 `GlassRendererHost` + `GlassStage.vue` + 唯一 Canvas 生命周期 + Context Lost / 失败回退 + 最小调试信息 + 与 Vue 应用基础集成）。
> 基线：`484a1e4`；验证记录见 `migration-docs/qa/s1-a-tests.txt`。
> **未实施**：元素注册表、register/update/unregister、Scene 合并、页面背景/卡片迁移、业务玻璃接入、滚动同步、setContentHeight、缓存协调机制、TabBar 迁移、Shader/Renderer 修改、P1-2 修改。S1-B / S1-C / S2 均未开始。

---

## 0. 结论摘要

| 项 | 结果 |
|---|---|
| 新增文件 | `src/liquid-glass/host/GlassRendererHost.js`、`src/liquid-glass/components/GlassStage.vue` |
| 修改文件 | `src/App.vue`（+7 行：全局挂载 `GlassStage` + 构建开关 `VITE_GLASS_STAGE`） |
| 未修改 | `TabBar.vue`、`GlassTabBarCanvas.vue`、`use-glass-tabbar.js`、`adapter/*`、`vendor/*`、`main.css`、所有业务视图/组件 |
| 全局 Stage 唯一性 | Stage 自身：1 Canvas / 1 WebGL Context / 1 Renderer / 1 Host，路由切换不重建不销毁 |
| 过渡期整页事实 | P1-2 旧底栏小 Canvas 保持原样，因此 `/book`、`/`、`/mine` 同时存在 **2 个 Canvas / 2 个 Renderer**（Stage + 旧底栏）；`/login` 等 hideTab 路由只有 Stage 1 个。属于 10 号文档 §8.1 的 F4-C 过渡，D1 最终单 Canvas 目标不变，退出条件为 S3 迁移底栏 |
| 失败回退 | `getContext=null`、Renderer 构造抛错、Context Lost 均进入明确 failed/context-lost 状态，移除自身 Canvas、释放自身资源、不自动恢复；页面与旧底栏可用 |
| 构建 | `npm run build` 通过（134 modules，JS 462.52 kB / gzip 142.17 kB）；`VITE_GLASS_STAGE=0` 构建通过且 bundle 中无 Stage 代码 |
| 验收 | A–F 全部完成，证据见 `qa/s1-a-tests.txt`；未验证项（真机/ iOS / 键盘地址栏等）明确保留 |

---

## 1. 实施前审计（以当前源码为准）

- 分支 `master`，HEAD `484a1e4`，工作区干净；与 `origin/master` 同步，基线一致。
- `src/liquid-glass/` 现状：`adapter/`（`renderer-host.js`、`use-glass-tabbar.js`、`p0-elements.js`、`test-pattern.js`）、`components/`（`GlassLabCanvas.vue`、`GlassTabBarCanvas.vue`）、`vendor/`。无 `host/`、`stage/` 目录，无 `GlassStage` 文件。
- 现有 Renderer 初始化路径（源码检索）：
  1. `adapter/renderer-host.js:createRendererHost` — 被 `use-glass-tabbar.js`（P1-2 底栏）与 `GlassLabCanvas.vue`（P0 实验页 `/liquid-glass-lab`，hideTab 独立路由）使用；
  2. `views/GlassLabView.vue` 仅 import `LiquidGlassRenderer` 做静态展示/调试，不直接 `new`；
  3. 无其他 `new LiquidGlassRenderer` / `getContext('webgl')` / 全局 Renderer 初始化路径。
  - 本轮不触碰上述既有路径（旧底栏保持 P1-2 实现；P0 lab 不在普通页面路由，未修改）。
- Renderer 构造异常行为（`vendor/renderer/index.ts:948-1068`）：
  - `canvas.getContext('webgl', {...})` 返回 null → 直接 `throw new Error('WebGL not supported')`，此前无 GL 资源；
  - 取得 context 后依次创建 19 个 program（`createProgram`：compileShader 失败会先删除 shader 再 throw；linkProgram 失败删除 program 再 throw）、`quadBuffer`、`fgCanvas/fgCtx`、`dummyTex` 等；
  - 构造中途抛错时 `new` 不返回实例，调用方拿不到 renderer 引用，无法调用 `renderer.dispose()` → 只能释放 canvas/Context（`WEBGL_lose_context.loseContext()`）回收已创建对象。Host 已据此实现清理（见 §4）。
- `dispose()`（`vendor/renderer/methods-dispose.ts`）：cancel `rafId`/`animRafId` 并置 null，随后删除 texture/framebuffer/program/buffer 等；不处理 canvas/context 本身；对已丢失 context 的 delete 调用不抛错（P1-1 已验证）。
- `resize()`（`methods-wallpaper.ts:319-358`）：若 `renderer.dpr <= 0` 才默认设置（上限 3），因此 Host 必须在首次 `resize()` 前显式设置 `dpr = min(devicePixelRatio, 2)` 与 `blurDownsample = 4`；`canvas` 像素尺寸变化时 `resizeFBOs()` 重建 FBO 并 `requestRender()`（一次 rAF；无 wallpaper/backgroundColor 时 `render()` 早退，空闲 rAF 归 0）。
- `App.vue`：`.app-shell > router-view + TabBar(v-if) + ToastHost`；`.app-shell` 无 transform/filter/z-index（不创建 stacking context），`.glass-stage` fixed 子元素以视口定位、`left:50%; transform:translateX(-50%)` 居中，不被 `overflow-x:hidden` 裁剪。
- 现有 Canvas 层级：旧底栏 `GlassTabBarCanvas` fixed z99、`pointer-events:none`，`TabBar` z100，`HomeView` 公告 z60、`BookBar` z90、弹层 z150/160/200。
- 与 10 号架构文档的差异：文档 §8.1 计划路径为 `src/liquid-glass/stage/glass-renderer-host.js`、`stage/glass-stage.vue`；本轮任务书建议 `src/liquid-glass/host/GlassRendererHost.js`、`src/liquid-glass/components/GlassStage.vue`，采用任务书路径（`components/` 与现有 Vue 组件一致，`host/` 明确唯一 Renderer 归属），并在 §10 追加修订说明。其余审计结论与当前源码一致，无冲突。

---

## 2. 架构实现

```
App.vue (.app-shell)
├── <GlassStage v-if="glassStageEnabled" />     ← App 根挂载一次，全局单例
│     └── .glass-stage (fixed; left:50%; width:min(100vw,460px); height:100dvh; z-index:0; pointer-events:none; visibility:hidden)
│           └── .stage-surface (ref, 100%×100%)
│                 └── <canvas id="glass-stage" class="glass-stage-canvas">   ← Host 创建/移除
│                       └── 唯一 WebGL Context + 唯一 LiquidGlassRenderer（Host 私有字段）
├── <router-view />                             ← 页面 DOM 未改
├── <TabBar v-if="!route.meta.hideTab" />       ← P1-2 旧小 Canvas 未改（过渡期）
└── <ToastHost />
```

### 2.1 文件职责

| 文件 | 状态 | 职责 |
|---|---|---|
| `src/liquid-glass/host/GlassRendererHost.js` | 新增 | 全局 Renderer 唯一管理者：创建/持有唯一 canvas（`#glass-stage`）、创建 WebGL Context/Renderer（构造内部完成）、设置 dpr/blurDownsample、首次 resize、监听 `webglcontextlost` 与 resize、失败清理、幂等 dispose、最小只读 snapshot 调试状态；不包含 Vue 业务/页面逻辑，不向外部暴露 renderer/gl |
| `src/liquid-glass/components/GlassStage.vue` | 新增 | 应用级舞台组件：提供 `.glass-stage` / `.stage-surface` 容器；`onMounted` 创建并 `init()` Host；响应 Host 状态（`status` / `failurePhase` → `data-glass-stage-state` / `data-glass-stage-failure`）；`onBeforeUnmount` 调用 `host.dispose()`；DEV 下发布只读探针 `window.__glassStage`（仅 `snapshot()`/`state`）；管理显示状态（S1-A `visible=false`，`visibility:hidden`） |
| `src/App.vue` | 修改 +7 行 | 在 `.app-shell` 内首位挂载 `<GlassStage />`；新增构建开关 `VITE_GLASS_STAGE !== '0'`（设为 `0` 可完全禁用 Stage 回滚） |

### 2.2 与 10 号文档的决策对应

- D1 目标不变；本阶段使用 §8.1 允许的 F4-C 过渡：旧底栏小 Canvas 保留、Stage 独立初始化，不迁移任何页面内容。
- 不启用全屏视觉输出：Stage 默认隐藏（`visibility:hidden`），页面 DOM 层级、背景、滚动模型均未改；因此不触发 F4-B/F-4 遮挡问题，也不改变 `.app-shell` 布局。
- 未实现注册表 / scene / 滚动 / 缓存协调入口（任务书 §八明确禁止提前实现），仅保留 S1-B/S1-C 所需的最小 Host 生命周期基础。
- 未创建 `window.__glassRenderer` 或任何业务调用接口；仅 DEV 探针 `window.__glassStage`，返回纯对象快照。

---

## 3. GlassRendererHost 设计

### 3.1 内部状态（全部为 JS 私有字段 `#s` / `#options`）

| 内部字段 | 含义 |
|---|---|
| `renderer` | 唯一 `LiquidGlassRenderer` 实例（私有，外部不可见） |
| `canvas` | Host 创建的 `#glass-stage` canvas（私有） |
| `initialized` | 初始化完成且可用 |
| `failed` | 初始化或运行期进入失败状态 |
| `disposed` | 已被 `dispose()` 销毁 |
| `contextLost` | 收到 `webglcontextlost` |
| `status` | `'idle' \| 'initializing' \| 'ready' \| 'failed' \| 'context-lost' \| 'disposed'` |
| `failurePhase` / `failureMessage` | 失败阶段（`surface`/`canvas`/`renderer`/`configure`/`resize`/`listeners`/`context-lost`）与错误信息 |
| `dpr` / `blurDownsample` / `cssW` / `cssH` / `canvasPixelW/H` / `fboW/H` | 配置与尺寸快照 |
| `glInfo` / `programs` | 初始化时读取的 WebGL 信息与 19 Program 校验结果（纯值） |
| `resizeObserver` / `windowResizeHandler` / `contextLostHandler` | Host 自己创建的监听/观察者，teardown 时移除 |
| `counters` | `initAttempts`、`canvasCreated/Removed`、`rendererCreateAttempts/Created/CreateFailures`、`rendererDisposeCalls/Disposed/DisposeErrors`、`rendererResizeCalls`、`contextLostEvents`、`contextDropRequests`、`failures`、`disposeCalls`、`repeatedDisposeNoops` |
| `lastDispose` | `{ok, rafIdAfter, animRafIdAfter}` 或错误信息 |

### 3.2 公开接口（无任何 renderer/gl/context 引用）

```js
new GlassRendererHost({ surface, maxDpr = 2, blurDownsample = 4, onStateChange })
host.init()                 // -> boolean（永不向外抛异常）
host.resize(width?, height?) // 统一 resize 入口；无参时重新测量 stage surface；尺寸/DPR 未变不重复调用 renderer.resize
host.dispose()              // 幂等；返回只读 snapshot
host.snapshot()             // 纯对象调试快照
```

- `onStateChange(snapshot)` 接收纯对象快照；回调自身抛错被捕获，不影响 Host 生命周期。
- 不提供 `register/update/unregister`、`setScene`、`syncScroll`、`commit`、`invalidateSceneCache`、`reinit` 等 S1-B/S1-C 接口（未提前实现）。
- `dpr = clamp(devicePixelRatio, 1, maxDpr=2)`；`blurDownsample = 4`；在首次 `renderer.resize()` 之前赋值，并在 window resize 时若 DPR 变化则先更新 `renderer.dpr` 再 `resize`。
- Host 统一监听 stage surface 的 `ResizeObserver` 与 `window.resize`，自行测量 `getBoundingClientRect()`（退化到 `clientWidth/clientHeight`）。

---

## 4. 初始化调用链

```
App 挂载
└─ GlassStage setup (visible=false, status='idle')
   └─ onMounted
      ├─ host = new GlassRendererHost({ surface: surfaceRef.value, maxDpr: 2, blurDownsample: 4, onStateChange })
      └─ host.init()
         ├─ status='initializing'; notify Stage
         ├─ phase 'canvas'    : 校验 surface；document.createElement('canvas')；id='glass-stage'；
         │                      class='glass-stage-canvas'；aria-hidden；inline display/width/height/pointer-events>
         │                      surface.appendChild(canvas)；canvasCreated++
         ├─ phase 'renderer'  : rendererCreateAttempts++；new LiquidGlassRenderer(canvas)
         │                        ├─ 内部 canvas.getContext('webgl', {...}) → 无则 throw 'WebGL not supported'
         │                        └─ 内部创建 19 programs / quadBuffer / fgCanvas / dummyTex
         │                      失败：rendererCreateFailures++，throw（由 init catch → #fail）
         │                      成功：保存 renderer/glRef，rendererCreated++；校验 gl 存在且未 lost
         │                      绑定 canvas.addEventListener('webglcontextlost', handler, false)
         ├─ phase 'configure' : 读取 glInfo / programs(19)；
         │                      renderer.dpr = clamp(devicePixelRatio,1,2)；
         │                      renderer.blurDownsample = 4（均在首次 resize 前）
         ├─ phase 'resize'    : 测量 surface rect（无效尺寸则 throw）；rendererResizeCalls++；
         │                      renderer.resize(cssW, cssH) → 设置 canvas 像素尺寸/viewport/resizeFBOs/
         │                      markAllDirty/requestRender（首帧 rAF，无背景时 render 早退）
         ├─ phase 'listeners' : ResizeObserver(surface) + window resize 监听
         ├─ initialized=true; readyAt=performance.now(); status='ready'
         └─ notify Stage → status='ready'，data-glass-stage-state='ready'，DEV 日志

GlassStage onMounted 随后发布 DEV 只读探针 window.__glassStage = { snapshot(), state }
```

任何阶段 `throw` 都会被 `init()` 捕获并转交 `#fail(phase, err)`（见 §7），`init()` 返回 `false`，不会向 Vue 抛出。

---

## 5. 销毁调用链

```
应用卸载 / GlassStage onBeforeUnmount
└─ host.dispose()
   ├─ disposeCalls++
   ├─ 若已 disposed：repeatedDisposeNoops++，直接返回 snapshot（幂等、不重复释放）
   ├─ disposed=true; initialized=false; status='disposed'
   ├─ #teardown()
   │  ├─ 1. 断开 ResizeObserver；移除 window resize；移除 canvas webglcontextlost 监听
   │  ├─ 2. renderer.dispose()（内部 cancel rafId/animRafId 并删除全部 GL 资源）
   │  │     记录 rendererDisposeCalls/Disposed/Errors 与 lastDispose{rafIdAfter, animRafIdAfter}；置 renderer=null
   │  ├─ 3. #releaseContext()：使用内部 glRef（构造中途失败时退化为 canvas.getContext('webgl')）
   │  │     若 context 未丢失则 getExtension('WEBGL_lose_context').loseContext()，contextDropRequests++
   │  │     并清空 glRef
   │  └─ 4. 仅移除自己的 canvas（parentNode.removeChild），canvasRemoved++，canvas=null
   └─ 返回 snapshot（不回调 onStateChange，避免卸载期间更新已卸载组件）
之后 Stage 删除 window.__glassStage、置 host=null
```

- 不查询、不修改、不销毁任何其他 canvas / 组件资源（P1-2 旧底栏由 `use-glass-tabbar.js` 自己的 `onBeforeUnmount` 清理，互不感知）。
- 重复 `dispose()` 实测：第 2/3 次无异常，`rendererDisposed`、`canvasRemoved`、`contextDropRequests` 均不重复增长；`dispose` 后 `init()` 返回 `false`。

---

## 6. Context Lost 处理

- Host 在 canvas 创建后、配置阶段前绑定 `webglcontextlost`（`addEventListener(type, handler, false)`）。
- 事件触发时：
  1. `event.preventDefault()`（按 10 号文档 §4.2；实测后续监听器可见 `defaultPrevented === true`）；
  2. 若已 disposed/failed 则忽略；否则 `contextLost=true`、`contextLostEvents++`；
  3. 进入 `#fail('context-lost', Error('WebGL context lost'))`：`failed=true`、`initialized=false`、`status='context-lost'`；
  4. teardown：移除 Host 监听 → `renderer.dispose()`（先 cancel 内部 rAF，context lost 下 delete* 安全）→ 因 context 已丢失跳过 `loseContext` 请求 → 移除 canvas → 清空 renderer/canvas 引用；
  5. 回调 Stage → `data-glass-stage-state="context-lost"`、`data-glass-stage-failure="context-lost"`，Stage 不显示任何视觉；
  6. 此后 Host 不再调用任何 renderer API；缩放/路由不重建不重试。
- **不实现自动恢复/重建**（本轮明确要求）。后续若需恢复由后续阶段设计显式 reinit 流程。

---

## 7. 失败回退流程

| 失败阶段 | 触发示例 | 已创建资源 | 清理动作 | 结果 |
|---|---|---|---|---|
| `surface` | 容器缺失 / 非浏览器 | 无 | 无 | failed，无 DOM 残留 |
| `canvas` | `createElement/appendChild` 抛错 | 部分 DOM | 尝试移除 canvas | failed |
| `renderer` | `getContext('webgl')=null` → 构造 throw 'WebGL not supported' | 无 context / 已移除 canvas | 移除 canvas；releaseContext 尝试取回上下文（null 则无操作） | failed，`rendererCreated=0`，无残留 canvas |
| `renderer` | 构造中途 shader/program 抛错 | context + 部分 GL 对象，但无 renderer 引用 | 移除 canvas；`canvas.getContext('webgl')` 取回同一 context 并 `loseContext()` 回收未引用对象（`contextDropRequests=1`） | failed，无 renderer 引用，无残留 canvas |
| `configure` / `resize` / `listeners` | 读取 GL 信息、尺寸无效、resize 抛错 | canvas + renderer | teardown：移除已绑监听 → renderer.dispose() → loseContext → 移除 canvas | failed，资源释放 |
| 运行期 `resize` 抛错 | ResizeObserver/window resize 中 `renderer.resize` 抛错 | canvas + renderer | `#fail('resize')` 同上 teardown | failed/context-lost，Host 停止工作 |
| Context Lost | `WEBGL_lose_context.loseContext()` / 驱动丢失 | canvas + renderer | 见 §6 | context-lost |

- 失败均通过 `onStateChange` 通知 Stage；Stage 只更新状态属性，不抛出、不影响兄弟组件。
- 每次失败回调前先完成清理，保证 Stage 收到 failed/context-lost 时 DOM 中已无失效 canvas、Host 内已无 renderer 引用。
- 实测：
  - 仅 Stage `getContext=null`（`qaFail=stagewebgl`）：Stage failed，旧底栏仍正常玻璃（canvas z99、glass 模式、路由联动），页面正常；
  - 仅 Stage 构造中途抛错（`qaFail=rendererstage`）：Stage failed 且 `loseContextCalls=1`，旧底栏仍正常；
  - 全局 `getContext=null`：Stage failed，旧底栏按既有 P1-1 逻辑回退 DOM 底栏，页面与路由正常；
  - Context Lost：Stage context-lost、canvas 移除、无新增 draw、无新 rAF、旧底栏与路由点击正常。

---

## 8. 资源统计

### 8.1 Host 内置统计（`snapshot().stats`）

- 正常加载后：`initAttempts=1`、`rendererCreateAttempts=1`、`rendererCreated=1`、`rendererCreateFailures=0`、`rendererDisposed=0`、`canvasCreated=1`、`canvasRemoved=0`、`rendererResizeCalls=1`、`failures=0`、`contextLostEvents=0`、`disposeCalls=0`。
- 经一次 resize + DPR 验证后：`rendererResizeCalls=4`。
- 失败场景数值见 `qa/s1-a-tests.txt` §C。
- 空闲：Stage live `needsRedraw=false, rafId=null, animRafId=null`；900ms 内 rAF 增量 0；旧底栏静止时 `rafId/animRafId=null`。

### 8.2 测试注入统计（仅测试脚本，不写入仓库）

| 指标 | 正常首次加载 | 正常卸载后 | 说明 |
|---|---|---|---|
| Stage Renderer 创建 | 1 | （累计 1） | 全程不重建 |
| Stage Renderer dispose | 0 | 1 | `lastDispose.ok=true, rafIdAfter=null, animRafIdAfter=null` |
| 旧底栏 Renderer（P1-2） | 1（随 TabBar 挂载） | 0（随 TabBar 卸载 dispose） | 未修改，hideTab 往返会新建/销毁 |
| 整页 Canvas 数 | 2（Stage + 旧底栏）；/login 为 1 | 0 | 过渡期 F4-C |
| 整页 WebGL Context（活动） | 2（Stage 1 + 旧底栏 1）；/login 为 1 | 0 | 路由测试累计 getContext 成功返回 4（旧底栏挂载 3 次 + Stage 1 次） |
| GL 对象平衡（正常卸载） | — | texture 42/42、framebuffer 36/36、program 39/39、buffer 2/2 | 净差 0；39 = Stage 19 + 旧底栏 19 + 懒创建 kawase 1 |
| rAF（空闲 900ms） | 0 | 0 | 无 Host 自建动画循环 |

- 关键资源创建/销毁统计通过测试时包装 GL 方法获得（`Page.addScriptToEvaluateOnNewDocument`，测试后移除）；未为统计修改 Renderer 核心、未新增 vendor patch。
- `snapshot().programs` 由 Host 初始化时校验 19 个 program 存在且 `LINK_STATUS` 为真（19/19 linked）。
- FBO 数量/显存估算未在本轮实现（S1-B/后续监控项），仅记录 resize 后 `fboSize` 与 canvas 像素尺寸。

---

## 9. 验收证据（对应任务书第九节）

完整原始数值见 `migration-docs/qa/s1-a-tests.txt`；摘要：

- **A 生命周期**：首次加载 1 个 Stage Renderer；6 次路由切换 `#/ → #/book → #/login → #/ → #/book → #/login → #/` 中 `initAttempts=1 / rendererCreated=1 / rendererDisposed=0 / sameProbe=true`，`/login` 时旧底栏卸载而 Stage 仍 ready；应用 `unmount()` 后 `canvas=0`、探针清除、GL 计数平衡、监听全部移除；独立 Host 测试重复 dispose 无异常、不重复释放、dispose 后 init=false。
- **B Canvas**：桌面 1280×756 下 Stage rect `[410,0,460,756]`（fixed、居中、z0、pointer-events:none、visibility:hidden），canvas/FBO 像素 460×756；窄屏 390×844 下 `[0,0,390,844]`；DPR=2 时像素/FBO 780×1688，DPR=3 被截到 2；旧底栏 canvas 仍为 z99 `[410,674.5,460,81.5]`，nav z100 glass 模式正常；点击底栏跳转正常。
- **C 异常处理**：`stagewebgl`（Stage failed，旧底栏仍玻璃且可路由）、`rendererstage`（Stage failed + 释放构造中途 context 1 次，旧底栏正常）、Context Lost（`defaultPrevented=true`、context-lost、canvas 移除、无新增 draw/rAF、旧底栏可路由）、全局 `webgl`（Stage failed + 旧底栏 DOM 回退）均已验证，页面与路由不受影响。
- **D 资源**：见 §8 与 QA 文件。
- **E 构建**：`npm run build` 成功（134 modules；JS 462.52 kB / gzip 142.17 kB）；`VITE_GLASS_STAGE=0 npm run build` 成功且产物中 `glass-stage` / `__glassStage` 出现次数为 0。
- **F 回归**：`/home`、`/book`、`/mine`、`/login` 页面与 P1-2 底栏（玻璃 canvas、路由联动 fraction/target、hideTab 卸载）均正常；`/mine` 使用本地测试 token 验证（后端未启动 500 不影响布局），测试后已清除。

---

## 10. 与 10 号架构文档的差异 / 修订说明

1. **目录/文件名**：10 号 §8.1 计划 `src/liquid-glass/stage/glass-renderer-host.js`、`stage/glass-stage.vue`；本轮按任务书采用 `src/liquid-glass/host/GlassRendererHost.js` 与 `src/liquid-glass/components/GlassStage.vue`。原因：`components/` 已承载玻璃 Vue 组件；独立 `host/` 表达唯一 Renderer 归属；无 `stage/` 需要。架构职责不变。
2. **S1 拆分**：本轮只授权 S1-A；10 号 §8.1/§15 中属于 S1 但未在 S1-A 授权范围内的项（元素注册表、register/update/unregister 与同 tick 合并、Scene 管理、原生滚动同步、setContentHeight、缓存协调入口、显式 reinit、完整性能/显存监控）均未实现，留待 S1-B/S1-C 评审实施。
3. **初始化时机（Q9）**：任务书验收 A 要求“首次进入应用只创建一个全局 Renderer / 在现有应用中启动一个全局 Glass Stage”，本轮采用 App 挂载即 `onMounted` 初始化（eager）；Q9“懒创建”仍保持待确认，若评审改为懒创建需在 S1-B 设计 owner 触发机制。
4. **Stage 可见性**：S1-A 不迁移页面内容且 canvas 为 `alpha:false` 不透明，为避免遮挡现有页面或改变视觉，Stage 默认 `visible=false`（`visibility:hidden`）；`.glass-stage--visible` 类与 `visible` ref 已预留但本轮不开启。开启条件：S2 页面表面进入 Scene 并与 page-layer z1 层级调整一起评审（10 号 §6.2/§6.4）。
5. **DPR 更新**：Host 在 `window.resize` / `ResizeObserver` 触发时读取 `devicePixelRatio` 并更新（上限 2）。纯 DPR 变化（如跨屏/缩放且未触发 resize 事件）未单独监听 `matchMedia`；`Emulation.setDeviceMetricsOverride` 仅改 DPR 时需派发 resize 事件才更新。真机 DPR 策略仍属 Q6/Q7，未写死更多逻辑。
6. **调试探针**：10 号 §4.3 规划的 `window.__glassStage`（inspect/registry/帧计数）本轮只实现最小只读 `snapshot()` 与 `state`；未包含 registry（未实现）与帧计数；仍仅在 DEV 下存在，不作为业务接口，且不暴露 renderer/context。
7. **过渡期双 Canvas**：10 号 §8.1 允许旧底栏小 Canvas 暂存；本轮按任务书未修改 P1-2，故整页在非 hideTab 路由有 2 个 canvas/renderer（Stage + 旧底栏），在验收与文档中已明确标注；退出条件仍为 S3 将底栏迁入 Stage 并移除旧 canvas。

---

## 11. 已知限制

- **无业务视觉输出**：S1-A 不加载 wallpaper、不设置 backgroundColor、不注册 elements；Renderer 初始化/resize 后 `render()` 因无背景早退（仅首次 requestRender 的 rAF），未验证完整绘制帧；完整渲染已由 P0/P1 与后续 S2/S3 覆盖。Stage canvas 默认隐藏。
- **未接入页面层级**：`.page-layer`（z1）未创建/未包裹 router-view；Stage 在未隐藏状态下的层级遮挡关系留待 S2 与 F4-B 迁移一起验证。
- **DPR 实时变化**：仅随 resize 事件更新；未接 `matchMedia('(resolution)')`，真机跨屏/缩放行为未测（Q6）。
- **尺寸环境事件**：未处理 `visualViewport`、键盘、地址栏开合防抖、safe-area/横屏（Q4/Q7），当前仅 stage surface 尺寸/窗口 resize 触发 `renderer.resize`。
- **Context Lost 后不恢复**：进入 context-lost 即销毁自身 renderer/canvas，需整页重载或后续阶段的显式 reinit 设计；不自动重试。
- **旧底栏独立 renderer**：P1-2 旧实现保持不变，hideTab 往返会新建/销毁旧底栏 renderer（既有行为）；Stage 不受影响，最终单 Canvas 由 S3 完成。
- **平台验证**：仅 Chromium（ANGLE/NVIDIA）桌面与模拟移动尺寸/DPR；iOS Safari、真机触摸、真实移动 GPU/内存未验证。
- **错误注入方式**：异常场景通过测试脚本注入（`getContext=null`、`LINK_STATUS` false），未写入仓库代码；真实驱动上下文丢失/显存压力未测。
- **Stage 初始化耗时**：桌面首次约 100–116ms（含 19 program 编译与 FBO 创建）；冷启动/低端机耗时未基准化，eager 初始化开销待 Q9 评审。

---

## 12. 尚未实现的 S1-B / S1-C 项目（明确未开始）

按 10 号文档 §8.1 / §15 与任务书 §八，本轮**未**实现、未创建、未修改：

- 元素注册表与 `register(ownerId, {layer, elements, groupIds})` / `update` / `unregister`、同 tick 合并、ID/groupId 冲突检测、layer 排序；
- Scene 管理与 `scene-controller`（页面底色/hero/卡片/TopBar/BookBar 表面迁移到 Scene；F4-B 实施）；
- 原生 window 滚动同步（`setScrollY` / `setContentHeight` / clamp 校验 / passive+rAF 合并）；
- 缓存协调入口 / `clearBackdropBlurCache` 策略 / R-26 复现与验证；
- TabBar 迁移、TabBarAdapter、移除旧底栏 Canvas、D4 toggle 清理最小接口（含任何 vendor patch）；
- 业务玻璃元素接入、`independentBackdrop:false` 切换、文字/图标 Canvas 化（S4）；
- 显式 reinit / Context 恢复重建、完整 perf/显存监控（FBO 数量/显存估算/首帧耗时基线扩展）；
- 任何 S2/S3/S4/P2 工作；未修改 Shader / Renderer 核心 / P1-2 文件；未删除旧底栏 Canvas。

**本轮到此停止，等待人工审查；不自动进入 S1-B、S1-C 或 S2。**
