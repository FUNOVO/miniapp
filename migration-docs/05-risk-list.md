# 05 · 技术风险与待验证问题

> 等级定义：**S1** 阻断（不解决无法继续）｜**S2** 高（影响交付质量或工期）｜**S3** 中（需监控）｜**S4** 低（记录备查）
> 每条给出：证据（源码位置）→ 影响 → 对策 → 如何验证。

> **第二轮修订（2026-12-14）**：R-01 由"必然需要开源整个前端"改为"需按整合方式/分发方式/网络服务方式做许可评估"；R-04 由"不可实现"改为"WebGL 不能直接读取任意 DOM 实时像素，但可通过 DOM 采集近似，或把页面视觉迁入 WebGL 场景直接采样"，并明确 A/B/C 三类来源与"最终目标 C"。其余条目与第一轮源码分析未改动。配套方案见 `06-p0-validation-plan.md`。

---

## 1. 风险总表

| 编号 | 风险 | 等级 | 一句话 |
|---|---|---|---|
| R-01 | 上游 **AGPL-3.0** 许可义务 | **S1（法务）** | 需按整合/分发/服务方式评估开源义务，不能一概而论 |
| R-02 | WebGL1 **sampler 预算**（element 程序约 15 个） | S2 | 部分 GPU 链接失败，玻璃直接不显示 |
| R-03 | **预乘 alpha 契约** | S2 | 混合模式写错 → 暗边/发黑/发白 |
| R-04 | **DOM 实时像素不可直接读取** | **S1（产品预期）** | 需用"采集近似"或"WebGL 自绘场景"，最终目标是后者 |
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
| **R-21** | **场景模糊缓存不随场景内容变化失效**（P0 实测） | **S2** | 玻璃显示旧的模糊背景，直到手动清缓存 |
| **R-22** | **真机触摸未验证**（P0 仅为合成 PointerEvent） | S3 | 真实触摸/滚动竞争可能吞手势或误触 |
| **R-23** | **iOS Safari 全链路未验证**（WebGL1 + highp + 15 sampler + `dvh`/安全区） | **S2** | 仅在最坏情况下才暴露的链接/布局问题 |
| **R-24** | **单 canvas 底部舞台 + DOM 文字 + 原生滚动的遮挡矛盾**（第八轮审计） | **S2** | 固定玻璃被滚动 DOM 文字/卡片盖住，或无法保留 DOM 文字层 |
| **R-25** | **单例下 toggle 组残留/继承**（`toggleStates` 无清理 API；`hideTab` 重进首帧会动画） | S2 | P1-2 "首帧直接落位"回归失效 |
| **R-26** | **多元素场景模糊缓存滚动误判定**（`isScrolling` 按元素更新） | S2 | 第二块及以后场景玻璃显示旧模糊背景 |
| **R-27** | **全局 resize / 地址栏伸缩导致整批 FBO 重建** | S2 | 滚动/聚焦输入框时掉帧、闪烁 |
| **R-28** | **全舞台显存/初始化成本**（460×800@DPR2 常驻 FBO ≈65.6 MiB 量级） | S3 | iOS 内存压力/上下文丢失 |
| **R-29** | **单例失败半径扩大**（context lost / init 失败影响全应用玻璃，无自动恢复） | S2 | 所有玻璃同时回退 DOM |
| **R-30** | **全局开关语义冲突**（`setBackgroundColor` 使 independent 失效；`useBlurCache` 不能按路径关闭；`blurCacheMissesPerFrame=1`） | S3 | 多玻璃同屏缺模糊/策略受限 |

