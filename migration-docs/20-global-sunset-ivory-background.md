# 20 · Sunset Ivory 全站背景体系（全局 WebGL Scene 背景）

> 第十九轮交付。在 S2-C 基础上新增全局视觉要求：所有业务页面统一使用 **Sunset Ivory（日落鱼肚白）** 暖白渐变背景；
> 背景由全局 Glass Stage 统一管理、作为单独 owner 持久存在于 Scene 最底层，所有 `glass-shape` 通过内部 Scene FBO 采样它；
> Stage 不可用时使用参数一致的 CSS 渐变回退。
> 验收记录：`migration-docs/qa/sunset-ivory-background-tests.txt`；截图：`migration-docs/qa/sunset-ivory-*.png`。
> 本轮未新增 vendor 补丁（`VENDOR.md` 不变），未新增业务卡片/页面迁移，未开始 S3。

---

## 0. 结论摘要

| 项 | 结果 |
|---|---|
| 主题 | Sunset Ivory：暖白主调 + 右上淡杏色光晕（#F2D9B8）+ 左下淡香槟金光晕（#E9C69D），底色 #F5F5F0 / 浅鱼肚白 #F7EDE0 |
| 全局背景 owner | `global:sunset-ivory-background`，layer `scene`，App/Stage 生命周期内常驻（seq=1），路由切换不注销/不重复注册 |
| 渐变实现 | 复用 S2-B 已加入的 `plain-rect` 径向/线性渐变 Shader（最多 3 stops），3 个元素：solid 暖白底 + 2 个径向光晕；无新纹理上传、无新 FBO、无新 vendor 补丁 |
| Scene 顺序 | 全局背景（3 元素）在最底层 → Hero 渐变（Home）→ 各玻璃体（page-glass）；背景不被页面 owner 覆盖 |
| 业务页面覆盖 | Home / Book / Mine / Login / Detail / CheckIn 等业务路由均由 Stage 显示同一 Sunset Ivory 背景；`.page` 提升到 Stage 之上以显示 DOM 内容 |
| 玻璃采样 | 移除首页 quick-stats/next-card 的卡片本地扁平 `#f4f6f3` backdrop（`includeBackdrop:false`），玻璃直接采样包含 Sunset Ivory 的 Scene FBO；隔离 Renderer 验证玻璃像素随 Scene 背景变化 |
| CSS 回退 | `body` 与 `.app-shell` 使用同参数 Sunset Ivory CSS 渐变（background-attachment: fixed）；Stage 失败/Context Lost 时显示暖色渐变，不白屏/黑屏 |
| 路由/异常 | 5 次首页↔选座往返：背景 owner 始终 seq1、只 1 个 global owner、Stage Canvas 节点不变、RendererCreated=1/Disposed=0、无反馈回路；Stage 初始化失败与 Context Lost 均正确回退 |
| 资源 | Stage 仍为单 Canvas / Context / Renderer / Host；Program 19/19；背景不新增 GL 资源（卸载计数 texture 44/44、framebuffer 38/38、program 40/40、buffer 2/2）；空闲 1000ms rAF 0 |
| 构建 | `npm run build` 成功：139 modules，JS 496.75 kB（gzip 152.09 kB），CSS 31.01 kB（gzip 6.66 kB） |

---

## 1. 实施前审计

### 1.1 Renderer 背景能力
- 透明 Stage 模式下 `methods-render-background.ts` 将 Scene FBO 清为 `(0,0,0,0)`，场景元素在 Scene FBO 内绘制；
- S2-B 已在本地 vendor `plain-rect` 上提供平滑 linear/radial gradient Shader（支持 CSS 径向椭圆 center/radius + 最多 3 stops 颜色插值，`uGradientMode=0` 保留 solid 路径）；不修改 Shader 即可精确绘制柔和径向光晕；
- 不需要上传 CanvasTexture、不需要新增纹理/FBO、也不需要新的 vendor 补丁；3 个 `plain-rect`（底 + 2 光晕）即可产生平滑渐变并进入 Scene FBO，资源生命周期完全由 Renderer 现有 FBO/绘制路径管理。

