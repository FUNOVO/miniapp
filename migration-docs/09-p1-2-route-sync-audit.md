# 09 · P1-2 路由联动审计（只审计，不实现）

> 第六轮交付。**本文件不改变** 已确认的四项 P1 决策（浮动胶囊 36px / DOM 图标文字 / L1 headroom 16px / 合成渐变纹理）。
> 目的：在写 P1-2 之前，把 `setTabSelected` 调用链、首帧状态、快速切换行为，以及 **CSS mask 与 HEADROOM 的冲突** 写清楚，并给出可审查的选择。
> 行号：Vue 为 `src/...`；上游/vendor 为 `src/liquid-glass/vendor/renderer/...`（与上游同构）。

---

## 0. 结论摘要

| 问题 | 结论 |
|---|---|
| 路由联动能否只用公开 API 实现 | **能**：`setTabSelected(groupId, index, tabsCount)` 已覆盖滑动 + 按压脉冲 |
| 首帧是否会从 0 滑到当前 tab | **不会**：`ensureToggleState` 用 `initialFraction` 创建状态（`methods-toggle.ts:62-63`），首次以当前 index 建状态即落位 |
| 同一路由重复进入是否重放动画 | **不会**：`targetFraction === tabIndex` 早退（`methods-tabs.ts:54`）；`watch(route.name)` 同值不触发 |
| 连续快速切换 | **无队列**，最后一次目标胜出；切换时清 `velocity/targetVelocity`（`methods-tabs.ts:57-61`），但保留 `fractionVelocity` → 方向切换连续，不会瞬移 |
| mask 与 HEADROOM 是否冲突 | **冲突**：mask 顶部 16px 全透明，正好吃掉为按压预留的 headroom；指示器按压时上下都会被裁切（上被 mask，下被 canvas 边界） |
| 是否建议保留当前 mask | **建议保留**（页面遮挡是正确性问题，按压裁切是瞬态视觉），但需在 P1-2 截图记录并复核 |
| 是否允许指示器放大超出容器 | **允许**（上游语义）；本方案 canvas 全宽，水平方向不会裁切，垂直方向会被裁切 |

---

## 1. `setTabSelected()` 完整调用链

### 1.1 从 Vue 到 renderer

```
（P1-2 计划）watch(() => route.name)
  → TAB_INDEX[route.name] ?? 0
  → renderer.setTabSelected('tabbar', index, 3)
```

| 环节 | 源码 | 行为 |
|---|---|---|
| 入口 | `vendor/renderer/methods-tabs.ts:41-71` | 取/建 group 状态；拖拽中直接 return；目标相同 return |
| 建状态 | `vendor/renderer/methods-toggle.ts:54-104` | 首次：`fraction = initialFraction`、`targetFraction` 同值、press/scale 均为静止值；已存在：只允许覆盖 `pressedScale` / `valueRangeSpan` |
| 触发 | `methods-tabs.ts:64-69` | 若 `targetPress===0`，发起一次按压脉冲（press 1、scale→78/56）；`markGroupDirty` + `startAnimation` |
| 动画循环 | `vendor/renderer/methods-animation.ts:29-…` | 单 rAF 循环推进所有 toggle group；每帧末尾按需 `requestRender()`（`:348-358`） |
| fraction 弹簧 | `methods-animation.ts:144-190` | 临界阻尼（k=1000），`fractionVelocity` 参与；`valueRangeSpan` 归一化速度 |
| 自动松手 | `methods-animation.ts:130-139` | `targetPress===1 && !isDragging && |target-fraction|<0.02` → `targetPress=0`、scale→1 |
| 变换 | `vendor/renderer/methods-render-glass-transform.ts:218-245` | `translationX = fraction*dragWidth + panelOffset`；scale 由 `tg.scaleX/Y` 与速度拉伸决定 |
| 容器联动 | `methods-render-glass-transform.ts:157-167` | 容器 `scale = 1 + 16/containerW * pressProgress`，`translationX += panelOffset` |
| 绘制 | `methods-render-glass-element-pass-indicator.ts:90-132` | 指示器读取 `tg` 的 fraction/press；绑定 containerRect/中心；无 tabContent 时 count=0 |

### 1.2 关键实现细节（容易踩坑）