> **第四轮更新（2026-12-14）**：新增 R-21（P0 实测发现）、R-22、R-23；R-19 仍为"未验证"，不因 P0 通过而视为已解决。
>
> **第八轮更新（2026-12-14）**：新增 R-24–R-30（P1-3 全局舞台审计，`10-p1-3-global-glass-stage-architecture.md`）；R-21/R-22/R-23 仍开放。
>
> **第九轮更新（2026-12-14）**：P1-3 架构决策收尾完成（`10` §0 D1–D5）。R-24 方向确立为 F4-B（残余视觉关系待原型验证）；R-25 采用 D4 最小按组清理接口（名称待定）；R-26 保留并在 S3 前完成复现与验证（D5）；其余风险保持开放，未标记为解决。**S1 尚未开始。**
>
> **第十一轮更新（2026-12-14）**：S1-A（`d288e82`）与 S1-B 已完成。R-25 的 vendor 最小接口已落地为 `removeToggleGroup(groupId): boolean`（`vendor/VENDOR.md` §3.3），注册表按 owner 自动清理其 groupIds 并经真实 Renderer 验证首帧落位与其他组隔离；R-25 仍需在 S3 底栏迁入常驻 Stage 后做整体迁移回归，暂不标为完全关闭。R-26 **仍未复现/未修复**，仅建立注册表→Host 的场景变更标记与缓存失效所有权边界（未修改 `useBlurCache`、未全局关闭 blur cache），S3 前硬门禁不变。其余风险保持开放，未标记为解决。详见 `12-s1-b-element-registry.md`、`qa/s1-b-tests.txt`。
>
> **第十二轮更新（2026-12-14）**：S1-C 完成。R-26 **已复现但未修复**：两个场景玻璃 + 同帧滚动/内容变化时第二个玻璃命中旧 `scene_*` 缓存，交换玻璃顺序后命中跟随第二个元素；最小修复方案为 render 帧首统一计算滚动标志，待评审并单独登记 vendor patch；S3 门禁仍关闭。R-27 的 resize 防抖（100ms）和 DPR/visualViewport 区分已实现并通过桌面验证，真机地址栏/键盘仍待验证。R-29 增加 Vue 服务在 failed/context-lost/卸载后的安全不可用语义（不提供自动 reinit）。R-30 保持开放。详见 `13-s1-c-viewport-scroll-lifecycle.md`、`qa/s1-c-tests.txt`。
>
> **第十三轮更新（2026-12-14）**：R-26 **已修复**（S1-D）：以最小 vendor 补丁把 scene 模糊缓存的滚动判定改为帧级 `sceneScrollChangedThisFrame`（`index.ts` / `methods-render.ts` / `methods-render-glass-backdrop.ts`），登记于 `VENDOR.md` §3.4 与 `VENDOR-PATCH-R26.diff`；同脚本修复前后对照证明：修复前第二块玻璃命中旧缓存且显示旧色，修复后滚动帧不再查询缓存且玻璃反映新场景内容，静止帧命中行为不变。**S1 随之关闭**，下一轮可进入 S2。R-21 仍开放（scene key 无内容版本，滚动期间内容变化后可能再次命中旧条目，由 Host 的 scene 变化清缓存缓解）；R-27/R-29/R-30 状态不变；另新发现 plain-rect 在 `setBackgroundColor` 路径下首帧后不再重绘，S2 前需单独定位。详见 `14-s1-d-r26-cache-scroll-fix.md`、`qa/s1-d-r26-tests.txt`。
>
> **第十四轮更新（2026-12-14）**：S2 前置渲染正确性修复完成。**R-21 关闭**（renderer 级场景内容版本 `sceneContentVersion`，scene 缓存条目按版本失效，不清缓存、不关 `useBlurCache`、不改 key 格式）；**R-31 关闭**（solid 背景分支解绑纹理单元 0，消除帧缓冲/纹理反馈回路导致 plain-rect 的 draw 被丢弃）；**R-26 回归通过**（2/3 玻璃、交换顺序、静止命中、useBlurCache=true）。资源计数平衡、空闲无 rAF、`/home`→`/book` 回归正常。**S2 前置门禁通过，S2 本身未开始**；R-23/R-27/R-28/R-29/R-30 状态不变（真机项仍待验证）。详见 `15-s2-preflight-render-correctness.md`、`qa/s1-e-preflight-render-correctness.txt`、`vendor/VENDOR.md` §3.5/§3.6。
>
> **第十五轮更新（2026-12-14）**：按审查意见补齐 R-21 的**签名覆盖范围**（S1-F）：场景签名改为**整份元素配置的规范化序列化**（仅排除非视觉字段 `hitRect`/`id`），因此 `enterProgress`/`enterSafeProgress`/`enterStretchFactor`/`scroll`/`clipRect`/`text.maxLines`/`text.icon` 等所有影响像素的字段都会自动纳入；并新增两条运行期通道：表面被 `markElementDirty` 时、驱动表面的 toggle 组动画时自增版本。19 个字段用例逐项验证（影响像素 → 版本自增 + 缓存 miss；`hitRect` → 不失效），toggle track 动画 → 版本自增，玻璃元素变化 → 仍不失效（决策 4）。R-26 与静止命中回归通过。**S2 前置门禁维持通过，S2 仍未开始。** 详见 `16-scene-signature-coverage.md`、`qa/s1-f-scene-signature-coverage.txt`、`vendor/VENDOR.md` §3.7。
>
> **第十六轮更新（2026-12-14）**：**S2-A 完成**（首页 `.quick-stats.card` 迁入全局 Stage，玻璃采样内部 Scene FBO，缓存 key 前缀 `scene_`，像素 [253,254,253,255] 与 Scene 底色自洽；画布其余区域全透明）。新增 vendor 最小补丁 S2-A（可选透明画布 `alpha:true` + 透明 Scene 清屏，登记 `VENDOR.md` §3.8 / `VENDOR-PATCH-S2A.diff`）；Stage 画布 z-index 由 0 改为 1（卡片 DOM 文字仍在 `.home-body` z2 之上）。R-21/R-26/R-31 回归通过（卡片尺寸变化 → 版本自增 + 缓存重建；滚动不触发 setElements；plain-rect 表面逐帧存在）。R-24 方向仍为 F4-B，本轮落地首张卡片，**DOM 文字不参与折射**的限制不变；折射背景目前为扁平底色，视觉变化细微，需在 S2-B 迁入真实页面表面后复核。R-27/R-28/R-29/R-30 状态不变（真机项仍待验证）。详见 `17-s2-a-home-card-migration.md`、`qa/s2-a-home-card-tests.txt`。

**R-21–R-30 状态与处理阶段（第九轮）**

| 编号 | 当前状态 | 对应处理阶段 / 备注 |
|---|---|---|
| R-21 | 开放（P0 实测） | Stage 缓存协调入口（S1 建立，S3 使用）；场景变化统一清缓存 |
| R-22 | 未验证 | 真机阶段（P1/P2 真机 Gate） |
| R-23 | 未验证 | 真机阶段（iOS Safari 全链路） |
| R-24 | **方向已定（D3：F4-B）**；残余视觉关系待原型验证 | S1 记录页面层级未变；S2 表面迁入 Scene；S3 固定玻璃迁移；F4-C 仅 S1 兼容过渡 |
| R-25 | **方向已定（D4）**；接口名称/签名待实施前确认 | S3 迁移底栏前必须落地按 groupId 的最小清理接口并验证首帧落位 |
| R-26 | **保留**；S3 硬门禁：先复现验证再决定策略/最小 patch | S3 前完成 §8.5.3/8.5.4 复现与验证记录；禁止未经验证地全局关闭 blur cache |
| R-27 | 开放 | S1 做 resize/地址栏打点与防抖策略；真机确认 |
| R-28 | 开放（源码推导量化） | S1 显存/首帧监控；真机内存基准 |
| R-29 | 开放 | S1 Host 全局失败回退 + 显式 reinit（不做自动恢复） |
| R-30 | 开放 | S1 全局开关只由 Host 设置；S3 缓存策略与多元素实测 |

---

## 2. 逐条分析

### R-01 · AGPL-3.0 许可（S1，需做许可评估）