### 1.2 视觉层叠审计（必要的最小架构调整）
| 现状 | 问题 | 最小调整 |
|---|---|---|
| `.glass-stage` fixed z-index:1；Home `.hero z1` / `.home-body z2`；其它业务页 `.page` 无定位/z-index | Stage 绘制全屏不透明背景后会盖住 Book/Mine/Login 等普通文档流 DOM 内容 | `main.css` 中 `.page { position:relative; z-index:2; }`，Stage 保持 z1 位于业务页面之下；页面根容器保持透明，DOM 卡片/面板照常在 Stage 之上显示 |
| 首页 S2-A/S2-C 卡片各自注册扁平 `#f4f6f3` backdrop（plain-rect） | 卡片本地纯色 backdrop 会盖住全局 Sunset Ivory，玻璃只采样旧 `#f4f6f3`，与“全站背景进入 Scene 并被玻璃折射”矛盾 | `use-glass-scene-card.js` 新增 `includeBackdrop`（默认 true）；HomeView 对 quick-stats / next-card 设 `includeBackdrop:false`；Scene 中由全局背景（及 Hero 渐变）直接作为玻璃采样源 |
| body/.app-shell 原背景 `#e7ece6` / `var(--bg)` | 无 Sunset Ivory 视觉与失败回退 | 改为 Sunset Ivory CSS 渐变（与 Scene 一致的参数） |

- 未修改 Registry/Host/Renderer 层序；背景使用现有 `scene` 层，在 GlassStage 方案中先于业务页面 owner 注册（seq=1）保证最底层。
- 未改动 `.hero`/`.home-body` 的既有 z-index 关系，未改动 `.tabbar`/弹层层级；`.page` 的 stacking context 不改变页面内部相对层级（book-bar z90 仍在 tabbar z100 之下）。

---

## 2. 实现

### 2.1 全局背景元素（`src/liquid-glass/adapter/global-sunset-ivory-background.js`）

| 元素 id | kind | 几何 | 配置 |
|---|---|---|---|
| `global:sunset-ivory-background:base` | `plain-rect` | `{x:0,y:0,w:stageWidth,h:stageHeight}`，`scroll:false` | solid `#F5F5F0` `[245/255,245/255,240/255,1]` |
| `global:sunset-ivory-background:glow-top-right` | `plain-rect` | 同上 | radial gradient center `[0.86,0.06]`，radius `[0.92,0.60]`；stops: `0: rgba(#F2D9B8,0.42)` → `0.52: rgba(#F7EDE0,0.18)` → `1: rgba(#F7EDE0,0)` |
| `global:sunset-ivory-background:glow-bottom-left` | `plain-rect` | 同上 | radial gradient center `[0.14,0.94]`，radius `[0.96,0.68]`；stops: `0: rgba(#E9C69D,0.30)` → `0.52: rgba(#F7EDE0,0.14)` → `1: rgba(#F7EDE0,0)` |

- 颜色全部取自设计建议值：基础暖白 `#F5F5F0`、浅鱼肚白 `#F7EDE0`、淡杏色 `#F2D9B8`、极淡香槟金 `#E9C69D`；橙黄色只作为低 alpha 环境光（最高 0.42/0.30），整体仍以暖白为主。
- 渐变使用 radial gradient 带同色 alpha=0 末端，避免灰暗边缘；椭圆半径覆盖大范围，过渡柔和无明显圆形边界。
- `scroll:false` 全视口单矩形：固定在视口，不随页面内容高度重复铺设、无接缝。

### 2.2 生命周期（`GlassStage.vue` + controller）
- `GlassStage.vue onMounted`：`host.init()` → `bindGlassStageService(props.service, host)` → `syncGlobalBackground()` 注册 `global:sunset-ivory-background`（owner seq=1，位于 Scene 最底层）；同时添加 `window.resize` 与 `ResizeObserver(surfaceRef)` 监听，在 viewport 尺寸变化时由 controller 更新元素 rect（同尺寸跳过，update 不改 seq/layer）。
- `createSunsetIvoryBackgroundController(service)`：维护 `registered` / `lastSizeKey`；`service.register/update` 返回 false 时抛错记录日志，不假装成功；`release()` 仅在 Stage 卸载时调用。
- `GlassStage.vue onBeforeUnmount`：断开 observer/listener；在 `host.dispose()` 之前调用 `backgroundController.release()`（此时 service 仍可用，正确 unregister 全局背景 owner），再 dispose host 并解绑 service。
- 路由切换不触发 GlassStage 卸载/重建，也不调用背景 controller；背景 owner 在 App 生命周期内持续存在，不会被页面 owner 的 register/unregister 覆盖或删除。