1. **`ensureToggleState` 只在首次创建时使用 `initialFraction`。** 如果 P1-2 在挂载时先调用 `setTabSelected(0)`（即使当前是 `/book`），状态会以 0 创建，之后 `setTabSelected(1)` 会播放 0→1 的滑动。**正确做法：挂载后第一次同步就用当前 route 的 index**（见 §3）。
2. **`setTabSelected` 不清 `fractionVelocity`。** 它清的是 `st.velocity / velocityVelocity / targetVelocity / tracker`（`methods-tabs.ts:57-62`），fraction 弹簧速度保留，因此快速反向切换是连续减速再反向，不会瞬移。
3. **按压脉冲只在 `targetPress === 0` 时发起。** 连续快速切换时第二次点击不会重复触发 press，只改 target；自动松手要等 `|target-fraction|<0.02`，所以长距离连续切换时 press 可能持续到接近终点。
4. **`markGroupDirty` 同时影响容器/指示器**（`methods-dirty.ts:92`），无需单独标记子元素。

---

## 2. `ensureToggleState()` 首次初始化行为（逐字段）

源码：`vendor/renderer/methods-toggle.ts:54-104`。

| 字段 | 首次值 | 说明 |
|---|---|---|
| `fraction` | `initialFraction` | **决定指示器初始位置** |
| `targetFraction` | `initialFraction` | 无初始动画 |
| `fractionVelocity` | 0 | — |
| `pressProgress` / `targetPress` | 0 / 0 | 无按压 |
| `scaleX/Y` | 1 / 1 | — |
| `pressedScale` | 入参（tab 为 `TAB_PRESSED_SCALE = 78/56`，`index.ts:946`） | 按压放大比例 |
| `valueRangeSpan` | 入参（`tabsCount-1 = 2`） | 速度归一化，防止指示器被拉过头 |
| `isDragging` | false | P1 不拖拽 |
| `panelOffset` | 0 | 拖拽时整条 bar 位移 |

若 group 已存在（例如未来先调用了 toggle API），只会覆盖 `pressedScale` 与 `valueRangeSpan`（`methods-toggle.ts:96-100`），**不会重置 fraction**。

---

## 3. 指示器弹簧参数与初始状态

| 参数 | 值 | 源码 |
|---|---|---|
| fraction 弹簧 | 临界阻尼，`k=1000`，`ωn≈31.62` | `spring.ts:45-46`；`methods-animation.ts:154-162` |
| press 弹簧 | 临界阻尼，同 `k=1000` | `methods-animation.ts:205-215` |
| scaleX 弹簧 | 欠阻尼 `k=250, ζ=0.6` | `spring.ts:49-51` |
| scaleY 弹簧 | 欠阻尼 `k=250, ζ=0.7` | `spring.ts:55-57` |
| 速度弹簧 | 欠阻尼 `k=300, ζ=0.5` | `spring.ts:61-63` |
| 静止阈值 | `0.003` | `spring.ts:41` |
| 按压比例 | `78/56 ≈ 1.393` | `index.ts:946` |
| 速度拉伸除数 | `/10`（不是 toggle 的 `/50`） | `methods-render-glass-transform.ts:230` |
| 面板位移 | `4dp * sign(fraction) * EaseOut(|fraction|)` | `methods-tabs.ts:132-138` |

**时间尺度（用于验收预期）**：临界阻尼 ~1% 建立时间 ≈ `4.6/31.62 ≈ 0.15 s`；实际视觉约 0.2–0.3 s 稳定；按压脉冲（scale 欠阻尼）约 0.3–0.5 s 回弹。

**初始状态结论**：P1-2 在 `ready` 后用当前 index 调一次 `setTabSelected`，即可"无动画落位"；之后每次路由变化才有弹簧滑动。

---

## 4. `route.name → tab index` 映射

| `route.name` | index | 备注 |
|---|---|---|
| `home` | 0 | `/` |
| `book` | 1 | `/book` |
| `mine` | 2 | `/mine` |
| 其它 | — | `hideTab`：TabBar 卸载，不调用 |
| 未知/空 | 0 | 兜底 |

源码：`src/router/index.js:18-20`；`src/components/TabBar.vue:9-13`（tabs 数组顺序）。

