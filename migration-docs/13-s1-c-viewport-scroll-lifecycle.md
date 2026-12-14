# 13 · S1-C 全局 Glass Stage 视口、滚动与生命周期协调 · 实施与验收记录

> 第十二轮交付。在 S1-A（Host/Stage 骨架，`d288e82`）与 S1-B（元素注册表，`855435b`）基础上，完成 S1-C：Stage 视口/DPR/resize 协调、原生 window 滚动与内容高度同步、Vue 全局服务注入、注册表数据所有权、缓存边界与 R-26 双玻璃复现、失败/Context Lost 安全回退。
> 验收记录：`migration-docs/qa/s1-c-tests.txt`。
> **未实施/禁止**：TabBar 迁移、删除旧底栏 Canvas、页面背景/卡片/面板迁移、S2/S3、Shader 修改、新增渲染引擎、大规模 vendor 重构、改变现有 Vue 页面布局。

---

## 0. 结论摘要

| 项 | 结果 |
|---|---|
| 修改文件 | `src/liquid-glass/host/GlassRendererHost.js`、`src/liquid-glass/host/GlassElementRegistry.js`、`src/liquid-glass/components/GlassStage.vue`、`src/App.vue` |
| 新增文件 | `src/liquid-glass/host/glass-stage-service.js`、`migration-docs/13-s1-c-viewport-scroll-lifecycle.md`、`migration-docs/qa/s1-c-tests.txt` |
| 文档追加 | `10-p1-3-global-glass-stage-architecture.md`、`05-risk-list.md`（均只追加修订，不删历史） |
| vendor | **本轮未新增补丁**；保持 S2/S8/S1-B 三个已登记补丁；未改 Shader/渲染参数 |
| 视口/DPR | 100ms 尾部防抖；DPR 上限 2 且首次 resize 前配置；`matchMedia('(resolution: Xdppx)')` 监听 DPR 变化；visualViewport 只触发 Stage 实测，不直接 resize |
| 滚动 | window scroll `{passive:true}` + rAF 合并；`setContentHeight()` 先于 `setScrollY()`；初始非顶部滚动正确；普通滚动不调 `setElements()`、不重建 FBO |
| 服务注入 | App.vue provide 稳定对象；GlassStage 绑定受限 API；卸载后不可用；无 renderer/context/canvas 暴露 |
| 数据所有权 | 注册边界最小深拷贝（plain 对象/数组/原始值），拒绝非 plain 对象与函数；外部修改不能绕过 update；snapshot 不暴露内部 |
| R-26 | **已复现，未修复**：第二块场景玻璃在同帧滚动+内容变化时命中旧 `scene_*` 缓存，交换顺序后命中跟随第二个元素；最小 patch 方案已给出，S3 门禁仍关闭 |
| 构建 | `npm run build` 成功：136 modules，JS 481.48 kB（gzip 147.50 kB） |
| 真机项 | iOS Safari、软键盘、真实地址栏伸缩、safe-area/旋转均标记 `[待真机验证]` |

---

## 1. 实施前检查结果（源码为准）

### 1.1 当前状态

- `master` HEAD `855435b`，工作区干净；`13` 号文档实施前不存在；远端 `origin/master` / `github/main` 同步。
- Host 已有：唯一 canvas/renderer/registry、dpr 上限 2、首次 resize 前配置、surface `ResizeObserver` + `window.resize` 监听、尺寸未变跳过；**没有** resize 防抖、DPR 变化监听、滚动同步、内容高度同步、Vue 服务注入。
- Stage 仍 `visibility:hidden`、`width:min(100vw,460px)`、`height:100dvh`、fixed z0、`pointer-events:none`；本轮未改 CSS。
- Registry 数组浅拷贝但元素对象共享；Renderer 源码未发现写元素字段，但外部 mutation 可绕过 `update()` 改已提交数据/签名。
- vendor 补丁仅 S2（`loadWallpaperFromSource`）、S8（dummyTex dispose）、S1-B（`removeToggleGroup`）；全部登记于 `VENDOR.md`。