**证据**：`package.json` 的 `"license": "AGPL-3.0"`；`LICENSE:1-2` 为 GNU Affero GPL v3。仓库 `miniapp-new/src/components/liquid-glass-webgl/LICENSE` 中已存在一份副本。

**影响**：AGPL-3.0 含有网络交互条款（§13），但**是否触发"整体开源"取决于整合方式**，不能一概而论。至少以下三个变量共同决定义务范围：

1. **代码整合方式**：直接复制源码进前端并打包（强耦合，最可能被视为衍生作品）／作为独立进程/独立页面运行、通过 URL 或 `iframe` 隔离／动态加载且不修改（弱耦合）
2. **分发方式**：仅内部部署／随 App 或静态站点分发给终端用户／公开仓库
3. **服务方式**：是否构成"通过网络与用户交互"（校园网内的预约前端通常属于此列）

**影响面**：若判定为衍生作品且构成网络服务，则需向使用者提供**对应源码**；实务上常见做法是整个前端以 AGPL 发布，或把玻璃能力隔离为独立、可替换的模块并单独开源。

**对策（需业务方/法务共同确认）**：
1. 先完成上表三个变量的书面结论，再决定整合形态（是否隔离为独立页面）
2. 若接受 AGPL：仓库加 `LICENSE` + 在页面/仓库声明源码获取方式
3. 若需宽松授权：联系上游作者（`README.md` 未提供联系方式，可在 GitHub 提 issue）
4. 与 `miniapp-new` 中已有的 122 个文件副本一并纳入评估（同一来源）

**验证**：法务书面结论。**P0 实验（本地 lab 页面、不发布）不受此条阻塞；P2 之后的正式集成前必须落定。**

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

### R-04 · DOM 实时像素不可直接读取（S1，产品预期）

**事实（修正后的准确表述）**：

> WebGL **无法**在着色器里直接读取浏览器中任意 HTML DOM 元素的实时像素——没有这样的 API。
> 但可以通过**额外的 DOM 采集机制近似实现**（把页面渲染成位图后作为纹理上传），也可以**逐步把页面视觉内容迁移到 WebGL 场景**，实现直接纹理采样。

**证据**：上游无 DOM 捕获代码（`grep` 全目录无 `html2canvas/foreignObject/toDataURL`）；`loadWallpaper()` 只接受 URL（`methods-wallpaper.ts:29-64`）；canvas 是"自绘一切"模型（`index.ts:64-69`）。

**三类来源（必须区分，见 `06` §1）**：

| 分类 | 说明 | 成本 | 定位 |
|---|---|---|---|
| A 图片 / Canvas 测试纹理 | 离屏 Canvas 或图片经 `loadWallpaperFromSource()` 注入为 `wallpaperTexture` | 极低 | P0 验证手段（A1） |
| B DOM 页面采集 | 截图位图**同样经 A 的注入通道**上传，可定时刷新 | 15–80 ms/次（待实测），有跨域/时效问题 | **可选过渡，非最终架构依赖** |
| C WebGL 自绘场景 | `plain-rect`/`progressive-blur`/`text` 由 renderer 绘制进场景 FBO，玻璃直接采样 `curTex` | 0 采集、**不经过外部纹理上传** | **最终目标**（P0 的 A2 即验证其核心采样路径） |

**影响**：若把"滚动时玻璃实时折射下方 DOM 列表"当作验收条件，用 B 会掉到 5–10 fps 且背景与滚动不同步；必须走 C（或 C 为主、B 兜底）。

**对策**：
1. 明确"玻璃折射的是**纹理源**"，不是 DOM 本身
2. 采纳 `03` §5.5 的演进表：P0 用 A → P1 离屏背景 → P2 起把卡片/hero 背景改由 `plain-rect` 自绘（C）
3. 不把 DOM 截图作为最终架构的必要依赖；B 仅在"某块内容短期无法重绘又必须被折射"时临时启用
4. 若坚持要"折射列表"，必须把列表的**背景层**（卡片底色/分隔线）也纳入纹理源或被自绘

**验证**：P0 用网格 + 色块图案验证位移方向与幅度（`06` §9）；P2 用截图对比"玻璃后内容"与"实际内容"的偏差。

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
1. P1：玻璃只服务 TabBar，canvas `z-index:99`（位于 DOM 底栏 100 之下）且 `pointer-events:none`；弹窗/Toast 仍在其上（不冲突）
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
3. 目标形态 C（WebGL 自绘场景）完全不截图

**验证**：Performance 面板确认滚动期间无 `toDataURL/Image` 相关长任务。

---

### R-21 · 场景模糊缓存不随场景内容失效（S2，P0 实测）

**证据**：
- 非独立玻璃（`independentBackdrop:false`）且 `blurRadius >= 0.5` 时，`resolveBackdropTex()` 走场景模糊分支，缓存 key 为 `scene_<elementId>_<qRadius>`（`src/liquid-glass/vendor/renderer/methods-render-glass-backdrop.ts:394-430`），**key 不含场景内容版本**；
- `setElements()` 只按元素签名/`elFboCache` 处理脏标记（`methods-elements.ts:207-215`），**不会**清 `backdropBlurCache`；
- P0 S6 实测：暂停动画后把场景条 `p0-bar-top` 改为 magenta，玻璃内像素仍为 amber；调用 `clearBackdropBlurCache()` + `requestRender()` 后才变为 magenta（`07` §6）。

**影响**：任何"场景自绘内容变化 + 玻璃 blur>0"的组合都会显示旧背景，表现为"改了颜色/文字却不变"，且很难与 shader 问题区分。

**对策**：
1. Vue Adapter 在场景内容变化后调用 `renderer.clearBackdropBlurCache()`，再 `requestRender()`；
2. 对持续动画的场景（滚动、进度条）设 `renderer.useBlurCache = false`；
3. 独立玻璃（`independentBackdrop:true`）不受影响：其 `wallpaper_*` 缓存在 `loadWallpaperFromSource()` 内已被清除；
4. `isBottomTabIndicator` / `isToggleKnob` 被 `shouldUseSeparableBlur()` 硬排除（`methods-render-glass-backdrop.ts:49`），永不进入该缓存。