**建议**：
- 用 `watch(() => route.name, ...)`，不要用 `route.fullPath`（query/hash 变化会误触发）；
- 回调里再次校验 `TAB_INDEX[name] != null`，否则 return（避免 hideTab 过渡帧）；
- 调用前校验 `host && !failed`（复用 P1-1 的回退标志）；
- 组件卸载/失败回退后不再调用。

---

## 5. 连续快速切换路由时的动画行为

| 场景 | 行为 | 依据 |
|---|---|---|
| `home → book → mine` 快速点击 | 每次只改 `targetFraction`；无队列；最终停在 mine；fraction 连续追赶 | `methods-tabs.ts:56-62` |
| 反向切换（book → home） | `fractionVelocity` 保留，弹簧平滑反向 | 同上 |
| 目标相同（重复点当前 tab） | 早退，不重放动画 | `methods-tabs.ts:54` |
| 切换时仍在按压脉冲 | 不再重复触发 press；松手条件为接近终点 | `methods-tabs.ts:64-68`；`methods-animation.ts:130-139` |
| 切换非常快（<0.1s） | press 可能一直持续到最后一个目标接近，视觉上"按住滑过去" | 同上 |

**结论**：无需在 Vue 侧做防抖/队列；但**不要**在 `watch` 里再做自己的 tween，否则会和 renderer 弹簧叠加。

---

## 6. 同一路由重复进入

- `watch(route.name)` 值不变 → 不触发；
- 即使手动重复调用 `setTabSelected`，`targetFraction === tabIndex` 早退（`:54`）；
- 点击当前激活 tab：`router-link` 不产生路由变化 → 无动画、无重绘。

**结论**：无需额外去重逻辑；渲染器已做。

---

## 7. hideTab 页面卸载后重新进入

| 阶段 | 行为 |
|---|---|
| 卸载 | TabBar + Teleport canvas 一起卸载；`onBeforeUnmount` → `host.dispose()`（P0 已验证 texture/fbo/program/buffer 归零） |
| 重进 | 新 renderer、新 `toggleStates`（空）；元素注册后 `pendingExtraRenders=1`（`methods-elements.ts:230`）→ 首帧多渲一次 |
| 初始位置 | P1-2 首次 `setTabSelected(currentIndex)` → `ensureToggleState` 以该 index 创建 → 直接落位，不播放 0→index |
| 风险 | 若在 `ready` 之前调用（host 未建），会丢失一次同步；必须在 `ready` 后调用 |

---

## 8. CSS mask 与指示器缩放动画的冲突（重点）

### 8.1 当前几何（实测 barH=65.5，viewport 460 宽）

| 对象 | canvas 内 y | 高度 | 说明 |
|---|---|---|---|
| canvas | 0 | 81.5 | `barH + 16` |
| mask 透明区 | 0–16 | 16 | 当前实现：0–16 全透明，16 以下不透明 |
| 容器 | 17 | 64 | `HEADROOM + round((barH-64)/2) = 16+1` |
| 指示器（静止） | 21 | 56 | 容器内缩 4；底部 77，距 canvas 底 4.5 |

### 8.2 按压时的实际尺寸

| 状态 | 指示器高度 | 顶部 y | 底部 y | 上裁切（mask<16） | 下裁切（canvas>81.5） |
|---|---|---|---|---|---|
| 静止 | 56 | 21 | 77 | 0 | 0 |
| 按压 scale 1.393 | 78 | **10** | **88** | **6px** | **6.5px** |
| 速度拉伸 ×1.2（极限） | 93.6 | **2.2** | **95.8** | **13.8px** | **14.3px** |
| 容器按压（1+16/388） | 66.6 | 15.7 | 82.3 | 0.3px | 0.8px |

> 水平方向：指示器按压宽 126.67×1.393≈176.5，左边缘约 15，仍在 canvas 内（canvas 全宽 460），**不裁切**；但会超出容器左边缘（容器 x=36），这是上游允许的行为（指示器是容器兄弟节点）。

### 8.3 结论：headroom 被 mask 抵消

- P1-1 加 headroom 的目的就是容纳按压溢出；
- 但为了不遮挡 `.book-bar`（实测重叠 15.5px），mask 把 0–16px 全部变透明；
- 于是**上方溢出被 mask 裁掉**，下方溢出被 canvas 底边（= 视口底）裁掉；
- headroom 现在只起到"把 canvas 顶边抬离 book-bar"的作用，对按压动画没有帮助。