### 2.3 CSS 回退与层叠（`src/styles/main.css`）
- `:root` 新增 `--sunset-base/--sunset-ivory/--sunset-apricot/--sunset-champagne/--sunset-ivory-gradient`；`body` 与 `.app-shell` 使用同一 Sunset Ivory 渐变（`background-attachment: fixed`）；
- Stage 正常运行时，Stage 的 Scene 背景为不透明全视口层（z1）覆盖 `.app-shell` 回退；`.page`（z2）透明背景透出 Stage 背景；DOM 卡片/面板在 Stage 上层正常显示与交互；
- Stage 失败或 Context Lost 时 canvas 被移除，`.app-shell`/`body` 的 Sunset Ivory CSS 渐变立即接管，Hero/卡片恢复各自原有 CSS 回退样式（绿色 Hero 渐变、白色卡片+阴影），不出现白屏/黑屏。

### 2.4 适配器与 HomeView 的配套调整
- `use-glass-scene-card.js`：新增 `includeBackdrop` 选项（默认 `true`，不传时与旧行为完全一致）；为 false 时不创建/注册 scene backdrop owner，只注册 glass-shape owner；`release()` 仅在 `sceneRegistered` 为真时注销 scene owner。
- `HomeView.vue`：quick-stats 与 next-card 调用设置 `includeBackdrop:false`（移除各自旧的 `backdropColor/backdropPadding/backdropTopBoundary` 配置），保留 S2-A/S2-C 的 glass-shape 参数与 DOM 交互；卡片 glass 现在直接采样包含 Sunset Ivory 的全局 Scene FBO（quick-stats 重叠 30px 仍采样 Hero 渐变）。

---

## 3. 验证结果

详见 `migration-docs/qa/sunset-ivory-background-tests.txt`。

### 3.1 Owner / Scene 顺序
- 首页（无预约）：owners = `global:sunset-ivory-background(seq1, scene)`、`home:hero:scene(seq2)`、`home:quick-stats:glass(seq3)`；
  `live.elementIds` 顺序：global base → global top-right → global bottom-left → hero linear → hero radial → quick-stats glass。
- 首页（有预约）：末尾追加 `home:next-card:glass:glass`，背景仍为最前 3 个元素。
- Book/Mine/Login/Detail/CheckIn：owners 均为 `[global:sunset-ivory-background:1]`，elementIds 为 3 个 global 元素，seq=1 不变。
- 路由往返 5 次：每次 Book 仅 global owner；每次返回 Home  background owner seq 仍为 1，页面 owner 重新获得新 seq（hero/quick-stats 4/5 → 12/13），背景不被注销/覆盖；同一 Stage Canvas 节点、rendererCreated=1/disposed=0；Console 无 GL_INVALID/Feedback/JS 异常。

### 3.2 Scene FBO 渐变与玻璃折射
- 独立真实 Renderer（透明 canvas 400×680，仅 3 个背景元素）读 Scene FBO：
  topRight `[244,234,219,255]`、topCenter `[245,242,234,255]`、center `[245,243,238,255]`、
  bottomLeft `[242,233,219,255]`、bottomCenter `[245,241,234,255]`、bottomRight `[245,245,239,255]`
  → 暖白底 + 右上杏色/左下香槟金平滑光晕真实写入 Scene FBO，全部不透明。
- 独立真实 Renderer 背景 + next-card glass-shape（`independentBackdrop:false`）：
  fboA `[245,244,238,255]`、fboB（玻璃）`[246,245,239,255]`，缓存 key `scene_test:glass_8_k`；
  将 Scene 背景改为青绿色后 sceneContentVersion 1→2，fboB 变 `[32,140,128,255]`
  → glass-shape 确实采样/折射 Scene 背景并响应内容变化。
- 实际应用截图：首页路由返回后 next-card 玻璃中心 `(250,430)=(246,245,240)`、边缘高光 `(200,464)=(255,255,255)`，
  相邻暖背景 `(20,450)=(246,243,236)`；S2-A quick-stats 顶部 `(60,310)=(220,234,232)`、下部 `(60,360)=(254,253,253)`，Hero `(60,100)=(16,135,124)` 保持。