**验证**：P1 接入底栏后用"改场景色 → 看玻璃是否即时更新"复测；`07` §6 已有可复用的探针方法。

**第十四轮更新（S1-E，2026-12-14）**：**R-21 已修复并关闭**。根因是 scene 缓存 key 不含内容版本：旧条目在内容变化后仍然存在，滚动期间因跳过缓存而看不见，但滚动停止后会被重新命中。修复方式为 renderer 级**场景内容版本**（`sceneContentVersion`）：非玻璃表面元素（plain-rect/progressive-blur/text）增删改、背景色变更、壁纸变更时自增；scene 缓存条目记录生成时的版本，版本失配即视为 miss（不删缓存、不关 `useBlurCache`、不改 key 格式）。玻璃元素变化不参与版本计算（保留决策 4）。实测：不滚动改色→玻璃立即显示新内容；滚动期间改色→滚动帧显示新内容；停止滚动后仍为新内容且不再命中旧条目；仅玻璃元素变化时 scene 缓存命中数不变。详见 `15-s2-preflight-render-correctness.md` 与 `vendor/VENDOR.md` §3.6。残留：运行期非配置驱动的表面重绘不改变签名，仍需上层显式失效。

**第十五轮更新（S1-F，2026-12-14）**：**签名覆盖范围已补齐**（审查意见闭环）。原签名只覆盖 rect/颜色/少数字段，`enterProgress`/`enterSafeProgress`/`enterStretchFactor`/`scroll`/`clipRect`/`text.maxLines`/`text.icon` 等会影响实际绘制的字段未纳入，存在“未来新增字段再次漏掉”的风险。修复：① 非玻璃表面的签名改为**整份元素配置的规范化序列化**（键排序、排除非视觉字段 `hitRect`/`id`），以后新增绘制相关字段自动纳入；② 新增运行期通道：表面被 `markElementDirty`（按压着色/动画填充/文本重栅格化）与驱动表面的 toggle 组动画（轨道颜色/填充宽度/tab 内容缩放）时自增版本。逐字段验证 19 项：影响像素的字段全部“版本自增 + 缓存 miss”，`hitRect` 不失效；玻璃元素变化仍不失效（决策 4）；R-26 与静止命中回归通过。剩余风险：动画表面会逐帧失效缓存（正确但成本需在 S2 规模下评估）、规范化签名开销随元素数线性增长。详见 `16-scene-signature-coverage.md`、`vendor/VENDOR.md` §3.7。

---

### R-22 · 真机触摸未验证（S3）

**证据**：P0 的触摸验证使用 `new PointerEvent('pointerdown', {pointerType:'touch'})` 合成事件（`07` §7），未在真实触摸屏上运行；当前项目全局未使用 `touch-action`（`02` §6.5），仅 lab 页的 canvas 设置了 `touch-action:none`。

**影响**：真机上可能出现：滚动与按压竞争、`pointercancel` 频繁触发、iOS 上 300ms 点击延迟/双击缩放干扰、按下后拖动页面导致 press 状态卡住。

**对策（P1 前）**：在真机（Android Chrome + iOS Safari）验证：底栏点击、页面滚动、按压反馈三者互不干扰；需要时在底栏区域加 `touch-action: manipulation`，在 canvas 区域加 `touch-action: none`。

**验证**：P1 Gate 增加真机触摸项，不得以合成事件替代。

---

### R-23 · iOS Safari 全链路未验证（S2）

**证据**：P0 仅在 Windows Chromium（ANGLE/NVIDIA）上验证：`WebGL 1.0`、`MAX_TEXTURE_IMAGE_UNITS=16`、19/19 Program 链接（`07` §2）。iOS Safari 的 WebGL1 实现、`highp` 支持、sampler 上限、`dvh`、安全区、`backdrop-filter` 合成均未实测（与 R-19 相关但范围更大）。

**影响**：可能出现 program 链接失败、玻璃发黑、底栏高度/安全区错位、canvas 与 DOM 合成层闪烁。

**对策（不假装已解决）**：
1. 在 iOS Safari 上跑 `06` §9 的 8 条验收（至少 A1 + 按压 + dispose）；
2. `host.inspect()` 打印 `MAX_TEXTURE_IMAGE_UNITS` 与链接结果，<16 时启用 sampler 裁剪方案；
3. 底栏 canvas 的高度/安全区必须实测（`getBoundingClientRect` / `getComputedStyle(paddingBottom)`），不要写死。

**验证**：P1 真机 Gate；未通过前不得宣称 iOS 可用。

---

### R-24 · 单 canvas 底部舞台 + DOM 文字 + 原生滚动的遮挡矛盾（S2，第八轮审计）

**证据**（`10` §6.4）：
- Renderer 强制 `alpha:false`（`vendor/renderer/index.ts:970-972`）→ canvas 不透明；
- 单页既有原生 window 滚动（已确认决策 2），又有 canvas 之上的 DOM 文字（已确认决策 3）；
- 若统一舞台 canvas 置 z0（视觉底层），`.page-layer`（z1）中随滚动穿过视口底部的 DOM 文字/卡片会画在固定玻璃之上；若 canvas 置顶则整页被不透明 canvas 覆盖；若裁剪页面层则需改为内部滚动，冲突决策 2。

**影响**：底栏/固定玻璃无法在不改变决策 2/3 的前提下安全迁入单 canvas 舞台；强行迁移会出现文字压玻璃、玻璃被卡片盖住或页面被盖。