### 1.2 Renderer 真实接口与坐标定义

| 项 | 源码事实 | 本轮采用 |
|---|---|---|
| `setScrollY(y)` | `methods-scroll.ts:35-47`：CSS px，正向下；`scrollVelocity=0`；clamp 到 `[0, max(0, contentHeight-cssHeight)]`；`requestRender()`；不 `markAllDirty()` | Host 每次滚动 rAF 合并后仅在值变化时调用；不额外 `requestRender()` |
| `setContentHeight(h)` | `:23-27`：CSS px 总内容高度；赋值后 `clampScrollY()` + `requestRender()` | Host 从 `documentElement.scrollHeight / body.scrollHeight / innerHeight` 取最大值；变化时调用，先于 setScrollY |
| `clampScrollValue` | `:77-82`：`max = contentHeight - cssHeight` | 内容高度缩短时由 vendor 自动 clamp；Host 随后同步真实 `window.scrollY` |
| `resize(cssW, cssH)` | `methods-wallpaper.ts:319-359`：入参 CSS px；`canvas.width=round(cssW*dpr)`；FBO 设备像素；`cssWidth/cssHeight=CSS px` | Host 用 Stage surface 实测 CSS 尺寸；dpr 在首次 resize 前设置；尺寸/DPR 未变则跳过 |
| `render()` | `methods-render.ts:165,184,203,320`：`scroll:true` 元素有效 y = `rect.y - scrollY`；视口坐标 y=0 为 canvas 顶；`cssHeight` 为可见高度 | Stage fixed `top:0`，所以 `window.scrollY` 直接作为 renderer.scrollY；内容坐标 = 视口 y + scrollY |
| 坐标分层 | 元素 rect = Stage CSS px；canvas 绘制缓冲 = CSS×dpr；FBO = 设备像素；scroll/contentHeight = CSS px | 全部写进 Host `snapshot().viewport`，禁止混用 |

直接坐标验证（`400×300`，DPR=1，contentHeight=600）：`scroll:true` rect.y=250 在 scrollY=100 时 effective y=150；`scroll:false` 仍为 250；`clampScrollValue(999)=300`；FBO/canvas 均为 `[400,300]`。

---

## 2. 架构与文件职责

```
App.vue
├── provide(GLASS_STAGE_SERVICE, stageService)     ← 全应用一个稳定对象
└── .app-shell
    ├── GlassStage.vue :service="stageService"
    │     ├── .glass-stage > .stage-surface > canvas#glass-stage
    │     ├── onMounted: new GlassRendererHost(...) → init()
    │     │     └── bindGlassStageService(service, host)  ← 只绑定受限 API
    │     ├── onStateChange → updateGlassStageServiceStatus(service, snapshot)
    │     └── onBeforeUnmount → host.dispose() → unbindGlassStageService(service)
    ├── router-view
    ├── TabBar（P1-2 旧实现未改）
    └── ToastHost
```

| 文件 | 本轮职责 |
|---|---|
| `GlassRendererHost.js` | 新增防抖 resize、DPR watch、window scroll/content-height 同步与完整清理；`snapshot()` 增加 `viewport` 与滚动/缓存调试字段；Host 仍是唯一 renderer/registry 持有者与唯一 `setElements()` 提交点 |
| `GlassElementRegistry.js` | 注册边界最小深拷贝；提交时生成独立副本；applied 快照深拷贝；保持排序/批量 flush/冲突/回滚/toggle 清理行为不变 |
| `glass-stage-service.js` | 新增：provide/inject key + 服务对象工厂 + WeakMap 绑定函数；注入对象只含 `register/update/unregister/getRegistrySnapshot/getStatus` 与只读 `status/available` |
| `GlassStage.vue` | 接收 service prop，绑定/更新/解绑受限 API；不改 DOM/CSS/视觉 |
| `App.vue` | provide 稳定服务对象并传给 GlassStage；不改路由/页面/TabBar |
| 文档 13 / QA | 本实施记录与全部验收数值 |

