# 05 · 技术风险与待验证问题

> 等级定义：**S1** 阻断（不解决无法继续）｜**S2** 高（影响交付质量或工期）｜**S3** 中（需监控）｜**S4** 低（记录备查）
> 每条给出：证据（源码位置）→ 影响 → 对策 → 如何验证。

---

## 1. 风险总表

| 编号 | 风险 | 等级 | 一句话 |
|---|---|---|---|
| R-01 | 上游 **AGPL-3.0** 许可义务 | **S1（法务）** | 对外提供服务可能要求开源整个项目 |
| R-02 | WebGL1 **sampler 预算**（element 程序约 15 个） | S2 | 部分 GPU 链接失败，玻璃直接不显示 |
| R-03 | **预乘 alpha 契约** | S2 | 混合模式写错 → 暗边/发黑/发白 |
| R-04 | "真实 DOM 内容实时折射"**没有可行实现** | **S1（产品预期）** | 必须调整预期或走自绘路线 |
| R-05 | 低端设备 / 软件渲染性能 | S2 | 卡顿、发热、耗电 |
| R-06 | 460px 居中 + fixed canvas 的**像素对齐** | S2 | 玻璃与 DOM 错位 1–2px，边缘穿帮 |
| R-07 | 祖先 `transform/filter` 使 `fixed` 失效 | S2 | 现有 fixed 体系整体错位 |
| R-08 | **滚动模型冲突**（renderer 自管 vs window 滚动） | S2 | 玻璃不跟随内容 / 抖 / 错位 |
| R-09 | Canvas 文字与 DOM 文字的**字形/字重差异**（中文） | S2 | 视觉不一致，需双轨期 |
| R-10 | 交互归属与手势冲突 | S2 | 点击丢失、滑动被 canvas 抢走、iOS 双击缩放 |
| R-11 | SDF 纹理 **CPU 生成开销**（chamfer 距离变换） | S3 | 首次进入页面掉帧 |
| R-12 | 既有 `VITE_API_TARGET` 可能不生效 | S3 | 与本移植无关，但改动环境时易踩 |
| R-13 | `.ts` 混入 JS 工程 | S3 | 构建链路/IDE 报错，但运行可行 |
| R-14 | 弹窗/Toast 层级与玻璃层冲突 | S2 | 玻璃盖住弹窗或反之 |
| R-15 | 显存占用（多 FBO + 64 项模糊缓存） | S3 | iOS 低内存设备被回收 |
| R-16 | 路由切换销毁重建 renderer 的代价 | S3 | 每次 30–60 ms 白屏 |
| R-17 | 上游持续演进，vendor 同步成本 | S4 | 长期维护负担 |
| R-18 | 目标项目**无测试、无类型** | S3 | 回归只能靠肉眼 |
| R-19 | iOS Safari 的 `backdrop-filter` + canvas 混排 | S3 | 可能出现合成层 bug |
| R-20 | 每帧/每次滚动截图 → 卡顿 | S2 | 方案必须避免 |

---

## 2. 逐条分析

### R-01 · AGPL-3.0 许可（S1，需先决策）

**证据**：`package.json` 的 `"license": "AGPL-3.0"`；`LICENSE:1-2` 为 GNU Affero GPL v3。仓库 `miniapp-new/src/components/liquid-glass-webgl/LICENSE` 中已存在一份副本。

**影响**：AGPL 的网络条款要求"通过网络与用户交互"的修改版也必须提供完整对应源码。miniapp 是提供给学生使用的预约前端（校园网/公网服务），若整入 AGPL 代码，理论上需以 AGPL 发布**整个前端**（含自有业务代码）。

**对策（三选一，需业务方决定）**：
1. 接受 AGPL，项目整体以 AGPL-3.0 发布（附加 `LICENSE` + 源码公开）
2. 仅"内部部署、不对外"使用（法务确认"内部"边界）
3. 联系上游作者取得商业/宽松授权（`README.md` 未提供联系方式，需在 GitHub 提 issue）

**验证**：法务/项目负责人书面确认。**在确认前不要开始 P2 之后的深度集成**（P0 实验可视为评估）。

---

### R-02 · WebGL1 sampler 预算（S2）