**对策**：先做决策（`10` §13 Q1）：F4-A 页面层裁剪（需改滚动模型）、F4-B 文字提前入 Scene、F4-C 过渡期保留 P1-2 小 canvas（舞台先服务页面玻璃）、F4-D clip-path（不推荐）。未决策前不迁移底栏。

**验证**：最小原型在 `/book` 滚动到底部截图检查，必要时用真机复测。

**第九轮更新（D3）**：方向已定为 **F4-B 家族**——页面主要视觉表面（背景/卡片/色块/面板/固定条底色）逐步进入 Scene，DOM 文字/图标/交互保留在 Canvas 上层且明确不参与折射（`10` §6.4.3）；不要求第一阶段迁移全部文字（S4 可选）。F4-C 仅允许 S1 兼容过渡、**不是最终架构**；F4-A/F4-D 不采用。残余：固定玻璃与滚动 DOM 文字的视觉关系需 S1/S2 原型截图记录（`10` §6.4.4），不阻断方向。

---

### R-25 · 单例下 toggle 组残留/继承（S2）

**证据**：`toggleStates` 为实例级 `Map<groupId, state>`（`index.ts:98`），全 vendor 无 `toggleStates.delete/clear`；`setElements` 移除元素只清 `buttonStates/fgTextures/fgDirtyIds/elFboCache`（`methods-elements.ts:156-166`）；`ensureToggleState` 已存在时不重置 `fraction/targetFraction`（`methods-toggle.ts:96-100`）。P1-2 的"hideTab 返回首帧落位"依赖卸载销毁 renderer（`[已验证-P1]`）。

**影响**：单例后从 hideTab 返回 `#/mine` 时，`setTabSelected(2)` 会从上次 fraction 动画过去，破坏 P1-2 验收项；长期使用唯一 groupId 时 JS 状态增长。

**对策**：稳定 groupId；评估最小 vendor API（`resetToggleGroup/removeToggleGroup`）并登记 `VENDOR.md`；或明确接受行为变更并修改验收。不得直接操作内部 `renderer.toggleStates` 作为长期方案。

**验证**：单例场景下 `#/book → #/checkin → #/mine`，读取首帧 `fraction/target/animRafId`。

**第九轮更新（D4）**：确认设计**最小化按 groupId 的状态清理接口**（名称/签名实施前确认，如重置单组或移除单组，两者语义见 `10` §9.4.3）；不得清空整个 `toggleStates`、不得影响其他仍注册组件、必须保留 P1-2 首帧直接落位行为；若需 vendor patch 必须单独评审并登记 `VENDOR.md`。该项在 S3 迁移底栏前必须落地并验证；S1 阶段旧底栏仍用独立 canvas，暂不受影响。

**第十一轮更新（S1-B，2026-12-14）**：已实施最小 vendor patch `methods-toggle.ts` 的 `removeToggleGroup(groupId): boolean`（仅 `toggleStates.delete(groupId)`，登记 `VENDOR.md` §3.3 与 `VENDOR-PATCH-S1B.diff`）。`GlassElementRegistry` 按 owner 推导 groupIds，unregister/update 移除引用时由 Host 在完整表 `setElements` 后逐组清理，不触碰其他组、元素状态与 GL 资源；真实 Renderer 验证删除后重新 `setTabSelected` 首帧 `fraction=target=index, animRafId=null`，旧 P1-2 底栏回归正常。**状态：接口与隔离行为已验证；S3 将 TabBar 迁入常驻 Stage 后的整体首帧/往返回归仍待完成，R-25 暂保持开放直到该迁移验收。**详见 `12-s1-b-element-registry.md` §7 与 `qa/s1-b-tests.txt`。

---

### R-26 · 多元素场景模糊缓存滚动误判定（S2）

**证据**：`resolveBackdropTex` 在每次元素调用中执行 `isScrolling = scrollY !== _lastBlurCacheScrollY` 并立即更新 `_lastBlurCacheScrollY = scrollY`（`methods-render-glass-backdrop.ts:419-420`）；场景缓存 key 不含内容版本（`:430` 附近）。同帧第一个场景玻璃判定"滚动中"跳过缓存后，第二个场景玻璃看到相等→可能命中滚动前的旧缓存。`[源码推导]`，待复现。

**影响**：多块场景采样玻璃 + 原生滚动时，可能只有第一块实时更新，其余显示旧模糊背景。

**对策**：写最小复现（2 块 `independentBackdrop:false` + `blurRadius≥0.5` 玻璃，滚动 1px 读像素/命中）；确认后评估"每帧统一计算滚动标志"的小 patch，或滚动期禁用缓存并实测代价（注意 `useBlurCache` 是全局开关，见 R-30）。

**验证**：见 `10` §13 Q3。

**第九轮更新（D5）**：**保留 R-26，未修复**。已明确要求（`10` §8.5.3–8.5.6）：S3 启动前必须完成最小复现（2 个场景玻璃 + 场景色块 + 滚动/改色；两组缓存 key 与像素记录）、区分缓存命中与场景更新、验证第二块玻璃是否采样旧场景；按场景给出可用/应关闭缓存策略；Stage 统一管理失效入口。**不得把"关闭全部 blur cache"作为未经验证的最终方案**；未完成验证不得进入 S3。

**第十一轮更新（S1-B，2026-12-14）**：S1-B 只落地缓存所有权边界——`GlassElementRegistry` 不调用任何缓存 API，仅生成 `sceneChanged` 标记；Host 仅在 scene 层元素提交变化成功后调用一次 `clearBackdropBlurCache()`。未修改 `useBlurCache`（保持默认 true，未全局关闭缓存），未按元素 id 清缓存，未实现滚动/动画/多玻璃缓存策略，**R-26 未复现、未修复、未宣称解决**；S3 前复现验证硬门禁不变。详见 `12-s1-b-element-registry.md` §8。