---

## 3. S1-C-1：视口、DPR 与 Resize 策略

1. **唯一几何来源**：Host `#measure()` 读取 `.stage-surface` 的 `getBoundingClientRect()`（退化 `clientWidth/clientHeight`）；CSS 尺寸直接传给 `renderer.resize(cssW, cssH)`。
2. **DPR**：`dpr = clamp(devicePixelRatio, 1, maxDpr=2)`，选项 `maxDpr` 保留统一入口；首次 `resize()` 前设置 `renderer.dpr` 与 `renderer.blurDownsample`。
3. **DPR 变化监听**：`matchMedia('(resolution: <rawDpr>dppx)')`；change 时防抖测量 Stage 并重新挂载新 query；`orientationchange` 与 `window.resize` 也进入同一防抖路径。DPR 由 3→2 时，若 capped dpr 未变则不会重复 `renderer.resize()`。
4. **防抖**：非初始化 resize 走 100ms 尾部防抖（可配置），将地址栏动画/连续 `visualViewport` 通知合并为一次 Stage 实测；实测尺寸/DPR 未变则 `resizeSkippedUnchanged++` 且不调用 `renderer.resize()`。
5. **visualViewport 边界**：监听 `visualViewport.resize` 只记录事件并触发防抖后的 Stage 实测，**不把 vv 尺寸直接当作 Stage 尺寸**；实测 10 次 vv 事件只产生 1 次 debounced 测量、0 次 renderer.resize，Stage 尺寸不变。
6. **尺寸未变不重复 resize**：`#applyResize()` 比较 CSS 宽高与 capped dpr；未变直接返回；避免 FBO 重建。
7. **页面视口 vs Stage**：`snapshot().viewport` 同时输出 `stageCssSize` / `drawingBufferSize` / `dpr` / `rawDevicePixelRatio` / `pageViewport` / `visualViewport`，便于区分四种尺寸。

实测：DPR 1→1.5→2→3 时 drawing/FBO 依次为 `[460,756] → [690,1134] → [920,1512] → [920,1512]`，capped dpr 为 `1/1.5/2/2`；CSS 视口改 390×844 后 Stage/drawing/FBO 均 `[390,844]`。

---

## 4. S1-C-2：原生滚动与内容高度同步

- 监听：`window.addEventListener('scroll', handler, {passive:true, capture:false})`；`ResizeObserver(document.documentElement/body)` 与 `MutationObserver(document.body: childList/subtree/characterData/attributes[style,class,hidden])` 负责内容高度变化。
- 合并：所有滚动/内容变化进入 `#syncScroll(source)`，用单个 rAF 合并（重复事件只保留最后一个 source），最终 `#applyScroll()`：
  1. 读 `contentHeight = max(documentElement.scrollHeight, body.scrollHeight, innerHeight)`；
  2. 读 `scrollY = max(0, window.scrollY || pageYOffset)`；
  3. 若 `contentHeight` 变化 → `renderer.setContentHeight(contentHeight)`（vendor 内部 clamp + requestRender）；
  4. 若 `scrollY` 变化 → `renderer.setScrollY(scrollY)`（vendor clamp + requestRender）；
  5. 不调用 `setElements()`，不调用 `renderer.resize()`，不逐滚动事件清缓存。
- **初始化非顶部滚动**：`init()` 末尾在标记 initialized 后同步执行 `#applyScroll('init')`，第一帧即为真实 scrollY（实测 417 / contentHeight 1800）。
- **路由与 hideTab**：Host 始终挂载，不因路由切换重复注册监听；路由切换内容高度变化由 RO/MutationObserver 捕获（实测 `/`=756、`/book`=879、`/mine`=823）。
- **清理**：dispose/fail 时移除 scroll/resize/orientation/visualViewport/DPR 监听，disconnect 三类 observer，clearTimeout resizeTimer，cancelAnimationFrame scrollRafId。
- **性能证据**：12 次快速滚动合并为 3 个 rAF apply；`registrySetElementsCalls=0`、`rendererResizeCalls=1`；空闲 900ms rAF 增量 0。

