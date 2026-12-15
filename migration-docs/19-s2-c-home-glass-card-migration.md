# 19 · S2-C 首页第二个真实玻璃卡片迁移（`.next-card`） · 实施与验收记录

> 第十八轮交付。在 S1 全局 Stage、S2-A 统计卡片、S2-B Hero 渐变背景与路由往返修复（`c3d570e`）基础上，完成 **S2-C**：
> 将首页第二张真实业务卡片 `.next-card.card`（“下一场”预约卡片）迁移为使用上游 `liquid-glass-webgl` 的 `glass-shape`
> 透明液态玻璃表面，玻璃采样全局 Renderer 内部 Scene FBO；DOM 保留文字/标签/chevron/router-link 交互。
> 验收记录：`migration-docs/qa/s2-c-home-glass-card-tests.txt`；截图：`migration-docs/qa/s2-c-*.png`。
> 本轮**未新增 vendor 补丁**（`VENDOR.md` 不变），未迁移整页/Book/Mine/TabBar，未创建第二 Canvas/Renderer/Context。

---

## 0. 结论摘要

| 项 | 结果 |
|---|---|
| 迁移目标 | `HomeView.vue` 的 `.next-card.card`（“下一场”预约卡片，条件业务卡片） |
| 未选择「选择区域」的原因 | 其外层 `<section>` 无独立视觉容器/背景/边框/阴影/圆角；内部 `.area-row.card` 为动态列表；`.area-empty` 为错误占位，均在任务禁止范围内 |
| 玻璃实现 | 复用上游 `glass-shape` 元素类型、Renderer 玻璃渲染链路与 GLSL Shader；`makeGlassShape()` 配置结构对照上游并映射到本项目 Registry 元素；**未重写 Shader** |
| 采样路径 | `independentBackdrop:false`，玻璃采样 Renderer 内部 Scene FBO（缓存 key `scene_home:next-card:glass:glass_8_k` 验证，非壁纸/DOM 截图） |
| 材质 | 高透明（surfaceColor white α0.08）、lens 折射（height 18 / amount -28）、blur 8、saturation 1.15、depthEffect、chromaticAberration、纯白高光（mode 2 α0.55 widthDp0.6）、内外阴影 |
| Registry/Scene 顺序 | Hero 渐变 → quick-stats backdrop → next-card backdrop → quick-stats glass → next-card glass；未覆盖或清除 S2-A/S2-B 元素 |
| DOM / 回退 | 仅让出背景与阴影（`data-glass-scene=on`）；文字/标签/chevron/点击保留 DOM 上层；失败/Context Lost 恢复原 CSS 白卡+阴影 |
| 适配器加固 | 扩展 glass 光学参数（S2-A 默认不变）、支持组件 ref（`$el`）、条件卡片出现/消失 watch 生命周期 + 必连性兜底、register/update 返回值检查、双 owner 部分注册失败回滚清理 |
| 缓存回归 | R-21 / R-26 / R-31 通过；`useBlurCache` 保持 true；未改全局缓存策略 |
| 路由往返 | 真实点击 5 次首页↔选座：无 GL_INVALID/feedback loop，无重复 owner，同一 Stage Canvas / Renderer，Hero/S2-A 恢复，测试注入预约后 S2-C 卡片正确注册与渲染 |
| 资源 | Canvas 2（Stage + 旧底栏过渡）；Stage Renderer 1 / Context 1；owners 5；Scene 元素 6；Program 19/19；卸载 GL 计数 texture 47/47、framebuffer 40/40、program 40/40、buffer 2/2；空闲 rAF 0 |
| 构建 | `npm run build` 成功：138 modules，JS 494.49 kB（gzip 151.41 kB），CSS 30.37 kB（gzip 6.49 kB） |
| 未验证 | iOS Safari / 真机触摸、真实设备 DPR/地址栏/软键盘/显存、低端 GPU、多玻璃同屏滚动成本（`[待真机验证]`） |

---

## 1. 目标选择

### 1.1 「选择区域」不满足稳定视觉表面条件

| 检查 | 源码事实 | 结论 |
|---|---|---|
| 外层容器 | `HomeView.vue:193-222` 仅 `<section>`，无背景/边框/阴影/圆角 | 无独立视觉表面 |
| 列表项 | `.area-row.card` 为 `v-for="area in areaCards"`，数据来自 `store.areas`（异步后端） | 动态列表，禁止迁移 |
| 空态 | `v-if="!areaCards.length"` 的 `.area-empty` 为错误/空占位 | 禁止迁移 |