**第十二轮更新（S1-C，2026-12-14）**：**R-26 已复现，仍未修复**。真实 Renderer（两个场景色块 + gA/gB 两个 `independentBackdrop:false`、`blurRadius=8`、scene cache 开启）在同帧“改 B 色块 + `setScrollY(2)`”时，日志仅出现第二个玻璃 `scene_gB_8_k` 命中旧缓存，gB 像素保持旧蓝；交换玻璃顺序后命中变为 `scene_gA_8_k`，证明缺陷为逐元素 `_lastBlurCacheScrollY` 判定（`:419-420`），与 id 无关。未修改 `useBlurCache`，未以全局关缓存掩盖。最小修复建议：render 帧首统一计算 `sceneScrollChangedThisFrame`，`resolveBackdropTex` 只读该标志；属于极小 vendor patch，需评审并登记 `VENDOR.md`。**S3 启动前必须完成修复或经实测的替代策略验证；本轮不得宣称解决。**证据见 `qa/s1-c-tests.txt` §六。

---

### R-27 · 全局 resize / 地址栏伸缩导致整批 FBO 重建（S2）

**证据**：`resize()` 在 canvas 尺寸变化时调用 `resizeFBOs`，删除并重建全部持久 FBO（dpr1 17 / dpr2 19 个），清 `elFboCache`、`markAllDirty`、必要时清 blur cache（`methods-wallpaper.ts:319-358`；`methods-fbo.ts:96-246`）。舞台高度若取 `100dvh`，移动端地址栏伸缩/键盘会触发。

**影响**：滚动或聚焦输入框时重复重建 FBO → 掉帧/闪烁；反复分配释放带来 GC/显存抖动。

**对策**：高度策略（固定高度/阈值防抖）需真机验证；避免在滚动中因地址栏变化反复 resize；`[待真机验证]`。

---

### R-28 · 全舞台显存/初始化成本（S3）

**证据**：`10` §10 估算（源码推导）：全分辨率 FBO 11 张 + 降采样池/legacy，总等价 ≈11.7 张；460×800 时 DPR1 约 16.5 MiB、DPR1.5 约 36.9 MiB、DPR2 约 65.6 MiB（仅常驻 FBO）；另加 wallpaper、blur cache、continuousSdfPool（如 388×64 容器 @quality .5 约 1 MiB/种）、fg 纹理等。`[已验证-P1]` 小画布 460×81.5 实测创建 19 个 framebuffer，与模型一致。**未在 iOS 真机测量。**

**影响**：低内存 iOS 设备可能内存回收/上下文丢失；初始化 19 Program + FBO 分配耗时可观（未做冷启动基准）。

**对策**：dpr 上限 2（已用）、减少 SDF 尺寸种类、懒创建/释放；真机做内存与冷启动基准；未测前不宣称安全。

---

### R-29 · 单例失败半径扩大（S2）

**证据**：Renderer 无 context lost 处理（全 vendor grep 无 `webglcontextlost`）；P1-1 的失败回退是组件级（`use-glass-tabbar.js` `fail()`）。单例后 init 失败/context lost 会让所有玻璃同时不可用。

**影响**：一次失败影响全应用玻璃组件；若不处理会留下"半死"renderer 继续被调用。

**对策**：Host 统一监听 context lost（`preventDefault` + 进入 `failed`）、广播给所有 adapter 回退 DOM、拒绝后续 renderer 调用；显式 `reinit()`；不做自动恢复（沿用 P1-1 约定）。

---

### R-30 · 全局开关语义冲突（S3）

**证据**：
- `setBackgroundColor(color)` 非空 → `independent` 恒 false（`methods-render-glass-transform.ts:294-295`）→ S1 若用 backgroundColor 作底图会改变所有独立玻璃的采样路径；
- `useBlurCache` 是全局开关（`index.ts:286`），无法只关 scene 路径而保留 independent 缓存；
- `blurCacheMissesPerFrame = 1`（`index.ts:529`）全局共享，多玻璃同帧 miss 时后到者退化为不模糊（`:232-235,441-444`）。

**影响**：S1/S3 迁移时若组件/页面各自改全局开关会互相破坏；多玻璃同屏冷启动首帧质量下降与性能取舍困难。

**对策**：所有全局字段只允许 Host 修改；S1 用 wallpaper 纹理而非 `setBackgroundColor`；缓存策略按 `10` §8.5 审查后再实施；多玻璃场景预热/分帧策略留待 S3 实测。

**验证**：`10` §13 Q3、Q4、Q6。

---

### R-31 · 非玻璃场景元素在 backgroundColor 路径下首帧后不再重绘（S2 前必须定位）

**第十三轮发现（2026-12-14）**：真实 Renderer 实测发现，当使用 `setBackgroundColor(...)`（而非 `loadWallpaperFromSource()` 注入 wallpaper）作为背景时，非玻璃 scene 元素（`kind:'plain-rect'`）**只在第一帧被绘制**：首帧 fboA 中该区域为色块颜色，第二帧起恢复为背景色；调用 `markAllDirty()` 后仍复现（`dirtyElementIds` 为空、`allDirty` 已生效）。同一场景改用 wallpaper 路径则每帧正常重绘，颜色变更立即可见。

**影响**：S2“页面背景/卡片/面板等视觉表面进入 Scene”若走 backgroundColor 路径，场景表面可能只在首帧可见；也影响 R-21 的场景内容变更验证口径（此前 P0/P1 的场景色变更实验使用 wallpaper 路径）。

**证据与范围**：`migration-docs/qa/s1-d-r26-tests.txt` §五；该现象与 S1-D 的 R-26 补丁无关（补丁仅涉及滚动判定，未触及 plain-rect/背景绘制路径，补丁前后表现一致），本轮未做额外 vendor 改动。

**对策**：S2 开始前单独定位（优先比较 `renderBackground()` 的两条路径在 GL 状态/绘制顺序上的差异）；在此之前，Stage 的 Scene 底图继续使用 wallpaper 纹理注入（S1-C 已遵循），避免依赖 `setBackgroundColor`。