### 8.4 可审查的选项（不改变已确认决策）

| 选项 | 做法 | 优点 | 缺点 | 建议 |
|---|---|---|---|---|
| **A（现状）** | 保留 16px 全透明 mask | 页面/ book-bar 不被遮挡；实现简单 | 按压时指示器上 6–14px、下 6–14px 被裁 | **P1-2 默认采用**，截图记录瞬态裁切 |
| B | 改为渐变 mask（0→16 透明到不透明） | 裁切变成柔和淡出 | 仍有裁切；book-bar 区域会出现半透明渐变带 | 备选，需实测观感 |
| C | 去掉 mask，接受 15.5px 遮挡 | 按压完整 | book-bar 底部被盖，属于功能可见性问题 | 不推荐 |
| D | 按路由动态启停 mask（Book 页开启） | 两全 | 路由切换瞬间可能闪烁；判定逻辑脆弱 | 不推荐（P1） |
| E | 抑制指示器 press 脉冲 | 无裁切问题 | 需要绕过公开 API 或改渲染器行为 | 不推荐；如必须，单独评审 |

**"指示器放大是否允许超出玻璃容器"**：应**允许**（上游即如此，容器 64、指示器 78）。当前限制不是容器，而是 canvas/mask 边界；P1-2 不应为了"不超出容器"去改几何，只需接受 canvas 边界裁切或按 A/B 处理。

### 8.5 P1-2 建议

1. 保持 A（硬 mask）先实现联动；
2. 在 `book` / `home` 页各截一张"按压中"（连续两次 `setTabSelected` 无法保持按压，需在 P1-2 用调试手段或真机点击）记录裁切程度；
3. 若裁切不可接受，再单独评审 B（渐变）或 E（抑制 press），**不在 P1-2 内擅自改**；
4. 不改变 canvas 尺寸/headroom（D-P1-3 已确认）。

---

## 9. P1-2 实施要点（待审查，不写代码）

1. `TabBar.vue` 仅把 `route.name` 映射为 `selectedIndex` 并传 prop（契约见 §9.1），**不接触 renderer**。
2. `useGlassTabBar()` 在 `setElements` 完成后用当前 `selectedIndex` 首次调用 `setTabSelected(index, 3)`（依赖 `ensureToggleState` 的 initialFraction 落位，不播放 0→index）。
3. 调用前校验 `host && !failed`；失败回退后停止调用；同一 index 去重。
4. 不做防抖、不做二次 tween、不接管点击（DOM `router-link` 继续负责跳转）。
5. 不实现拖拽、不画 canvas 文字/图标。
6. 验收：三个 tab 点击 → 指示器弹簧滑动；首帧不滑动；快速切换最终位置正确；同一 tab 不重放；hideTab 重进首帧正确；无泄漏；`npm run build` 通过；按压裁切有截图记录。

---

## 9.1 Vue 与 Renderer 的状态同步接口（第七轮 S0 补充）

> 本节是 P1-2 的实现契约。**不改变**四项既定决策，也不改变 canvas 几何/mask/HEADROOM。

### 9.1.1 职责边界（明确"谁能碰 Renderer"）

| 层 | 职责 | 禁止 |
|---|---|---|
| `TabBar.vue` | 依据 `route.name` 计算 `selectedIndex`（home→0 / book→1 / mine→2），作为 prop 传给 canvas；负责 DOM 点击、尺寸实测 | **不得** import / 访问 `renderer`、`host`、`toggleStates`；不得直接调 `setTabSelected` |
| `GlassTabBarCanvas.vue` | 接收 `layout` 与 `selectedIndex`，转交给 composable；渲染 canvas 元素 | **不得**把 `window.__glassTabBar` 当正式业务 API；不得在组件内做路由判断 |
| `useGlassTabBar()` | 持有 `host` / `failed` / `syncedIndex`；完成初始化后同步 index；负责 dispose | 不得把 `host` 暴露给父组件作为业务入口 |

`window.__glassTabBar` 仅保留为 **DEV 调试探针**（`import.meta.env.DEV`），不属于 P1-2 的调用通道；业务代码/验收脚本不得依赖它完成同步。