**证据**：element 程序声明约 15 个 `sampler2D`：`uBackdrop`、`uWallpaperSampler`、`uTabsBackdropSampler`（未用）、`uTabsGlassLayer`、`uSdfTexSampler`、`uContinuousSdf`、`uInnerStrokeMask`、`uTabContentTex0..7`（8 个）。WebGL1 规范只保证 `MAX_TEXTURE_IMAGE_UNITS >= 8`。`renderer/index.ts:1041-1050` 的 `dummyTex` 注释证明作者已踩过"未绑定 sampler"的坑。

**影响**：低端 GPU/驱动上 `linkProgram` 失败或运行期 `GL_INVALID_OPERATION` → 玻璃不渲染（黑块/透明）。

**对策**：
1. P0 步骤 5 打印 `gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS)` / `MAX_VERTEX_TEXTURE_IMAGE_UNITS`
2. 若 < 16：删除未使用的 `uTabsBackdropSampler`、`uTabContentTex*`（底栏蓝色遮罩功能）编译宏裁剪
3. 兜底：`useKawaseBlur=false`、关闭 `chromaticAberration` 减少采样

**验证**：目标机型矩阵（iOS Safari / Android Chrome / 低端 Android WebView）各跑一次 `WEBGL_debug_renderer_info` + 链接日志。

---

### R-03 · 预乘 alpha 契约（S2）

**证据**：`element.ts:577-585` 注释明确"输出预乘，用 SRC_ALPHA 会二次乘 alpha 导致暗边"；正确混合为 `ONE, ONE_MINUS_SRC_ALPHA`（`methods-render-glass-post-passes-rim-highlight.ts:186-198`）；上下文创建时 `premultipliedAlpha:false`（`index.ts:971`）。

**影响**：玻璃边缘发黑、叠加层变脏、色散通道错色。

**对策**：**不要修改任何 blend 调用**；新增 pass 时严格对照现有 pass 的 `gl.blendFunc`；`drawCopy` 内部会 `disable(BLEND)`，之后必须恢复（`methods-render-glass-pingpong.ts:81-82` 有示范）。

**验证**：P1 完成后做"边缘像素取样"：在 1px 黑/白网格背景上，检查玻璃边缘是否出现非预期暗环。

---

### R-04 · "真实页面内容实时折射"不可实现（S1，产品预期）

**证据**：上游无 DOM 捕获代码（`grep` 全目录无 `html2canvas/foreignObject/toDataURL`）；`loadWallpaper()` 只接受 URL（`methods-wallpaper.ts:29-64`）；canvas 是"自绘一切"模型（`index.ts:64-69`）。截图方案单帧成本 10–30 ms（460×900），无法每帧执行。

**影响**：如果要求"滚动时玻璃实时折射下面的 DOM 列表"，技术上做不到；强行做会掉到 5–10 fps。

**对策**（`03` §5 已展开）：
- 阶段化：T3 离屏背景 → T2 自绘
- 明确"折射的是纹理源，不是 DOM 本身"
- 若要"看起来像折射了列表"，必须把列表的**背景层**（卡片底色/分隔线）也纳入纹理源

**验证**：P0 用网格背景截图验证位移方向与幅度正确；P2 用截图对比"玻璃后内容"与"实际内容"的偏差。

---

### R-05 · 低端设备与软件渲染（S2）

**证据**：`renderer/index.ts:1065-1105` `detectSoftwareRenderer()` 专门检测 SwiftShader/llvmpipe；`powerPreference:'low-power'`、`antialias:false` 的注释都在讲省电；每个玻璃元素有一次全屏 blit（`methods-render-glass-pingpong.ts:80-90` 注释称 DPR1.5 下 ~850K 像素）。

**影响**：低端 Android 上 30 fps 以下；`needsRedraw` 一旦泄漏（每帧都 true）会持续 60 fps 渲染 → 发热。

**对策**：
1. 默认开 `usePerElementFbo=true`（PEF 路径，避免全屏 blit）——但注意上游默认是 `false`（`index.ts` `usePerElementFbo = false`）
2. `independentBackdrop=true`（直接采样壁纸，可完全跳过 blit）
3. 限制 dpr（Adapter 写 `renderer.dpr = min(devicePixelRatio, 2)`）
4. 静态页面确保无 rAF 循环（上游只在 `startAnimation` 期间跑，Adapter 不要额外起 rAF）
5. `renderer.perfMonitor.enabled` 仅在调试页打开

**验证**：目标机型上用 `perfMonitor` 记录 `frameMs`、`drawCalls`、`blurPasses`；连续静止 10 s 观察是否仍有渲染（`needsRedraw` 应为 false）。

---