**验证**：S2 首个场景表面落地前，用“改色 → 连续两帧读 fboA”的用例确认非玻璃表面逐帧重绘。

**第十四轮更新（S1-E，2026-12-14）**：**R-31 已定位并修复，关闭**。根因不是绘制逻辑，而是 **WebGL 帧缓冲/纹理反馈回路**：`renderBackground()` 的 `backgroundColor` 分支不重绑纹理单元，上一帧末尾的 `drawCopy(curTex)` 把场景纹理 `fboATex` 留在单元 0；下一帧绑定 `fboA`（其附件正是该纹理）后，plain-rect 程序（其 `uContinuousSdf` sampler 默认在单元 0）的 draw 命中反馈回路并被 WebGL **静默丢弃**。wallpaper 分支会重绑单元 0，故不复现。修复仅一处：`methods-render-background.ts` 的 solid 分支在 `drawSolidFill()` 前解绑单元 0。实测：单/多 plain-rect 连续三帧一致、改色/改位置尺寸正确更新、wallpaper 路径不受影响、玻璃能正确采样、滚动/resize/清缓存后仍正常。详见 `15-s2-preflight-render-correctness.md` 与 `vendor/VENDOR.md` §3.5。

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
| V-18 | AGPL 义务的实际范围（整合方式 + 分发方式 + 网络服务） | 03 | 法务书面评估 | **P2 前**（不阻塞 P0） |
| V-19 | 底栏 canvas 的覆盖范围与按压溢出（指示器 78px vs 栏高 66px） | 08 | P1 浏览器截图 | P1 |
| V-20 | 真机触摸能否复用 P0 合成事件结论（R-22） | 08 | Android/iOS 真机 | P1 |
| V-21 | iOS Safari 的 WebGL1/sampler/安全区（R-23） | 08 | iOS 真机 | P1 |
| V-22 | 单 canvas 底部舞台与 DOM 文字/滚动的遮挡方案（R-24）：F4-A/B/C/D 取舍 | 10 | 最小原型 + `/book` 滚动截图 | P1-4 前 |
| V-23 | 单例下 toggle 组重置/清理是否需最小 vendor patch（R-25） | 10 | 单例模拟：`#/book → #/checkin → #/mine` 首帧 fraction | P1-4b 前 |
| V-24 | 多元素场景模糊缓存滚动误判定是否复现（R-26） | 10 | 2 块场景玻璃 + 滚动 1px 读像素 | S3 前 |
| V-25 | 舞台 `100dvh` 在地址栏/键盘/横竖屏下的 resize 次数与帧耗（R-27） | 10 | 真机滚动/聚焦/旋转 | S1 前 |
| V-26 | 全舞台显存与冷启动耗时（R-28） | 10 | 真机内存基准 + `performance.now()` 打点 | S1 前 |

---

## 4. 需要项目方决策的三件事

| 决策 | 选项 | 影响 |
|---|---|---|
| **D-1 许可** | ① 按评估结论接受 AGPL（隔离模块或整体开源）　② 仅内部使用并确认边界　③ 联系上游取得授权 | 决定 P2 之后的集成形态，不阻塞 P0（R-01） |
| **D-2 真实折射的边界** | ① 接受"折射纹理源，不是 DOM 实时"　② 接受把页面背景改为 renderer 自绘 | 决定 P2/P3 的工作量与视觉预期（R-04） |
| **D-3 交互归属** | ① canvas 纯视觉层（DOM 继续接交互）　② canvas 接管手势 | ① 简单稳妥；② 可做"玻璃跟手拖拽"但要重写手势（R-10） |

**第八轮新增待决策**：

| 决策 | 选项 | 影响 |
|---|---|---|
| **D-4 单 canvas 舞台与 DOM 文字的遮挡处理（R-24）**（**第九轮已决定：F4-B 方向**） | 页面主要视觉表面（背景/卡片/色块/面板）逐步进入 Scene；DOM 文字/图标/交互保留在 Canvas 上层且不参与折射（文字迁移为可选 S4）；**F4-C 仅 S1 兼容过渡、不是最终架构**；F4-A/F4-D 不采用 | 决定 P1-3 落地顺序与 P1/P2 的视觉边界；见 `10` §0 D3 / §6.4；残余（固定玻璃与滚动 DOM 文字）在 S1/S2 原型截图验证 |

---

## 5. 建议的验收门（Gate）

| Gate | 时点 | 通过标准（全部满足才进入下一阶段） |
|---|---|---|
| G0 | P0 结束 | ① 生产构建成功　② 目标机型 shader 链接成功　③ 折射可见且方向正确　④ 静止 10 s 无重绘 |
| G1 | P1 结束 | ① 底栏指示器弹簧收敛 ≤ 400 ms　② 3 个 tab 点击/滚动无冲突　③ DOM `backdrop-filter` 已移除　④ 边缘无暗环　⑤ 与 460px 容器对齐 ≤ 0.5px |
| G2 | P2 结束 | ① 滚动中玻璃跟随无抖动　② 文字清晰度与 DOM 基线一致　③ 单页 `frameMs` ≤ 8 ms（中端机）　④ 显存 < 100 MB |
| G3 | P3 结束 | ① 首屏可交互时间不劣于当前基线 +10%　② 无上下文丢失　③ 三个页面的视觉一致 |

---

## 第十七轮更新（S2-B Hero 渐变迁移，2026-12-15）

> 仅追加当前状态，不修改历史结论。实现细节见 `18-s2-b-hero-background-migration.md`，证据见 `qa/s2-b-hero-background-tests.txt`。

