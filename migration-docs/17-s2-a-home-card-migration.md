# 17 · S2-A 首页首个真实玻璃卡片迁移 · 实施与验收记录

> 第十六轮交付。在 S1 全局 Stage 架构（Host / Registry / Scene FBO / 视口滚动协调 / R-21·R-26·R-31 修复）之上，完成 **S2-A**：把首页一张真实业务卡片的视觉表面交给全局 WebGL Stage 绘制，玻璃采样内部 Scene FBO。
> 验收记录：`migration-docs/qa/s2-a-home-card-tests.txt`；截图：`migration-docs/qa/s2-a-home-*.png`；vendor 登记：`src/liquid-glass/vendor/VENDOR.md` §3.8。
> 本轮**未开始 S2-B**，未迁移其它卡片 / Book / Mine / TabBar，未修改业务 API 与路由结构。

---

## 0. 结论摘要

| 项 | 结果 |
|---|---|
| 迁移对象 | 首页 `HomeView.vue` 的 `.quick-stats.card`（“今日空闲座位 / 开放区域 / 天可预约”统计条） |
| 是否由全局 Stage 绘制 | **是**：同一张全局 canvas（`#glass-stage`）内绘制，玻璃采样 renderer 内部 Scene FBO（缓存 key 前缀 `scene_`） |
| DOM 文字/按钮 | 保留在 DOM 并正常显示在画布之上；点击/交互未被画布拦截（画布 `pointer-events:none`） |
| Canvas / Renderer 数量 | 未增加：仍是 1 个全局 Stage canvas + 1 个历史底栏 canvas；Stage 仍只有 1 个 Renderer / 1 个 Context |
| R-21 / R-26 / R-31 | 回归通过（见 §6、§7） |
| 滚动 / 路由 | 通过（滚动同步、卡片随滚动移动；离开首页即注销，返回即重注册） |
| 性能退化 | 未发现；静止帧 rAF 0，缓存命中与失效行为正常 |
| 未解决问题 | 见 §9（DOM 文字不参与折射、背景为扁平色、Stage 失败后注册表残留等） |

---

## 1. 为什么选这张卡片

| 候选 | 结论 |
|---|---|
| `.quick-stats.card`（统计条） | **选中**：真实业务卡片、始终可见、纯展示无交互、边界清晰（radius 18、阴影明确） |
| `.hero` | 否：含 CTA 按钮与整块渐变，迁移会改变首页主视觉，超出“单卡片”范围 |
| `.next-card` / `.notice` | 否：依赖后端数据，可能不存在，截图无法稳定复现 |
| `.area-row` | 否：列表批量迁移，本轮明确禁止 |

---

## 2. 实现结构

```
App.vue
└── GlassStage.vue  (S1-A，全局单 Stage)
      └── .glass-stage (fixed, 460×100dvh, z-index 1, pointer-events:none, visibility 可见时 ready)
            └── .stage-surface
                  └── canvas#glass-stage   ← 全局唯一 Stage 画布（透明：alpha:true）
                        └── GlassRendererHost
                              ├── #registry (S1-B)
                              │     ├── owner home:quick-stats:scene  (layer scene)
                              │     │     └── plain-rect '…:backdrop'  页面底色表面（被折射物）
                              │     └── owner home:quick-stats:glass  (layer page-glass)
                              │           └── glass-shape '…:glass'     玻璃体（采样 Scene FBO）
HomeView.vue
└── .quick-stats.card  ← DOM 只保留文字/布局；背景与阴影交给 WebGL
      (data-glass-scene="on" 时 background:transparent; box-shadow:none)
```

### 2.1 新增/修改文件