### R-06 · 460px 居中 + fixed canvas 的像素对齐（S2）

**证据**：`.app-shell { max-width:460px; margin:0 auto; overflow-x:hidden }`（`main.css:72-81`）；`.tabbar` 用 `left:50%; transform:translateX(-50%); max-width:460px` 自行同步（`TabBar.vue:31-41`）；`.book-bar` 同样（`BookView.vue:704-716`）。

**影响**：canvas 与 DOM 各算各的居中 → 1–2px 偏差，玻璃边缘出现"半像素描边"，指针命中偏移。

**对策**：
1. Adapter 用 `getBoundingClientRect()` 读**真实**容器尺寸，不用 `460` 常量
2. canvas 的 CSS 尺寸 = 容器 CSS 尺寸；`canvas.width = round(css * dpr)`
3. 若玻璃元素坐标是"相对容器"的，则 `rect.x/y` 直接用容器内坐标；若是"相对视口"，先减去容器左上角

**验证**：P1 用 1px 网格背景 + 截图叠加，检查玻璃边缘与 DOM 边缘是否重合（差值 ≤ 0.5px）。

---

### R-07 · 祖先 `transform/filter` 使 `fixed` 失效（S2）

**证据**：`.app-shell` 有 `overflow-x:hidden`（`main.css:78`）；项目中有 7 处 `backdrop-filter`、多处 `box-shadow`，若未来给 `.app-shell` 加 `transform`/`filter`/`will-change`/`contain`，`TabBar(100)`、`.book-bar(90)`、`.sheet-mask(150)`、`.dialog-mask(160)` 会改为相对该祖先定位。

**影响**：整套 fixed 体系错位，属于"改一行毁一片"的隐形陷阱。

**对策**：玻璃 canvas 挂在 `body` 下（`Teleport to="body"`），并**禁止**给 `.app-shell` 及其祖先添加 `transform/filter/perspective/contain`；在 `main.css` 顶部加注释警示。

**验证**：P1 完成后在 DevTools 里检查 `.app-shell` 的 computed `transform` 为 `none`。

---

### R-08 · 滚动模型冲突（S2）

**证据**：所有页面在 window 滚动（`02` §4），全库 0 个 `scroll` 监听；renderer 自持 `scrollY`（`methods-scroll.ts`），其惯性/边界逻辑假定了"滚动由渲染器驱动"（`methods-animation.ts:325-350`）。

**影响**：
- 若 canvas 固定、DOM 滚动：玻璃不动 → 视觉错位
- 若把 `window.scrollY` 推给 `setScrollY`：renderer 的惯性/边界逻辑与浏览器滚动冲突（会出现双倍滚动、越界回弹）

**对策**：
1. **P1 只做固定层玻璃**（TabBar/book-bar），完全不涉及滚动 —— 零风险
2. P2 起二选一：
   - (a) 页面内容也交给 renderer 自绘（T2，滚动由 renderer 独占），DOM 只留固定元素
   - (b) `setScrollY` 只做"只读同步"，把 `scrollVelocity` 置 0，禁用惯性
3. 不要同时启用浏览器的 `scroll-behavior:smooth` 与 renderer 惯性

**验证**：P2 阶段用长页面（HomeView）对比滚动中玻璃与 DOM 的相对位移，逐帧截图差分。

---

### R-09 · Canvas 文字 vs DOM 文字（S2）

**证据**：上游文字由 Canvas2D 光栅化后上传为纹理（`methods-raster.ts`，含 `wrapText` 对 CJK 逐字断行，`gl-utils.ts:57-97`）；字体族写死 `FONT_FAMILY`（`catalog/constants.ts:29-30`）。

**影响**：同一页面出现"canvas 画的标签"与"DOM 文字"并存时，字重/字距/抗锯齿不一致；中文在小字号下尤其明显。

**对策**：
1. **P1–P2 采用"玻璃自绘 + 文字留 DOM"**：玻璃只提供背景/边缘/折射，标签仍用 DOM 叠在上面（`position:relative`）
2. 若必须用 canvas 文字，统一 `FONT_FAMILY` 与 DOM 的 `--font` 相同，并在 `document.fonts.ready` 后重绘
3. 避免中文 `text-wrap`：`wrapText` 已逐字断行，但要验证标点悬挂

**验证**：P2 截图对比同一串中文在 DOM 与 canvas 下的像素差异；用 `document.fonts.ready` 前后各截一次。

---

### R-10 · 交互归属与手势冲突（S2）