### 1.2 选定目标：`.next-card.card`（“下一场”预约卡片）

- 真实业务卡片：`<router-link class="next-card card" :to="{ name: 'detail', params: { id } }">`；单卡、条件展示（`v-if="nextReservation"`，来自 `store.reservations` 中最近的 upcoming 预约），非动态列表、非错误/占位。
- 原有 DOM 结构与 CSS（`HomeView.vue:180-191, 432-464`）：

```html
<router-link v-if="nextReservation" class="next-card card" :to="...">
  <span class="next-tag">下一场</span>
  <div class="next-main">
    <strong>{{ nextReservation.seatId }} · {{ nextReservation.areaName }}</strong>
    <p>{{ formatDayCN(date) }} · {{ start }} — {{ end }}</p>
  </div>
  <AppIcon name="chevron" :size="16" />
</router-link>
```

```css
.next-card { display:flex; gap:10px; align-items:center; width:100%;
  padding:14px 16px; margin-top:14px; }
/* 全局 .card: background: var(--surface) #fff; border-radius:16px;
   box-shadow: 0 10px 30px rgba(20,42,35,.07); */
```

- 选择理由：首页除 S2-A `.quick-stats` 外唯一真实、独立、具有稳定背景/圆角/阴影的单张业务卡片；尺寸稳定（403 视口下 356×69，随容器响应式）；适合 `glass-shape`；DOM 可完整保留文字/标签/chevron/点击。
- 迁移前后层级关系：`.home-body { z-index:2 }` 位于全局 Stage（`z-index:1`，`pointer-events:none`）之上；Stage 只负责玻璃表面（背景/折射/模糊/高光/阴影/景深），DOM 节点保留内容与交互。迁移后新增：

```css
.next-card[data-glass-scene='on'] { background: transparent; box-shadow: none; }
```

- 背景限制：`.next-card` 位于 Hero 下方，其后方真实场景是纯色页面背景 `var(--bg)=#f4f6f3`；本轮未虚构背景图/演示纹理（限制说明见 §4 与 §8）。

---

## 2. 上游 `glass-shape` 实际使用

### 2.1 上游源码审计结论（只读参考 `.audit-upstream/liquid-glass-webgl-main/`）

- `catalog/helpers-elements.ts: makeGlassShape(id, rect, opts, scroll=true)` 返回 `GlassElementConfig`，`kind:'glass-shape'`：
  - 默认值：`cornerRadius = rect.h/2`，`refractionHeight = 12*DP`，`refractionAmount = -24*DP`，`depthEffect:false`，`chromaticAberration:false`，`blurRadius = 2*DP`，`saturation:1.5`，`brightness:0`，`contrast:1`，`tintColor:[0,0,0,0]`，`surfaceColor:[0,0,0,0]`，`highlight = {...DEFAULT_HIGHLIGHT}`（mode 0, white, alpha .5, widthDp .5），`outerShadow = {radius:24,alpha:.1,offsetX:0,offsetY:4,color:[0,0,0]}`，`innerShadow:null`，**`independentBackdrop:true`**。
  - 本项目必须显式设置 `independentBackdrop: false` 才采样内部 Scene FBO。
- `catalog/build-dialog.ts` Dialog 卡片用法：`cornerRadius=48, refractionHeight=24, refractionAmount=-48, blurRadius=16(light), saturation=1.5, brightness=0.2(light), surfaceColor=#fafafa@0.6, highlight={mode:2,color:[1,1,1],alpha:0.38,widthDp:0.5}, depthEffect:true, useSeparableBlur:true, independentBackdrop:false`。
- 本地 vendor 支持且本轮使用的真实字段（`vendor/renderer/types.ts`，未添加任何虚构字段）：`cornerRadius`、`refractionHeight`、`refractionAmount`、`depthEffect`、`chromaticAberration`、`blurRadius`、`saturation`、`brightness`、`contrast`、`tintColor`、`surfaceColor`、`highlight{mode,color,angle,falloff,alpha,widthDp}`、`outerShadow{radius,alpha,offsetX,offsetY,color}`、`innerShadow{radius,alpha,offsetX,offsetY,color?}`、`independentBackdrop`、`scroll`。
- 上游 `makeGlassShape` 是元素配置工厂而非 React 组件；本轮将其配置语义直接映射为 Registry 的 `glass-shape` 元素配置，复用本地 vendor Renderer/Shader，不迁移 React 宿主代码。