| 文件 | 说明 |
|---|---|
| `src/liquid-glass/adapter/use-glass-scene-card.js` | **新增**：把一个 DOM 元素的视觉表面注册到全局 Stage 的适配器（scene 背景 + 玻璃两个 owner）；测量/重测/注销/失败回退 |
| `src/views/HomeView.vue` | 绑定适配器 + `data-glass-scene` 状态的 CSS 回退规则 |
| `src/liquid-glass/host/GlassRendererHost.js` | 新增 `transparentCanvas` 选项（透传给 renderer）、`getViewport()` 只读几何接口 |
| `src/liquid-glass/host/glass-stage-service.js` | 服务新增 `getViewport()`（纯数据） |
| `src/liquid-glass/components/GlassStage.vue` | Stage 使用透明画布；ready 后可见；z-index 0 → 1 |
| `vendor/renderer/index.ts`、`methods-render.ts`、`methods-render-background.ts` | **vendor 最小补丁**：可选透明画布 + 透明 Scene 清屏（§4） |

---

## 3. 元素与坐标

| 项 | 值 |
|---|---|
| owner 1 | `home:quick-stats:scene`，layer `scene`，元素 `…:backdrop`（plain-rect） |
| owner 2 | `home:quick-stats:glass`，layer `page-glass`，元素 `…:glass`（glass-shape） |
| 背景表面 | 卡片矩形外扩 8px，cornerRadius 26，颜色 `#f4f6f3`（页面 `--bg`），`scroll:true` |
| 玻璃体 | 卡片矩形（426,300,428,82.5），cornerRadius 18，refraction 10 / −10，blurRadius 6，surfaceColor `[1,1,1,0.86]`，outerShadow `0 10px 30px rgba(20,42,35,.07)`，`independentBackdrop:false` |
| 坐标 | 文档坐标（`rect.top + window.scrollY`），减去 Stage surface 左上角；元素 `scroll:true`，renderer 用 `rect.y − scrollY` 得到屏幕位置 → 滚动无需重注册 |
| 尺寸变化 | `ResizeObserver`（卡片 + body）+ `window.resize` → 重新测量并 `update()`；配置变化 → `sceneContentVersion` 自增 → 缓存失效 |

---

## 4. vendor 最小补丁（透明画布）

上游 context 固定 `alpha:false`，且 `render()` 在无壁纸/背景色时早退 —— 全局 Stage 无法只绘制局部玻璃。补丁（S2-A，`VENDOR.md` §3.8）：

1. `constructor(canvas, options)` 新增可选 `options.alpha`：为 `true` 时使用
   `getContext('webgl', { alpha:true, premultipliedAlpha:true, … })` 并置 `transparentCanvas=true`；
   默认仍是上游的 `alpha:false / premultipliedAlpha:false` → **旧底栏 canvas 与 P0 lab 页行为不变**。
   选 `premultipliedAlpha:true` 是因为元素着色器输出预乘颜色。
2. `render()` 早退条件增加 `&& !this.transparentCanvas`（否则透明模式永远没有帧）。
3. `renderBackground()` 在透明模式下把 scene FBO 清为 `(0,0,0,0)`，而不是填充壁纸/纯色背景。

未改：Shader、玻璃参数、缓存 key、`useBlurCache`、绘制顺序、公开行为。

---

## 5. 层级与 DOM 文字

- Stage 画布 `z-index: 1`：高于 hero 的 `z-auto / z1` 内部层（迁移后的卡片仍像原 DOM 卡片一样盖住 hero 底部），低于 `.home-body` 的 `z-index: 2`（卡片文字/数字在画布之上）。
- 画布 `pointer-events: none` → DOM 交互不受影响。
- 卡片 DOM 仅在 `data-glass-scene="on"` 时让出背景/阴影；Stage 不可用时属性被移除 → 恢复原 CSS 卡片（白底 + 原阴影）。
- **限制记录**：DOM 文字不参与 WebGL 折射（玻璃折射的是 Scene FBO 中的背景表面，不是 DOM 像素）。

---

## 6. 缓存一致性回归（R-21 / R-26 / R-31）