**证据**：上游 canvas 自己处理全部 pointer 事件（`context.tsx:330-348` 的 `onPointerDown/Move/Up`），并强制 `touchAction:'none'`；命中测试在手势层完成（`pointer-handlers.ts:87-140`）。现有 Vue 是 `router-link` / `@click` 的 DOM 交互，全项目 `touch-action` **未使用**（`02` §6.5）。

**影响**：
- canvas 若在上层且不设 `pointer-events:none` → DOM 点击全失效
- canvas 若接管手势但未设 `touch-action:none` → iOS 上滑动被浏览器滚动抢走

**对策**：
1. **P1 让 canvas `pointer-events:none`**：纯视觉层，交互仍由 DOM 处理（成本最低）
2. 需要"玻璃拖拽"（如指示器跟手）时，只在该元素上放一个透明 DOM 热区，或临时把 canvas 设为 `pointer-events:auto` 并在手势结束后还原
3. 若启用 canvas 手势：`touch-action:none` + `preventDefault` 必须成对出现，且不能覆盖弹窗的滚动

**验证**：真机上验证 tabbar 点击、页面滚动、弹窗内滚动三者互不干扰。

---

### R-11 · SDF 纹理 CPU 生成开销（S3）

**证据**：`continuous-mask.ts:168-460`：2× 过采样、POT 上限 1024、两次 chamfer 距离变换（权重 5/7/11）；`renderer/index.ts` 注释称"每个 (w,h,radius,dpr) 组合只生成一次"，但**首次进入页面会同步阻塞**。

**影响**：首帧卡顿 10–40 ms（视元素尺寸），低端设备更明显。

**对策**：
1. 默认 `noContinuousSdf=true`（上游默认，跳过 G 通道距离变换，省约一半 CPU）
2. `capsuleSdfQuality=0.5`（上游默认，纹理边长减半）
3. 只在真正需要胶囊形状的元素上开 `useContinuousSdf`
4. 元素尺寸变化频繁时（窗口 resize）会重新生成 → 需要 `debounce`

**验证**：P1 记录 `performance.now()` 差值（上游已有 `_lastCapsuleGenMs/_lastCapsuleUploadMs` 字段可直接读）。

---

### R-12 · 既有 `VITE_API_TARGET` 可能不生效（S3，与本移植无关）

**证据**：`vite.config.js:5` 用 `process.env.VITE_API_TARGET`，Vite 默认不把 `.env` 注入 `process.env`（需 `loadEnv`）。`.env.example:7` 声称可用。

**影响**：改 `.env` 后 dev proxy 仍指向默认 `127.0.0.1:9000`，排查玻璃问题时误以为是网络问题。

**对策**：改用 `loadEnv(mode, process.cwd(), '')`；或明确只在 shell 里 export。

**验证**：改 `.env` 后打印 proxy 实际 target。

---

### R-13 · `.ts` 混入 JS 工程（S3）

**证据**：目标项目无 tsconfig、无 TS 依赖（`02` §8）；Vite 7 通过 esbuild 转译 `.ts`，不做类型检查。

**影响**：IDE 可能对 `.ts` 报红（无 tsconfig）、`declare module` 跨文件增强可能让 esbuild 输出警告；最坏情况是某个语法（如 `const enum`）不被支持。

**对策**：
1. P0 先跑通（`03` §2 的 vendor 复制 + import）
2. 失败时降级：用 `npx esbuild --loader=ts --target=es2020` 把 vendor 批量转 `.js`（一次性），之后维护 `.js`
3. 可选：加一个 `tsconfig.json` 只为消除编辑器报错，但**不接入 `vue-tsc`**

**验证**：`npm run build` 成功 + 生产包里出现玻璃代码（grep bundle 中的 `precision highp float`）。

---

### R-14 · 弹窗/Toast 层级冲突（S2）

**证据**：现有 `z-index`：TopBar 20 / 公告遮罩 60 / BookBar 90 / TabBar 100 / sheet 150 / dialog 160 / toast 200（`02` §5）。若玻璃 canvas 用单层固定 z-index，无法同时满足"底栏玻璃在 100、弹窗玻璃在 155"。

**影响**：玻璃盖住弹窗文字，或弹窗盖住玻璃导致局部无玻璃。