### 2.2 S2-C 实际元素配置

| 项 | `home:next-card:scene` | `home:next-card:glass` |
|---|---|---|
| ownerId | `home:next-card:scene` | `home:next-card:glass` |
| layer | `scene` (layerOrder 0) | `page-glass` (layerOrder 10) |
| element id | `home:next-card:scene:backdrop` | `home:next-card:glass:glass` |
| kind | `plain-rect` | `glass-shape` |
| rect | 卡片 CSS rect 外扩 8px | 卡片 CSS rect（403 视口下 356×69） |
| cornerRadius | 24（backdrop） | 16 |
| 颜色/材质 | `plainRect.color=#f4f6f3`（页面实际背景）；`scroll:true` | `surfaceColor=[1,1,1,0.08]`；`refractionHeight=18`；`refractionAmount=-28`；`blurRadius=8`；`saturation=1.15`；`brightness=0`；`contrast=1`；`depthEffect=true`；`chromaticAberration=true`；`highlight={mode:2,color:[1,1,1],angle:Math.PI/4,falloff:1,alpha:0.55,widthDp:0.6}`；`outerShadow={radius:26,alpha:0.12,offsetX:0,offsetY:8,color:[20/255,42/255,35/255]}`；`innerShadow={radius:10,alpha:0.08,offsetX:0,offsetY:1}`；`scroll:true`；**`independentBackdrop:false`** |

参数调优记录：初版配置 `surfaceColor α0.18 / brightness 0.04 / contrast 1.04 / saturation 1.5` 在浅色底 `#f4f6f3` 上经 colorControls/白色叠加被裁成纯白 255（变成不透明白块）；调整为中性亮度/对比 + α0.08 后玻璃内部恢复为 `(245,247,244)`、与页面底色 `(244,246,243)` 接近且保留白色边缘高光，符合“高透明度、不明显发白”。

### 2.3 Scene 绘制顺序（Registry 合并表实测）

```
live.elementIds:
  1 home:hero:scene:linear            (scene, S2-B Hero 线性渐变)
  2 home:hero:scene:radial            (scene, S2-B Hero 径向叠加)
  3 home:quick-stats:scene:backdrop   (scene, S2-A 统计卡片底色 surface)
  4 home:next-card:scene:backdrop     (scene, S2-C 下一场卡片底色 surface)
  5 home:quick-stats:glass:glass      (page-glass, S2-A 玻璃体)
  6 home:next-card:glass:glass        (page-glass, S2-C glass-shape)
Registry owners（layerOrder→seq）:
  home:hero:scene → home:quick-stats:scene → home:next-card:scene
  → home:quick-stats:glass → home:next-card:glass
```

- 不覆盖/清除 S2-A 与 S2-B 元素；所有元素经 Registry 合并、由 Host 唯一 `setElements()` 提交；组件不直接访问 Renderer。
- 两个卡片 backdrop 均为 `scene` 层，确保两个玻璃体采样时 Scene FBO 已包含各自背景；玻璃体按 page-glass 层顺序先后绘制。

---

## 3. 适配器与生命周期调整（`use-glass-scene-card.js`）

1. **glass-shape 光学参数可配置**：新增选项 `depthEffect`、`chromaticAberration`、`saturation`、`brightness`、`contrast`、`highlight`、`outerShadow`、`innerShadow`；缺省值与 S2-A 原配置完全一致（S2-A 卡片未传入这些选项 → 行为不变）。
2. **组件 ref 解析**：`resolveElement(refValue)` 对 `<router-link>` 组件 ref 取 `$el`，普通 DOM ref 直接使用。
3. **条件卡片生命周期**：`watch(elRef, {flush:'post'})` 在元素出现时重新 `connectObserver` + `measure()`，元素消失（`v-if=false`）时 `release()`；增加次 macrotask `isConnected` 检查，避免“同一 tick 内出现又消失时 post watcher 合并为 null→null 未触发”的 owner 残留。
4. **部分注册失败清理**：分别跟踪 `sceneRegistered`/`glassRegistered`；`register/update` 返回 false 抛错；scene 成功后 glass 失败时 `release()` 独立注销已成功的 scene owner；`release()` 对两个 owner 分别 try/catch 清理并移除 `data-glass-scene`。
5. S2-A 的 `quickStatsRef`（普通 div）使用默认参数，路径不变。

---

## 4. 内部 Scene FBO 折射验证

完整数值见 `qa/s2-c-home-glass-card-tests.txt` §四。