| 项 | 结果 |
|---|---|
| 采样来源 | `blurCacheKeys = ['scene_home:quick-stats:glass:glass_6_k']` → scene 分支（内部 Scene FBO），非 `wallpaper_*`、非 DOM 截图 |
| 像素自洽 | 卡片像素 [253,254,253,255] = 白 0.86 叠加 #f4f6f3，与 Scene 背景一致；画布其余区域 [0,0,0,0] 完全透明 |
| R-21 | 卡片尺寸变化（428→300）→ `sceneContentVersion` 1→3、缓存条目重建、`registryCacheInvalidations` +1 → 不再显示旧几何/旧内容 |
| R-26 | 滚动帧不查 scene 缓存（滚动期间 lookups=0），滚动停止后按内容版本决定是否复用；滚动本身不触发 `setElements`（commitAttempts 保持 1） |
| R-31 | plain-rect 背景表面逐帧存在：滚动后截图与像素读数均显示卡片面持续绘制，未出现“首帧后恢复背景色” |
| 未使用全局关缓存 | `useBlurCache` 全程 true |

---

## 7. 生命周期、异常与资源

- **生命周期**：首次进入 → 注册 2 个 owner（1 次提交）；离开首页 → `unregister`（owners=0，DOM 卡片随组件卸载消失）；返回 → 重新注册；重复注册/孤儿元素：无（register 6 / unregister 4，与路由往返一致）。
- **Stage 初始化失败**：注入 `#glass-stage` 的 `getContext('webgl')=null` → Stage `failed`，画布移除，卡片恢复 DOM 白底 + 原阴影，旧底栏不受影响。
- **Context Lost**：`loseContext()` → Stage `context-lost`，画布移除，卡片恢复 DOM 样式；此后滚动/路由切换不再提交任何元素表（`setEl` 保持 1）。
- **资源**：Canvas 仍为 2（Stage + 历史底栏）；Stage 1 Renderer / 1 Context / 2 元素；program 19/19 linked；应用卸载后 texture 44/44、framebuffer 38/38、program 40/40、buffer 2/2 全部平衡，canvases 归零，监听 8/8 成对；静置后两个 1.2s 窗口 rAF 增量 0。

---

## 8. 性能与未验证项

- 新增 2 个元素、0 个新 FBO/纹理通道（复用既有 scene FBO 与 blur cache）。
- `sceneContentVersion` 仅在表面配置变化时自增；滚动期间不增 → 不产生逐帧缓存重算。
- 静止帧缓存继续命中（重复测量被 `skippedUnchanged` 跳过，无冗余 `setElements`）。
- **未验证**：iOS Safari、真机 GPU/内存、多卡片同屏时的滚动成本、真实后端数据下的首页布局（当前后端未启动，统计为 0）。

---

## 9. 已知限制与遗留

1. **DOM 文字不参与折射**：玻璃折射的是 Scene FBO 中的背景表面；卡片里的数字/文案由 DOM 绘制在玻璃之上（阶段性限制，与 `10` §6.4.3 一致）。
2. **折射当前是“扁平背景”**：Scene 内该区域只有页面底色 `#f4f6f3`，因此折射的视觉变化很细微（像素 253 vs 原 DOM 255）；要让折射更明显，需要把 hero 渐变等真实页面表面迁入 Scene（S2-B 起）。
3. **卡片顶部与 hero 重叠 30px**：该区域在 DOM 版由不透明卡片覆盖 hero；迁移后由 WebGL 卡片面覆盖（z-index 1）——已验证视觉一致，但该区域的背景仍是扁平底色而非 hero 渐变，存在细微色差。
4. **Stage 失败后注册表残留**：失败时 Host 已销毁 renderer，注册表条目留在失效 Host 内（不产生孤儿 GL 元素）；未来实现 reinit 需先显式清理。
5. **地址栏/软键盘、真机 DPR** 仍待真机验证（沿用既有标记）。

---

## 10. 与既有文档的关系

- `10` §6.2 原计划“Stage z-index 0 + page-layer z1”；S2-A 实际为 **Stage z-index 1 + 卡片所在 `.home-body` z-index 2**（画布透明、只画玻璃区域），已在 `10` 追加修订说明。
- `10` §8.2（S2 页面表面进入 Scene）本轮仅落地“1 张卡片 + 其背景表面”，其余表面未迁移。

---

## 11. 明确未开始

S2-B（其它页面表面/卡片）、Book/Mine 页面、TabBar 迁移、Scene 完整控制器、显式 reinit、缓存策略实测均未开始；等待人工审查与下一轮授权。