**对策**：
1. P1：玻璃只服务 TabBar，canvas `z-index:100` 且 `pointer-events:none`；弹窗/Toast 仍在其上（不冲突）
2. P2 起：**每个视觉层一个 canvas**，或把弹窗玻璃画进同一个 canvas 但通过 `renderOnTop`（上游已支持，`types.ts:600`）排到第二趟
3. 明确"玻璃层不参与命中测试"的规则，避免 z-index 与 hit-test 双重复杂

**验证**：打开 BottomSheet/ConfirmDialog/Toast 后逐层截图，确认玻璃与遮罩顺序符合设计。

---

### R-15 · 显存占用（S3）

**证据**：全屏 FBO 至少 10 组（`fboA/B`、`tabsBackdrop`、`wallpaperBlur`、`blurFboA/B`、`highlightMask`、`dialogBackdrop`、`bgOnly`），加 `dsBlurLevels`（pow2 多级）、`elFboCache`（每元素一个）、`backdropBlurCache`（上限 64 项全屏纹理，`index.ts` 字段注释）。

**影响**：460×900 @dpr3 ≈ 1380×2700 ≈ 14.9 MB/张 RGBA；10 组全屏 ≈ **150 MB**，iOS 低内存设备可能被系统回收 context。

**对策**：
1. 限制 `dpr ≤ 2`（150 MB → 66 MB）
2. `backdropBlurCacheMax` 降到 8–16
3. 只在需要时创建 `bgOnlyFbo`/`dialogBackdropFbo`（上游是 `resizeFBOs` 一次性全建，需评估是否改造——属"必须修改"项）
4. 监听 `webglcontextlost` 并重建

**验证**：Chrome `chrome://gpu` / Safari Web Inspector 查看显存；连续切换页面 20 次观察是否 `context lost`。

---

### R-16 · 路由切换的销毁重建代价（S3）

**证据**：`dispose()` 要删约 20 类对象（`methods-dispose.ts:16-155`）；构造函数编译 **19 个 program**（`index.ts:980-1000`），单次约 30–60 ms（**待实测**）。

**影响**：每页一个 canvas 的方案会在路由切换时白屏一瞬。

**对策**：
1. P1 用**全局单 renderer**（常驻），只替换元素列表
2. 必须重建时，用 `v-show` + 预热（进入前 300 ms 创建）而不是 `v-if`
3. 保活池：`dispose` 推迟到 `idle`

**验证**：Performance 面板记录路由切换的 `long task` 数量。

---

### R-17 · 上游同步成本（S4）

**证据**：上游仍在演进（`worklog.md` 40 KB，含大量增量修复）。

**对策**：`vendor/VENDOR.md` 记录来源 `martin65536/liquid-glass-webgl` 的 commit/tag 与本地改动（本项目的要求是"零改动"，所以差异应始终为空）；升级时整目录覆盖 + 跑 P0 验收。

**验证**：`git diff --no-index vendor/ 上游目录/` 应为空。

---

### R-18 · 目标项目无测试无类型（S3）

**证据**：`package.json` 无 test script、无 vitest/jest；无 `tsconfig.json`；无 ESLint 配置。

**影响**：玻璃接入点改动没有任何自动化回归；`setElements`/`id` 约定出错只能靠肉眼发现。

**对策**：
1. 建立 3 个"冒烟脚本"（纯 JS，`node` 直接跑）：元素签名快照、`setElements` diff 断言、preset 几何断言
2. 每个阶段产出"截图基线"（`migration-docs/qa/`），人工 diff
3. 给 Adapter 加 `console.assert`（id 唯一、rect 非负、dpr>0）

**验证**：冒烟脚本在 CI（若有）或本地 `npm run smoke` 通过。

---

### R-19 · iOS Safari 的 `backdrop-filter` + canvas 混排（S3）

**证据**：现有 7 处 `backdrop-filter`（`02` §9.1），其中 5 处缺 `-webkit-` 前缀；Safari 对"大量合成层 + WebGL canvas"的首屏内存较敏感。

**影响**：玻璃与 `backdrop-filter` 同时存在时可能出现闪烁、层顺序错误、滚动时局部不重绘。

**对策**：迁移一处就**删除一处** `backdrop-filter`，不要长期并存；补 `-webkit-` 前缀；用 `will-change` 谨慎（会强制建层）。

**验证**：iOS 真机逐页滚动 + 弹窗开关，录屏检查闪烁。

---

### R-20 · 截图方案的性能悬崖（S2）

**证据**：`html2canvas` 类方案在 460×900 下通常 15–80 ms/次（**待实测**），且会强制同步布局；drawImage 上传 3–6 ms。