---

## 5. S1-C-3：Vue 全局服务注入

### 5.1 服务对象

`GLASS_STAGE_SERVICE`（`Symbol('glass-stage-service')`）由 `glass-stage-service.js` 导出。

`createGlassStageService()` 返回稳定对象，注入对象仅暴露：

| 成员 | 行为 |
|---|---|
| `status` / `available`（只读 getter） | 来自内部 reactive 状态 |
| `register(ownerId, config)` | Host 可用时委托 `host.register`，否则返回 `false`；校验错误照常抛出 |
| `update(ownerId, elements)` | 同上 |
| `unregister(ownerId)` | 同上 |
| `getRegistrySnapshot()` | 返回纯对象快照；不可用时返回 `null` |
| `getStatus()` | `{status, available, failurePhase, failureMessage}` |

**不暴露** renderer、WebGL context、canvas、Host、任意 renderer 调用能力、绑定/解绑函数（绑定函数保存在模块 WeakMap）。

### 5.2 生命周期

- `App.vue`：`provide(GLASS_STAGE_SERVICE, stageService)`，并把 service 作为 prop 传给 `<GlassStage :service="stageService" />`；`VITE_GLASS_STAGE=0` 时服务初始 `status='disabled'`，Stage 不挂载。
- `GlassStage.vue`：`onMounted` 在 `host.init()` 后调用 `bindGlassStageService(service, host)`；`onStateChange` 调用 `updateGlassStageServiceStatus`；`onBeforeUnmount` 在 `host.dispose()` 后调用 `unbindGlassStageService(service, snap)`。
- 失败/Context Lost/卸载后：`available=false`，所有操作返回 `false`/`null`，不抛错、不提交。

实测：服务 keys 仅 7 个；同 tick 两 owner 注册只提交一次；卸载后 `register/update → false`、`getRegistrySnapshot → null`；Stage init 失败与 Context Lost 时服务状态分别为 `failed` / `context-lost` 且旧底栏仍可用。

---

## 6. S1-C-4：注册表元素数据所有权

- **问题**：S1-B 只浅拷贝数组，外部仍持有元素对象；Renderer 虽只读配置，但 mutation 会在不调用 `update()` 的情况下改变提交内容与 canonical 签名。
- **方案**：注册边界使用最小 `cloneConfig()`：
  - 递归复制 plain object / array / primitives；保持 key-order 无关的 canonical 语义；
  - 拒绝函数、DOM 节点、Map/Set/Date、循环引用等（抛 `GlassRegistryError`）；
  - 不使用 `structuredClone`，不递归 freeze 调用方对象；
  - 提交给 Renderer 的元素表再次生成独立副本；applied entries 深拷贝；
  - `getSnapshot()` 只输出 id / 纯值数组，修改返回值不影响内部。
- **保持 S1-B 行为**：layer/seq 排序、冲突检测、同 tick 批量 flush、无变化跳过、失败回滚、按 owner 清理 toggle 组均保留。
- **验证**：注册后外部改 id/width 不影响 applied/提交；显式 `update()` 后才采用新值；DOM 节点/函数字段被拒绝；修改 snapshot 无效。

---

## 7. S1-C-5：缓存边界、R-26 复现与提交失败顺序

### 7.1 缓存失效所有权

- 注册表不调用任何缓存 API；Host 唯一入口仍为 `#commitRegistryPlan()`。
- 本轮规则：
  - **scene 层元素配置签名变化**：提交成功后 Host 调一次 `clearBackdropBlurCache()`（计数 `registrySceneChanges/registryCacheInvalidations`）；
  - **resize 实际尺寸变化**：vendor `resizeFBOs()` 内部已清缓存，Host 不重复清；
  - **底图替换**：vendor `loadWallpaperFromSource()` 内部已清，Host 不重复；
  - **普通滚动 / 指示器、按压、弹簧移动**：不清全局缓存；
  - **内容变化通知**：owner 通过注册表 `update()` → plan.sceneChanged → Host 统一处理；不开放业务组件直调 renderer。