### 3.3 页面一致性
| 路由 | 截图 | 背景采样/结果 |
|---|---|---|
| Home | `sunset-ivory-home.png`（403×680） | Hero 绿色渐变保留；下方暖白渐变 `(5,380)=(246,245,239)`、`(5,450)=(245,242,235)`、`(5,560)=(244,238,227)` |
| Book | `sunset-ivory-book.png` | 页面面板/日期条正常，背景 `(5,200)=(242,242,237)`、`(5,400)=(241,241,234)` |
| Mine | `sunset-ivory-mine.png` | 卡片/列表正常，背景 `(5,180)=(243,243,238)`、`(5,420)=(245,243,237)` |
| Login | `sunset-ivory-login.png` | 登录卡片正常，背景 `(10,100)=(245,245,239)`、`(10,600)=(242,234,222)`、`(200,40)=(245,242,233)` |
| 路由返回 | `sunset-ivory-route-return.png` | 返回首页并数据注入后 Hero + S2-A 卡片 + S2-C 卡片全部正常，暖色背景一致 |
| Stage 失败回退 | `sunset-ivory-fallback.png` | CSS Sunset Ivory 生效，`bottomLeft=(242,233,219)`、`bottomRight=(245,244,239)`；Hero CSS 绿渐变、卡片白底正常 |

### 3.4 滚动 / 尺寸 / 异常 / 资源
- 滚动（临时 500px spacer，scrollY=150）：Host/live scrollY=150、contentHeight=1132；背景 owner seq=1；背景元素 `scroll:false` 固定在视口，单矩形无重复/接缝；页面内容随滚动移动，移除 spacer 后恢复。
- Resize/DPR（390×844@DPR2）：canvas/FBO `780×1688`、hostDpr=2、resizeCalls=2、dprEvents=1；背景 owner seq=1 保持并按新尺寸 update（firstEl 仍为全局 base）；Hero/卡片 attrs 正常。
- Stage 初始化失败（注入 `#glass-stage getContext('webgl')→null`）：Stage failed（phase=renderer，'WebGL not supported'），canvas 移除，owners=0；body/`.app-shell` Sunset Ivory CSS 渐变生效；Hero CSS 绿渐变、quick-stats 白底+阴影；旧底栏正常；截图 `sunset-ivory-fallback.png`。
- Context Lost：status=context-lost，rendererDisposed=1、canvasRemoved=1；Stage canvas 移除；CSS Sunset Ivory + Hero/卡片 DOM 回退生效；旧底栏正常；无重复注册背景。
- 资源：Stage 单 Canvas / Context / Renderer / Host；Program 19/19；应用卸载 GL 计数 `texture 44/44、framebuffer 38/38、program 40/40、buffer 2/2`（净差 0，与 S2-B 一致，背景无新增纹理/FBO，无泄漏）；canvases 归零；空闲 1000ms rAF 增量 0，`needsRedraw=false/rafId=null/animRafId=null`；`useBlurCache=true`。

### 3.5 构建
```
npm run build
✓ 139 modules transformed
dist/index.html                   0.63 kB │ gzip:   0.43 kB
dist/assets/index-DwelMnfx.css   31.01 kB │ gzip:   6.66 kB
dist/assets/index-BqoOoTqQ.js   496.75 kB │ gzip: 152.09 kB
唯一警告：vendor/renderer/index.ts "use client" directive ignored（既有）
```

---

## 4. 截图路径

- `migration-docs/qa/sunset-ivory-home.png`
- `migration-docs/qa/sunset-ivory-book.png`
- `migration-docs/qa/sunset-ivory-mine.png`
- `migration-docs/qa/sunset-ivory-login.png`
- `migration-docs/qa/sunset-ivory-route-return.png`
- `migration-docs/qa/sunset-ivory-fallback.png`

---

## 5. 已知限制 / 未验证

1. **Canvas 数量**：全局 WebGL Stage 始终为 1 个 Canvas / 1 个 WebGL Context / 1 个 Renderer / 1 个 Host；但当前旧玻璃底栏仍是 P1 过渡实现（独立小 Canvas），因此含底栏的业务路由（Home/Book/Mine）DOM 中共有 2 个 canvas，hideTab 路由（Login/CheckIn/Detail）为 1 个。彻底单 Canvas 需 S3 迁移 TabBar，本轮任务禁止，未处理。
2. 本轮无后端/未登录：Mine/Detail/CheckIn 截图用 localStorage 测试 token，接口 500 显示空态/错误态；S2-C 卡片截图通过动态注入预约数据；不影响背景/布局验证。
3. 真机/iOS Safari、软键盘、地址栏伸缩、显存/GPU 渐变观感未验证（`[待真机验证]`）。
4. 既有遗留：Stage 失败后 Host 内 Registry 条目残留（无 GL 资源泄漏，刷新/重建可恢复）。
5. 新增业务页面沿用 `.page` 根类即可自动获得 `.page z-index:2` 与透明背景；若未来出现不包裹 `.page` 的业务页面，需同步层级约定。