| 编号 | 当前状态 |
|---|---|
| R-21 / R-26 / R-31 | **回归通过**：S2-B 未改缓存判定机制；新增 gradient/cornerRadii 字段进入 S1-F 全配置签名（渐变参数变化 version 3→4，像素更新）；R-31 solid 路径三帧稳定且 gradient uniform 不污染 solid；R-26 滚动帧 `.get`=0、像素为新内容，静止帧命中正常；`useBlurCache` 保持 true |
| R-24（F4-B 残余） | 首页 Hero 渐变已入 Scene（第 2 个真实表面）；玻璃采样到 Hero 渐变；DOM 文字/按钮/`::after` 保留上层不参与折射；其余表面/页面未迁移 |
| R-27 / R-28 | 桌面/模拟 DPR2/3 与 resize 已复测通过；真机显存/地址栏/软键盘仍未验证 |
| 新增 | Hero CSS 渐变由 S2-B 最小 vendor 补丁表达（linear/radial + ≤3 stops）；不支持 conic/repeating/任意多 stop；径向透明停止以同色 alpha=0 近似（抽样与 CSS 差 ≤1/255）；两适配器同一布局变化可能产生 2 次提交（已知小开销） |

---

## 第十八轮更新（S2-C 首页第二个玻璃卡片迁移，2026-12-15）

> 仅追加当前状态，不修改历史结论。实现细节见 `19-s2-c-home-glass-card-migration.md`，证据见 `qa/s2-c-home-glass-card-tests.txt`。

| 项 | 当前状态 |
|---|---|
| 迁移目标 | 首页 `.next-card.card`（下一场预约真实业务卡片，单卡条件展示）；未选择「选择区域」（外层无视觉容器，内部动态列表/错误占位） |
| 上游 glass-shape | 复用 kind='glass-shape' + Renderer/Shader；`independentBackdrop:false` 采样内部 Scene FBO；参数 surface α0.08 / refraction 18,-28 / blur 8 / saturation1.15 / depthEffect / chromatic / highlight mode2 white .55 / 内外阴影；未新增 vendor 补丁 |
| R-21 / R-26 / R-31 / c3d570e | 回归通过；`useBlurCache=true` 未变；路由往返 5 次无 GL_INVALID/feedback，无重复 owner，同 Stage Canvas/Renderer |
| 适配器加固 | `use-glass-scene-card.js` 支持完整 glass 参数（S2-A 默认不变）、组件 ref `$el`、条件卡片出现/消失 watch+必连性兜底、register/update 返回值检查、scene/glass 双 owner 部分注册失败回滚清理；部分注册失败测试通过 |
| 视觉限制 | 卡片后方真实场景仅为纯色 #f4f6f3，无法观察图案折射变形；高透明（内部 245 vs 底色 244，非白 255）、白色边缘高光、阴影与圆角已体现；未伪造背景 |
| 已知策略限制 | 上游 `blurCacheMissesPerFrame=1` + 按需渲染：多场景玻璃首帧仅第一个玻璃写入 blur cache，next-card 首帧 deferred；隔离 Renderer 验证其 scene_ 缓存写入/命中/内容失效；未修改全局缓存策略 |
| 资源 | Stage Renderer 1 / Context 1；总 DOM canvas 2（Stage + 旧底栏过渡）；owners 5；Scene 元素 6；卸载 texture 47/47、framebuffer 40/40、program 40/40、buffer 2/2；空闲 rAF 0 |
| 未验证 | iOS Safari、真机触摸/滚动、真实设备 DPR/地址栏/软键盘/显存、低端 GPU、多玻璃同屏滚动成本（[待真机验证]） |

---

## 全局视觉更新（Sunset Ivory 全站背景，2026-12-15）

> 仅追加当前状态，不修改历史结论。实现与验证见 `20-global-sunset-ivory-background.md`、`qa/sunset-ivory-background-tests.txt`。

| 项 | 当前状态 |
|---|---|
| 全局背景架构 | 新增 `global:sunset-ivory-background` owner（layer=scene，seq=1，App/Stage 常驻）；3 个 plain-rect（#F5F5F0 暖白底 + 右上 #F2D9B8 径向光晕 + 左下 #E9C69D 径向光晕，S2-B gradient Shader）；无新增纹理/FBO/vendor 补丁 |
| 页面覆盖/层叠 | `.page { position:relative; z-index:2 }` 置于 Stage(z1) 之上；body/.app-shell 使用同参数 Sunset Ivory CSS 回退；Home 卡片设 `includeBackdrop:false` 移除旧 #f4f6f3 扁平 backdrop，玻璃采样全局 Scene 背景 |
| Scene 验证 | 独立 Renderer Scene FBO 像素：topRight [244,234,219]、center [245,243,238]、bottomLeft [242,233,219]（alpha255）；glass-shape 在背景上 fboB [246,245,239] 且背景改青绿后变 [32,140,128]，sceneContentVersion 1→2 |
| 路由/生命周期 | 5 次首页↔选座往返：global owner seq=1 始终存在、无重复；同 Stage Canvas；Canvases 2（Stage+旧底栏过渡）；hideTab 路由 1；RendererCreated=1/Disposed=0；无 Feedback/GL_INVALID |
| 异常回退 | Stage 初始化失败与 Context Lost：canvas 移除、CSS Sunset Ivory 生效、Hero/卡片 DOM 回退正常、旧底栏正常；无重复注册背景 |
| 资源 | 无新增 GL 资源；卸载 texture 44/44、framebuffer 38/38、program 40/40、buffer 2/2；空闲 rAF 0；useBlurCache=true |
| 已知限制 | 旧底栏 P1 过渡 canvas 仍在（非 S3 范围，总 DOM canvas=2）；真机/iOS/性能未验证；Mine/Detail/CheckIn QA 使用本地测试 token（API 500 空态） |

## S3 · 2026-12-16

S3 已消除生产双 Renderer。R-21、R-26、R-31 与透明路由返回复测通过。底栏在场时提高冷帧模糊预算，需真机评估多玻璃 GPU 成本和 DOM 裁切。Context Lost 仍有非底栏 Registry 条目残留。详见 [S3 QA](qa/s3-tabbar-global-stage-tests.txt)。