- 未修改 `useBlurCache`（快照中始终 true），未全局关闭 blur cache。

### 7.2 R-26 已复现（未修复）

- 场景：同一 Renderer（DPR=1）含两个 scene 色块与两个场景玻璃 `gA`、`gB`（`independentBackdrop:false`，`blurRadius=8`），`useBlurCache=true`，元素顺序 `gA → gB`。
- 预热后缓存 keys：`scene_gA_8_k`、`scene_gB_8_k`；像素 gA=红、gB=蓝。
- 变体 2（B 内容改绿 + `setScrollY(2)`，不清缓存）：
  - `scrollY=2`、`_lastBlurCacheScrollY=2`；
  - cache `.get` 日志仅出现 `scene_gB_8_k hit=true`（gA 因 isScrolling 判定跳过缓存，gB 误判静态命中旧缓存）；
  - gB 像素仍为旧蓝 `[0,0,255,255]`。
- 交换玻璃顺序后，命中的旧 key 变为 `scene_gA_8_k`，证明缺陷跟随“第二个场景玻璃”，与 id 无关。
- 对照：清缓存后两个 key 均 miss 并重建（缓存重建判据；该实验页清缓存后像素受 GL 状态影响，不用作颜色对照）。
- 根因与最小修复方案：`methods-render-glass-backdrop.ts:419-420` 逐元素更新 `_lastBlurCacheScrollY`；建议在 `render()` 帧首统一计算 `sceneScrollChangedThisFrame = scrollY !== lastRenderedScrollY`，`resolveBackdropTex` 只读该帧标志。涉及 `index.ts` 增字段、`methods-render.ts` 帧首赋值、`methods-render-glass-backdrop.ts` 替换判定；属于极小 patch，需单独评审并登记 VENDOR.md。**本轮不实施、不宣称解决；S3 硬门禁仍关闭。**

### 7.3 Host 提交副作用失败顺序（不宣称原子事务）

| 失败点 | 调用顺序 | 可回滚 | 不可回滚 / 隔离方式 |
|---|---|---|---|
| `setElements()` 抛错 | `setElements(new)` → `setElements(previous)` | 元素表回滚成功；Registry entries/applied 回滚；未进入后续步骤 | — |
| `removeToggleGroup()` 抛错 | `setElements(new)` → `removeToggleGroup(g)`（捕获局部错误） | 提交继续完成，Registry 标记 applied | 已删除/未删除的 toggle 组不因后续失败回滚；仅记 `registryGroupCleanupErrors` |
| `clearBackdropBlurCache()` 抛错 | `setElements(new)` → `clearCache()` → `setElements(previous)` | 元素表回滚；Registry entries/applied 回滚 | 已发生的 toggle 组删除、已部分清除的 blur cache 无法回滚；记 `registryCacheInvalidationErrors`；标记 lastFlush failed |

Host 不实现跨 renderer 内部状态的完整事务，文档与代码注释均明确实际可回滚范围。

---

## 8. 验收结果（对应任务书第八节）