### 9.1.2 数据流

```
route.name ──(TabBar.vue: TAB_INDEX)──> selectedIndex prop
        ──> GlassTabBarCanvas.vue ──> useGlassTabBar(selectedIndex getter)
        ──> renderer.setTabSelected(TABBAR_GROUP_ID, index, 3)
```

- `selectedIndex` 只由路由派生，**不**由点击事件直接设置（点击 → router → route.name → prop），避免双数据源。
- `hideTab` 页面：`TabBar` 整体卸载，`selectedIndex` 不参与同步。
- 未识别的 `route.name`（过渡帧）→ 兜底 0，但只在 TabBar 存活时生效。

### 9.1.3 首次同步的时序（硬约束）

```
apply(layout):
  1. createRendererHost / resize
  2. loadWallpaperFromSource(texture)
  3. setElements([container, indicator])     ← 元素必须先存在
  4. clearBackdropBlurCache()
  5. syncSelectedIndex({ first: true })      ← 此刻调用；渲染器尚未执行首帧 rAF
  return
（随后 renderer 的 rAF 才真正绘制）
```

- 首次调用必须使用**当前真实 index**，不得固定传 0；
- 由于 `ensureToggleState(groupId, index, …)` 以 `initialFraction = index` 创建状态（`methods-toggle.ts:62-63`），首次不会播放 0→index 的横向动画；
- `setElements` 内部会 `requestRender()`；`setTabSelected` 只改状态并 `markGroupDirty`，首帧渲染即包含正确 fraction。

### 9.1.4 后续同步规则

1. `watch(() => selectedIndex)`；值变化才调用 `setTabSelected`；
2. 同一个 index 不重复调用（`syncedIndex` 去重 + renderer 自身的 `targetFraction === tabIndex` 早退）；
3. `failed === true` 或 `host === null` 时**禁止**调用；
4. 不做 Vue 侧 tween、不做第二套弹簧；动画完全由 renderer 的 `fraction / press / scaleX / scaleY / velocity / markGroupDirty / startAnimation` 驱动；
5. 布局变化（resize）重新 `apply()` 时，只重建纹理/元素；若 `syncedIndex` 未变则不再调用 `setTabSelected`（保留当前 fraction）。

### 9.1.5 P1-1 ResizeObserver 后续优化项（记录，不阻塞 P1-2）

| 观察 | 现状 | 后续优化 |
|---|---|---|
| IDE 窗口不可见时，390px 模拟下 RO 未自动触发（手动 `dispatchEvent('resize')` 后正常） | `TabBar.vue` 用 `ResizeObserver(nav + 每个 tab)` + `window.resize` | 增加 `visualViewport.resize` 监听（移动端地址栏收缩）；必要时将 RO 目标改为 canvas 自身（尺寸由 style 决定，避免依赖 nav） |
| 首次测量 + RO 首次回调会重复 `measure` | composable 已按 rect key 去重，不会重复 apply | 保持 |
| DPR 变化（浏览器缩放/跨屏拖动） | `renderer.dpr` 只在 host 创建时设置一次 | 后续可监听 `matchMedia('(resolution: Xdppx)')` 并重建 host；P1-2 不做 |
| safe-area 真机值 | 未验证 | 真机阶段核对 `paddingBottom` 与 canvas 高度 |

---

## 10. 风险与未确认

| 编号 | 风险 | 说明 |
|---|---|---|
| P1-2-R1 | 按压裁切（mask/canvas 边界） | 见 §8；需截图评估 |
| P1-2-R2 | `ready` 前调用导致初始位置错误 | 必须在 ready 后同步 |
| P1-2-R3 | 路由 guard 异步（`ensureSessionRestored`）导致 watch 延迟 | 不影响正确性，只影响动画时机 |
| P1-2-R4 | hideTab 频繁进出导致重建成本 | 与 P1-1 相同（已测 0 泄漏）；可接受 |
| P1-2-R5 | iOS Safari 的 mask/合成层表现未验证 | 沿用 R-23，真机阶段确认 |
| P1-2-R6 | 快速切换时 press 持续到终点 | 上游行为，非缺陷；如不接受需单独设计 |