**影响**：若误把截图放进滚动/动画循环 → 直接掉到 5–10 fps。

**对策**：
1. 截图**只在路由进入 / 尺寸变化 / 主题切换**时执行
2. 滚动时不重新截图（背景是"冻结的"，这在视觉上可接受，因为玻璃本身是模糊的）
3. 目标形态 T2 完全不截图

**验证**：Performance 面板确认滚动期间无 `toDataURL/Image` 相关长任务。

---

## 3. 待验证问题汇总（跨文档）

| 编号 | 问题 | 所属文档 | 验证手段 | 阻塞阶段 |
|---|---|---|---|---|
| V-01 | Kotlin 原实现参数是否与注释一致 | 01 | git clone `--recursive` 后比对 | 不影响 |
| V-02 | `Kyant-shapes` 与 `continuous-curve.ts` 差异 | 01 | 同上 | 不影响 |
| V-03 | iOS Safari `highp` + 15 sampler 链接结果 | 01/05 | P0 真机 | **P0** |
| V-04 | `gl.uniform1f(undefined, v)` 行为 | 01 | 运行时打点 | P2 |
| V-05 | catalog dp 参数与设计稿一致性 | 01 | 设计确认 | P1 |
| V-06 | `worklog.md` 中记录的已知限制 | 01 | 通读 40 KB | P0 |
| V-07 | dpr=3 在目标设备上的性能 | 01 | P0 实测 | P1 |
| V-08 | BottomSheet 滚动穿透 | 02 | 真机 | 不影响 |
| V-09 | iOS `dvh` + `backdrop-filter` 表现 | 02 | 真机 | P1 |
| V-10 | `VITE_API_TARGET` 是否生效 | 02 | 改 `.env` 观察 | 不影响 |
| V-11 | `SeatMap` 行列上限 | 02 | 读 `data/library` + 后端返回 | P4 |
| V-12 | `dist/` 是否为当前源码构建 | 02 | 比对 hash | 不影响 |
| V-13 | Vite/esbuild 能否直接转译 vendor `.ts` | 03 | P0 步骤 1 | **P0** |
| V-14 | `MAX_TEXTURE_IMAGE_UNITS >= 16` | 03 | P0 步骤 5 | **P0** |
| V-15 | canvas `pointer-events:none` 不影响 DOM 交互 | 03 | P1 真机 | P1 |
| V-16 | fixed canvas 与 460px 容器的像素对齐 | 03 | P1 截图 | P1 |
| V-17 | Canvas2D 渐变与 CSS 渐变的色差 | 03 | P2 截图 | P2 |
| V-18 | AGPL 在校园网服务场景的适用性 | 03 | 法务 | **P0 前** |

---

## 4. 需要项目方决策的三件事

| 决策 | 选项 | 影响 |
|---|---|---|
| **D-1 许可** | ① 接受 AGPL 并开源前端　② 仅内部使用　③ 联系上游授权 | 决定项目是否继续（R-01） |
| **D-2 真实折射的边界** | ① 接受"折射纹理源，不是 DOM 实时"　② 接受把页面背景改为 renderer 自绘 | 决定 P2/P3 的工作量与视觉预期（R-04） |
| **D-3 交互归属** | ① canvas 纯视觉层（DOM 继续接交互）　② canvas 接管手势 | ① 简单稳妥；② 可做"玻璃跟手拖拽"但要重写手势（R-10） |

---

## 5. 建议的验收门（Gate）

| Gate | 时点 | 通过标准（全部满足才进入下一阶段） |
|---|---|---|
| G0 | P0 结束 | ① 生产构建成功　② 目标机型 shader 链接成功　③ 折射可见且方向正确　④ 静止 10 s 无重绘 |
| G1 | P1 结束 | ① 底栏指示器弹簧收敛 ≤ 400 ms　② 3 个 tab 点击/滚动无冲突　③ DOM `backdrop-filter` 已移除　④ 边缘无暗环　⑤ 与 460px 容器对齐 ≤ 0.5px |
| G2 | P2 结束 | ① 滚动中玻璃跟随无抖动　② 文字清晰度与 DOM 基线一致　③ 单页 `frameMs` ≤ 8 ms（中端机）　④ 显存 < 100 MB |
| G3 | P3 结束 | ① 首屏可交互时间不劣于当前基线 +10%　② 无上下文丢失　③ 三个页面的视觉一致 |