| 验收项 | 结果 |
|---|---|
| Stage 初次加载与窗口尺寸变化 | 初始 460×756；390×844 后 stage/drawing/FBO 同步；resizeCalls 按实际变化递增 |
| DPR 1 / 1.5 / 2 / >2 | drawing/FBO `[460,756]/[690,1134]/[920,1512]/[920,1512]`，capped dpr 1/1.5/2/2 |
| DPR 变化后 Renderer 尺寸正确 | matchMedia 触发 dprChangeEvents，canvas 像素与 FBO 随 capped dpr 变化 |
| 页面滚动与 DOM 坐标同步 | window.scrollY=321 → host/live scrollY=321；direct renderer 验证 scroll 元素 y=250-100=150，fixed 不变 |
| 初始非顶部滚动位置 | 隔离 Host init 时 scrollY=417、contentHeight=1800 |
| 内容高度增长与缩短 | 756→2756→756；setContentHeightCalls 递增；不触发 setElements/FBO rebuild |
| 连续快速滚动不重复提交元素表 | 12 次滚动合并 3 帧；setElements=0、renderer.resize=0 |
| 多 owner 注册表在滚动期间正常 | 两 owner 同 tick 注册只提交一次；滚动 222 时元素表不变；update/注销正常 |
| Vue provide/inject 生命周期 | 服务对象仅 7 个安全成员；绑定后 register/update/unregister 生效；卸载后不可用 |
| Stage 卸载后服务不可继续调用 | register/update=false、getRegistrySnapshot=null、status=unavailable |
| Stage 初始化失败后的 DOM 回退 | Stage failed、canvas 移除；旧底栏 glass 与路由正常；服务 failed 且调用无效 |
| Context Lost 后禁止继续提交 | Stage context-lost、canvas 移除；服务 unavailable；post-loss register=false；旧底栏可用 |
| R-26 双玻璃缓存测试 | 已复现：第二块玻璃命中旧 scene cache（像素旧蓝）；交换顺序命中跟随第二块；未修复 |
| 资源创建/销毁计数平衡 | 应用卸载后 texture 150/150、framebuffer 58/58、program 59/59、buffer 3/3；listener add/remove 成对 |
| 空闲状态无持续 rAF | 空闲 900ms rAF 增量 0；rafActive=0 |
| `/home /book /mine /login` 路由回归 | 全部正常；contentHeight 随路由变化；P1-2 fraction/target 正确；hideTab 卸载正常 |

构建与详细数值见 `qa/s1-c-tests.txt`。

---

## 9. 已知限制与未解决事项

- **真机待验证**：iOS Safari 的 `100dvh`/visualViewport/键盘行为、真实地址栏伸缩、safe-area、横竖屏旋转；桌面 Emulation 不能替代。
- **R-26 已复现未修复**：S3 启动前必须评审最小 patch 或经实测的策略；本轮未改 `useBlurCache`、未全局关缓存。
- **resize 防抖 100ms**：来自源码/桌面验证的折中值，真机滚动时地址栏连续伸缩是否仍需阈值（如忽略 <N px 高度变化）待真机数据。
- **Stage 仍不可见/无业务元素**：本轮不含页面视觉迁移；canvas 不透明、Stage hidden 的策略不变；F4-B 残余视觉验证仍属 S2。
- **旧底栏独立 Renderer**：P1-2 未改，非 hideTab 路由仍有 2 个 canvas/renderer（过渡事实，S3 退出）。
- **无自动恢复**：Context Lost/init failed 后不 reinit；显式恢复留后续阶段。
- **内容高度来源**：使用 `scrollHeight` 与 `innerHeight` 最大值；极端 CSS（transform/虚拟滚动）未覆盖；本轮没有虚拟滚动容器。

---

## 10. 与既有文档的关系 / 追加修订

- `10` §7 坐标规范、§8.5 缓存策略与 Q4/Q6/Q7 真机项：本轮按真实源码实现滚动/DPR 协调，并首次复现 R-26；修订仅追加。
- `05` R-21/R-26/R-27/R-29/R-30：R-26 状态更新为“已复现未修复”；R-27 防抖策略落地但待真机；R-29 增加服务安全回退；R-30 保持开放。
- `11`/`12` 中“DPR 真机变化未处理 / Vue provide 未接 / 元素对象共享”等限制由本轮实现 supersede；历史记录保留，本文为当前状态依据。

---

## 11. 明确未开始

S1-C 已完成并停止；**未进入 S2/S3**：页面背景/卡片/面板迁移、业务玻璃接入 Scene、TabBar 迁移与旧 Canvas 删除、R-26 修复与缓存策略实测、文字/图标 Canvas 化、显式 reinit、真机验收。等待人工审查和下一轮授权。