| 验证 | 结果 |
|---|---|
| 应用缓存来源 | `blurCacheKeys=['scene_home:quick-stats:glass:glass_6_k']`；隔离真实 Renderer 中 next-card glass 单独使用 key `scene_home:next-card:glass:glass_8_k`（`scene_` 前缀 = 内部 Scene FBO 路径，非 `wallpaper_*`、非 DOM 截图） |
| 隔离真实 Renderer 采样 | `[backdrop #f4f6f3, next-card glass-shape]`：fboA `[244,246,243,255]`，fboB（玻璃输出）`[245,247,244,255]`；backdrop 改青绿色后 sceneContentVersion 1→2、fboB 变为 `[56,164,150,255]` → 玻璃随内部 Scene 内容变化 |
| 应用截图像素（403×900） | 迁移前 next-card 中心 `(255,255,255)`（白色 DOM .card）；迁移后中心 `(245,247,244)`、内部 `(245,247,244)`、下边缘高光 `(255,255,255)`、页面底色 `(245,248,245)` |
| 隐藏 Stage 画布对照 | 隐藏 `#glass-stage` 后卡片区域采样恢复为 `(244,246,243)` 页面底色，白色高光消失 → 证明当前卡片视觉完全来自 WebGL canvas（DOM background transparent / box-shadow none），不是 CSS 假玻璃 |
| S2-A/S2-B 回归 | Hero `(60,100)=(16,135,124)`；quick-stats 顶部 Hero 色 `(220,234,232)`、下部 `(253,254,253)` 均保持 |
| 透明 / 高光 / 阴影 / 圆角 | 局部放大图 `s2-c-next-card-zoom.png` 可见圆角 16、白色 rim highlight、内外阴影、透明玻璃面；DOM 文字/标签/chevron 清晰且点击链路保留 |
| 限制 | 卡片后方是纯色 `#f4f6f3`，纯色经折射纹理因子不变，肉眼无法观察图案扭曲/明显色散；折射/模糊/色散/景深参数已启用并由 Shader 执行（隔离 Renderer 验证），仅受真实背景为纯色所限；未用虚构背景掩盖 |

---

## 5. 缓存、路由、生命周期与异常回归

### 5.1 缓存
- `useBlurCache` 全程 `true`；未修改 `blurCacheMissesPerFrame`（默认 1）；未全局关闭缓存。
- R-21：隔离 Renderer 中场景 backdrop 颜色变化 → `sceneContentVersion 1→2`、玻璃像素更新（缓存按版本失效）；应用布局变化 version 递增并清缓存。
- R-26：两场景玻璃隔离验证——同帧改色 + `setScrollY(2)`：`sceneScrollChangedThisFrame=true`、缓存 `.get`=0、gB 像素 `[219,219,255]→[255,219,255]`；`useBlurCache=true`。
- R-31：白底红色 plain-rect 连续三帧 `[255,0,0,255]`；渐变 plain-rect 正常。
- **已知限制**：应用按需单帧 + `blurCacheMissesPerFrame=1`：首帧 quick-stats 先写入 blur cache，next-card 首帧走 `didBlur=false` 回退；后续静止帧可命中/补齐；未修改全局策略（任务禁止）。隔离 Renderer 已验证 next-card glass 的 `scene_` blur cache 写入/命中（frame2 像素一致、frame3 `.get`=1）。

### 5.2 路由与生命周期
- 条件卡片：预约出现 → 注册 5 owner/6 元素；预约清空 → `release()` 后 3 owner/4 元素、attr 移除、无残留；再次出现重新注册。
- 部分注册失败测试：包装 `service.register` 令 `home:next-card:glass` 返回 false → 控制台记录 `register(home:next-card:glass) returned false`，Registry 保持 3 owner（已成功的 `home:next-card:scene` 被回滚清理），next-card DOM 恢复白底+阴影，其他 owner 不受影响。
- 真实点击路由往返 5 次：book 页 `owners=0/elements=0`，Stage ready、canvases=2、Stage canvas identity 不变；返回首页 hero/S2-A 恢复（owners=3/elements=4），重新注入预约后 owners=5/elements=6、顺序不变、attrs 全 on；Console 匹配 `Feedback|GL_INVALID|Uncaught|TypeError|Vue warn|glass-scene-card` = 0（仅后端 500）。
  - 说明：本地无后端/未登录，`loadMine()` 返回空会清空 store 预约，故 QA 在每次返回后重新注入预约以模拟数据到达；真实登录后端下由 loadMine 数据驱动。
- 保留 `c3d570e` 修复：本轮未修改 `methods-render-background.ts`；路由往返与透明 Renderer 多帧均无 feedback loop 警告。

### 5.3 滚动 / 尺寸 / 异常
- 滚动（临时 400px spacer）：scrollY 120→180，Host/live scrollY 同步；继续滚动不触发 `setElements`（17 保持）与 version 不变（21 保持）；next-card 屏幕 top 276.5→216.5 随滚动对齐；移除 spacer 恢复。桌面滚动条导致宽度 403→388 时适配器正常重测。
- Resize/DPR（390×844@DPR2）：stage 390×844、canvas/FBO 780×1688、hostDpr=2、resizeCalls=2、dprEvents=1；owners=5/elements=6、attrs 全 on、元素 rect 正确更新。
- Stage 初始化失败（注入 `#glass-stage getContext=null`）：Stage failed(renderer, 'WebGL not supported')，canvas 移除；owners=0；hero CSS 渐变、quick-stats 与 next-card 均恢复白底+原阴影；旧底栏玻璃正常。
- Context Lost：`status=context-lost`，renderer disposed、canvas 移除；hero/quick-stats/next-card 全部 DOM 样式恢复；旧底栏正常。
- 资源：卸载 GL 计数 `texture 47/47、framebuffer 40/40、program 40/40、buffer 2/2`（净差 0），canvases 归零；与 S2-B 相比 texture +3、framebuffer +2（glass-shape innerShadow 等资源），program/buffer 不变；空闲 1000ms rAF 增量 0，`needsRedraw=false/rafId=null/animRafId=null`。

---

## 6. 构建

```
npm run build
✓ 138 modules transformed
dist/index.html                   0.63 kB │ gzip:   0.43 kB
dist/assets/index-DLZ7xPXC.css   30.37 kB │ gzip:   6.49 kB
dist/assets/index-CietcGxq.js   494.49 kB │ gzip: 151.41 kB
唯一警告：vendor/renderer/index.ts "use client" directive ignored（既有）
```

---

## 7. 截图与证据路径

- `migration-docs/qa/s2-c-home-before.png`（403×900，迁移前完整首页，白色 `.next-card`）
- `migration-docs/qa/s2-c-home-after.png`（403×900，迁移后完整首页）
- `migration-docs/qa/s2-c-next-card-local.png`（372×94，玻璃卡片局部）
- `migration-docs/qa/s2-c-next-card-zoom.png`（712×140，玻璃卡片局部放大 2×）
- `migration-docs/qa/s2-c-home-after-scrolled.png`（403×900，滚动后）
- `migration-docs/qa/s2-c-route-return.png`（403×900，路由返回并数据注入后）
- `migration-docs/qa/s2-c-home-glass-card-tests.txt`（完整数值/像素/回归记录）

---

## 8. 已知问题与未验证项

1. **后台背景为纯色**：`.next-card` 后方只有页面底色 `#f4f6f3`，无法呈现背景图案折射变化；高透明、圆角、边缘高光、内外阴影已由上游 glass-shape Shader 实现；未伪造背景。
2. **blur cache 首帧限流**：上游 `blurCacheMissesPerFrame=1` + 按需渲染下，多场景玻璃首帧仅第一个玻璃写缓存，next-card 首帧延迟模糊；未修改全局缓存策略。
3. **DOM 文字不参与折射**：文字/标签/chevron 保留 DOM 之上（架构约定）。
4. **旧底栏过渡 Canvas**：仍为独立 canvas/renderer（S3 迁移后总 Canvas 才为 1）；本轮未新增 canvas，Stage 仍为单 Canvas / 单 Context / 单 Renderer / 单 Host。
5. **未验证**：iOS Safari、真机触摸/滚动、真实设备 DPR/地址栏/软键盘、显存/低端 GPU、多玻璃同屏滚动成本；本轮仅桌面 Chromium（ANGLE/NVIDIA RTX 3050，DPR=1 + Emulation 390×844@DPR2）。
6. **既有遗留**：Stage 失败后 Registry 条目残留（无 GL 泄漏）；本轮已处理 `use-glass-scene-card` 双 owner 部分注册失败清理。

---

## 9. 明确未开始

S2-D、整个首页其余表面、Book/Mine 页面、底部 TabBar 迁移、删除旧底栏 Canvas、文字/图标 Canvas 化、S3 均未开始；等待人工审查与下一轮授权。
