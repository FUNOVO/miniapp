# 08 · P1 底部导航玻璃化 · 开工前检查与实施方案

> 第四轮交付。只做审计与方案，不改 `TabBar.vue`、不改业务页面、不新增玻璃业务组件、不改 Renderer/Shader。
> **P1-1 已实现并通过；P1-2 的路由联动审计（含 mask/HEADROOM 冲突）见 `09-p1-2-route-sync-audit.md`。**
> 上游根：`liquid-glass-webgl-main/`；Vue 根：`d:/TarimEDU/Developm/yuyue/server/miniapp`
> 行号：Vue 侧为 `src/...`，上游侧为 `src/components/liquid-glass/...`；vendor 侧为 `src/liquid-glass/vendor/...`（与上游同构）。

---

## 0. 结论摘要

| 问题 | 结论 |
|---|---|
| P1 是否具备开工条件 | **技术条件具备**，但有 4 个视觉/架构决策需要确认（§9） |
| 点击是否继续由 DOM 接管 | **是（推荐）**：canvas `pointer-events:none`，`router-link` 不变 |
| 指示器能否与 Vue Router 同步 | **能**：`route.name → index → setTabSelected(groupId, index, 3)`；首帧由 `ensureToggleState` 的 `initialFraction` 直接落位，无滑动 |
| `backdropBlurCache` 是否需要处理 | **P1 的 container/indicator 都不会触发场景缓存**；但 Adapter 仍必须实现"场景变更 → 清缓存"规则，供 P2 复用（§7） |
| 最大技术障碍 | **canvas 是 opaque（`alpha:false`）**，且指示器按压会放大到 78px（栏高约 66px）→ canvas 覆盖范围与溢出策略必须先行决策（§5） |
| 与上游的视觉差距 | P1 保留 DOM 图标/文字（不画进 canvas）→ 指示器**不能**像上游那样给选中项文字染色；用 DOM `.tab.active` 颜色代替 |

---

## 1. 现状基线（Vue 侧）

### 1.1 底栏组件

`src/components/TabBar.vue`

| 位置 | 事实 |
|---|---|
| `:7-11` | `tabs` 三元组：`home / book / mine`，`to` 分别为 `/`、`/book`、`/mine`，`icon` 为 `home/seat/user` |
| `:14-27` | 结构：`nav.tabbar > a.tab × 3 > (AppIcon + span)`；`router-link` 声明式跳转，无 JS 点击处理 |
| `:21` | 选中判定 `route.name === tab.name` |
| `:23` | 图标 `<AppIcon :size="22">` |
| `:30-44` | `.tabbar`：`position:fixed; bottom:0; left:50%; z-index:100; display:flex; width:100%; max-width:460px; padding:6px 10px calc(6px + env(safe-area-inset-bottom)); background:rgba(255,255,255,.95); border-top:1px solid var(--line); transform:translateX(-50%); backdrop-filter:blur(14px)` |
| `:46-57` | `.tab`：`flex:1; column; gap:2px; padding:7px 0 5px; font-size:11px; color:var(--muted); border-radius:12px; transition:color .16s` |
| `:59-62` | `.tab.active`：`font-weight:600; color:var(--primary)`；**无滑块/指示器** |

**高度推导**（未显式设置 height）：padding 6+6 + tab padding 7+5 + icon 22 + gap 2 + 行高（15px 字号基准×1.5≈16.5，11px×1.2≈13.2）+ border-top 1 ≈ **64–66px**（含安全区则再加 inset）。旁证：`BookView.vue:705` 的吸底条让位 `66px`。**P1 必须运行时测量，不写死**。

### 1.2 挂载与路由

| 位置 | 事实 |
|---|---|
| `src/App.vue:11-12` | `<router-view />` + `<TabBar v-if="!route.meta.hideTab" />`；底栏随路由卸载 |
| `src/router/index.js:18-20` | `home/book/mine` 三条路由，`name` 与 tabs 对齐 |
| `src/router/index.js:16,25,31,38` | `login / checkin / detail / glass-lab` 均 `hideTab:true` |
| `src/router/index.js:38` | hash 模式 `createWebHashHistory()` |

> P1 的 canvas 必须与 `<TabBar>` 同生命周期（同一 `v-if`），否则在 `hideTab` 页面会留下空白 WebGL 层。

### 1.3 外壳、安全区与层级

| 位置 | 事实 |
|---|---|
| `src/styles/main.css:72-81` | `.app-shell`：`position:relative; max-width:460px; margin:0 auto; min-height:100dvh; overflow-x:hidden; background:var(--bg)`；**无 transform/filter**（fixed 仍相对视口） |
| `src/styles/main.css:93-99` | `.page` 底部留白 `88px + safe-area`；`.page.book` 为 `166px + safe-area`（给 book-bar 66px 留位） |
| `z-index` 全表 | TopBar 20（`TopBar.vue:38`）、首页公告 60（`HomeView.vue:557`）、BookBar 90（`BookView.vue:707`）、**TabBar 100**（`TabBar.vue:34`）、sheet 150（`main.css:240`）、dialog 160（`main.css:315`）、toast 200（`main.css:383`） |
| 安全区 | 仅处理底部：`TabBar.vue:38`、`main.css:94/98`、`:255`、`:381`、`BookView.vue:705`；顶部/左右未处理 |

**结论**：canvas 必须插入 **z-index 99（TabBar 之下）**，DOM 底栏保持 100；不得高于 100，否则会盖住图标文字，也会与 150/160/200 的弹层产生新的层叠关系。

---

## 2. 上游底栏实现审计

### 2.1 三层结构与几何（`catalog/build-bottom-tabs.ts`）

| 常量 | 值 | 行号 | 含义 |
|---|---|---|---|
| `TABS_PAD` | `36 * DP` | `:43` | 底栏左右留白（浮动胶囊） |
| `TABS_W` | `W - 2*TABS_PAD` | `:44` | 容器宽度 |
| `CONTAINER_H` | `64 * DP` | `:69` | 容器玻璃高 |
| `GLASS_H` | `56 * DP` | `:70` | 内容 + 指示器高 |
| `GLASS_PAD` | `4 * DP` | `:71` | 容器内边距 |
| `containerX/W/R` | `TABS_PAD / TABS_W / 32` | `:73-75` | 容器胶囊（64/2） |
| `glassX/W/R` | `TABS_PAD+4 / TABS_W-8 / 28` | `:77-79` | 内容区（56/2） |
| `tabW` | `glassW / tabsCount` | `:82` | 每个 tab 宽 = 指示器滑动步长 |

层级：**容器（Layer 1）→ tab 内容（Layer 2）→ 指示器（Layer 3，最上层）**（`:93`、`:142`、`:199`，push 顺序 `:110/:166/:281`）。

### 2.2 三个元素的配置（可直接映射为 `GlassElementConfig`）

| 字段 | 容器（`tabbar-container`） | tab 内容（`tabbar-tab-i`） | 指示器（`tabbar-indicator`） |
|---|---|---|---|
| `kind` | `glass-shape`（`:93`） | `text`（`:142`） | `glass-shape`（`:199`） |
| `rect` | `{x:36, y, w:W-72, h:64}` | `{x:40+tabW*i, y:y+4, w:tabW, h:56}` | `{x:40, y:y+4, w:tabW, h:56}` |
| `cornerRadius` | 32（`:97`） | 0 | 28（`:203`） |
| `refractionHeight` | 24（`:98`） | 0 | 10（`:206`） |
| `refractionAmount` | -24（`:99`） | 0 | -14（`:207`） |
| `blurRadius` | 8（`:100`） | 0 | **0**（`:211`） |
| `saturation` | 1.5（`:101`） | 1 | 1.0 |
| `surfaceColor` | `palette.tabsContainer`（`:102`） | — | `[0,0,0,0]`（`:224`） |
| `tintColor` | `[0,0,0,0]` | — | `[0,0,0,0]`（`:223`） |
| `depthEffect` | true（`:107`） | false | false |
| `chromaticAberration` | false | false | **true**（`:236`） |
| `highlight` | `DEFAULT_HIGHLIGHT`（alpha .5） | null | `DEFAULT_HIGHLIGHT`（alpha .5，`:228`） |
| `outerShadow` | `DEFAULT_SHADOW`（24dp, black .1） | null | `DEFAULT_SHADOW`（`:232`） |
| `innerShadow` | null | null | `{radius:8, alpha:.3, offsetX:0, offsetY:8}`（`:235`） |
| `independentBackdrop` | **true**（`:117`） | — | **false**（`:242`） |
| `useContinuousSdf` | `state.capsuleShape`（`:119`） | — | 同（`:281`） |
| 语义块 | `isBottomTabContainer{groupId, tabsCount}`（`:110`） | `isBottomTabContent{groupId, containerCenterX/Y, containerWidth}`（`:156-166`） | `isBottomTabIndicator{groupId, dragWidth, dimColor, accentColor, containerRect, containerCenterX/Y, containerWidth, tabContentIds, tabContentRects}`（`:243-282`） |

> 指示器的 `containerRect` = `{x: glassX-4, y: glassY, w: glassW+8, h: 56}`（`:259`），不是容器自身的 rect。

### 2.3 交互与动画（源码事实）

| 行为 | 实现 | 行号 |
|---|---|---|
| 点击选中 | `onTap → onSelect(i)` | `build-bottom-tabs.ts:169-174` |
| 拖拽 | `makeTabDragInteractions(groupId, tabW, tabsCount, onSelect, rendererRef)` | `:135`；`catalog/helpers-drag.ts:197-242` |
| 拖拽开始 | `beginTabDrag(groupId, startTabIndex, tabsCount)` | `helpers-drag.ts:220`；`renderer/methods-tabs.ts:77-100` |
| 拖拽中 | `dragTab(groupId, startFrac, currentX, startX, tabWidth, tabsCount)`；`newTarget = clamp(start + Δx/tabW)` | `helpers-drag.ts:228`；`methods-tabs.ts:111-142` |
| 释放 | `endTabDrag` 四舍五入吸附、**丢弃动量**、返回 index；`onSelect` 在 drag 结束后调用 | `methods-tabs.ts:148-178`；`helpers-drag.ts:230-242` |
| 程序化选中 | `setTabSelected(groupId, tabIndex, tabsCount)`；`ensureToggleState(groupId, tabIndex, TAB_PRESSED_SCALE, tabsCount-1)` | `methods-tabs.ts:41-71` |
| 按压缩放常量 | `TAB_PRESSED_SCALE = 78/56 ≈ 1.393` | `renderer/index.ts:946` |
| 指示器位移/缩放 | `translationX = fraction*dragWidth + panelOffset`；`scaleX/Y = tg.scaleX/Y ÷ clamp(velocity)` | `renderer/methods-render-glass-transform.ts:218-245` |
| 容器按压 | `scale = 1 + 16dp/containerW * pressProgress` | 同文件 `:157-167` |
| tab 内容按压 | 容器 scale × `1+0.2*pressProgress` | 同文件 `:182-195` |
| React 同步 | `tabTargets` effect：跳过 `draggingGroups` → `setTabSelected` | `context.tsx:291-304` |
| 首帧内容层 | 容器渲染后把场景快照写入 `tabsBackdropFbo`，供指示器采样 | `renderer/methods-render.ts:294-303` |
| 首帧双渲染 | 进入底栏页时 `pendingExtraRenders=1`，强制再渲一帧修正指示器烘焙 | `methods-elements.ts:230-236` |

### 2.4 指示器需要哪些字段（缺失时的行为）

- `isBottomTabIndicator` 的 `tabContentIds/tabContentRects` 会默认 `[]`（`methods-render-glass-element-pass-indicator.ts:105-106`），绑定数量 0（`:132`）→ **不染色，不会报错**。
- `accentColor` + `containerRect` 同时存在时才设置指示器内层采样参数（`:71-73`）→ **P1 必须提供 `containerRect`**，否则内层背景板裁剪缺参。
- 指示器被 `shouldUseSeparableBlur()` 硬排除（`methods-render-glass-backdrop.ts:49`）→ 永远内联模糊，`blurRadius:0` 时等价无模糊。

---

## 3. 尺寸映射表（上游 dp → 本项目 px，已按 D-P1-1 确认）

`DP = 1`（上游 `catalog/constants.ts`：`DP=1`，即 1dp = 1 CSS px）。

| 项 | 上游 | 本项目（已确认） | 依据 / 公式 |
|---|---|---|---|
| 栏宽 | `W`（屏宽） | `barW` = **实测** `nav.getBoundingClientRect().width`（≤460） | `TabBar.vue:36-37`；禁止写死 |
| 左右留白 | `TABS_PAD 36` | **36**（浮动胶囊） | 上游 `build-bottom-tabs.ts:43` |
| 容器 x / 宽 | `36 / W-72` | `containerX = 36`；`containerW = barW - 72` | `:73-75` |
| 容器高 / 圆角 | `64 / 32` | `64 / 32` | `:69,:75` |
| 内容区 x / 宽 | `40 / TABS_W-8` | `glassX = 40`；`glassW = barW - 80` | `:77-78` |
| 内容区高 / 圆角 | `56 / 28` | `56 / 28` | `:70,:79` |
| tab 宽 | `glassW / 3` | `tabW = glassW / 3`（barW=432 → **117.33**） | `:82` |
| 指示器 x / y | `glassX / containerY+4` | `indicatorX = 40`；`indicatorY = containerY + 4` | `:203-204` |
| 指示器宽 / 高 | `tabW / 56` | `tabW / 56`，圆角 28 | `:203` |
| 垂直起点 | `y` | `containerY = round((barH - 64) / 2)`；**canvas 内再加 `HEADROOM = 16`** | `:69` |
| 图标 / 字号 | 24/28/960 / 12sp | **DOM 22px / 11px（不改）** | `TabBar.vue:23,53` |
| 选中文字色 | 指示器蓝色叠加 | **DOM `--primary`** | `TabBar.vue:59-62` |

**以 barW = 432、barH = 66 为例（canvas 内坐标，含 16px headroom）**：

| 元素 | x | y | w | h |
|---|---|---|---|---|
| 容器 `tabbar-container` | 36 | `16 + round((66-64)/2) = 17` | 360 | 64 |
| 内容区（非元素，几何基准） | 40 | 21 | 352 | 56 |
| 指示器 `tabbar-indicator` | 40 | 21 | **117.33** | 56 |

> **DOM 必须与内容区对齐**：现有 `.tabbar` 左右 padding 为 10px（`TabBar.vue:38`），3 个 tab 的中心与 36/40px 胶囊几何不重合。P1-1 在玻璃模式下把左右 padding 改为 **40px**（= `glassX`），使 DOM tab 的实测宽度/中心与内容区一致；该改动与背景透明化一起用 `tabbar--glass` 类承载，移除类即可回滚。
>
> **对齐校验**：运行时实测 `tabs[0].getBoundingClientRect()`，指示器 x/宽必须与实测 tab0 的 x/宽一致（误差 ≤ 0.5 CSS px）；几何公式只作为 fallback，不能代替实测。

---

## 4. P1 元素配置表（可直接作为实现模板，已按 D-P1-1 更新）

> 坐标均为 **canvas 内 CSS px**（canvas 左上为原点，含 `HEADROOM = 16`）。数值以 barW=432、barH=66 为例。

| 元素 | 字段 | 值 |
|---|---|---|
| 容器 | `id / kind` | `tabbar-container` / `glass-shape` |
| | `rect` | `{x:36, y:17, w:360, h:64}`（`y = HEADROOM + round((barH-64)/2)`） |
| | 光学 | `cornerRadius:32; refractionHeight:24; refractionAmount:-24; blurRadius:8; saturation:1.5; brightness:0; contrast:1; depthEffect:true; chromaticAberration:false` |
| | 颜色 | `tintColor:[0,0,0,0]; surfaceColor:[0.98,0.98,0.98,0.4]` |
| | 阴影/高光 | `highlight:{mode:0,color:[1,1,1],angle:π/4,falloff:1,alpha:.5,widthDp:.5}; outerShadow:{radius:24,alpha:.1,offsetX:0,offsetY:0,color:[0,0,0]}; innerShadow:null` |
| | 语义 | `isBottomTabContainer:{groupId:'tabbar', tabsCount:3}; independentBackdrop:true; useContinuousSdf:true; isInteractive:false; scroll:false; label:''` |
| 指示器 | `id / kind` | `tabbar-indicator` / `glass-shape` |
| | `rect` | `{x:40, y:21, w:117.33, h:56}`（x/w 由实测 tab0 校正） |
| | 光学 | `cornerRadius:28; refractionHeight:10; refractionAmount:-14; blurRadius:0; saturation:1; depthEffect:false; chromaticAberration:true` |
| | 颜色 | `tintColor:[0,0,0,0]; surfaceColor:[0,0,0,0]` |
| | 阴影/高光 | `highlight` 同上；`outerShadow` 同上；`innerShadow:{radius:8,alpha:.3,offsetX:0,offsetY:8}` |
| | 语义 | `isBottomTabIndicator:{groupId:'tabbar', dragWidth:117.33, dimColor:[0,0,0,.1], accentColor:[0,0.533,1], containerRect:{x:36,y:21,w:360,h:56}, containerCenterX:216, containerCenterY:49, containerWidth:360}`；`independentBackdrop:false; useContinuousSdf:true` |

**元素顺序**：容器 → 指示器（本阶段无 canvas 文字元素）。若后续把 tab 文字/图标改为 canvas 绘制，则顺序为容器 → 3×text → 指示器（同上游 `:110/:166/:281`）。

**P1 不包含**：`tabContentIds/tabContentRects`（保留 DOM 图标，指示器不做蓝色文字染色）。

---

## 5. Canvas 与 DOM 底栏的叠放方案

### 5.1 硬约束

1. **canvas 不透明**：renderer 创建上下文时 `alpha:false`（`vendor/renderer/index.ts:970-972`），canvas 像素无法透出页面内容；这是"覆盖"而非普通 CSS 层级问题。
2. **指示器按压溢出**：指示器 56 高 × 78/56 ≈ **78px**，速度 squash 再 ×1.2 ≈ **93.6px**（`transform:218-245`）；容器按压仅 +4.4%（`1+16/360`）。栏高约 66 → 指示器上下各溢出约 7–14px。
3. **独立玻璃依赖壁纸纹理**：`render()` 在 `!wallpaperReady && !backgroundColor` 时直接返回（`methods-render.ts:78-81`），且 `independent` 需要 `wallpaperTexture`（`transform:294-295`）。P1 必须注入一张纹理。
4. **z-index 契约**：canvas **99**（TabBar 100 之下），不得影响 150/160/200。

### 5.2 L1 方案的准确定义（已确认）

| 项 | 定义 |
|---|---|
| Canvas 高度 | `barH + 16`，其中 `barH` 为 **实测** `nav.getBoundingClientRect().height`（含 safe-area padding + border），**不是**玻璃容器高度 |
| Canvas 底边 | 与 TabBar 底边对齐（`top = barRect.top - 16`，`bottom = barRect.bottom`） |
| 顶部 16px | 仅作为**指示器按压溢出的 headroom**；不是容器区域，不参与玻璃几何 |
| 宽度/水平位置 | 与实测 TabBar 完全一致（`left = barRect.left`，`width = barRect.width`），不写死 460/432 |
| 不透明风险 | `alpha:false` 意味着这 16px 会**覆盖页面内容**；必须在真实页面（首页/选课页/Book 页）实测，记录被遮挡的实际内容与可接受性 |
| CSS mask | 可作为**实验性**缓解（`mask-image: linear-gradient(to bottom, transparent, #000 16px)`），但**不得未经实测就认定有效**；若使用，需同时记录 mask 在 Chromium/iOS 的表现与失败回退 |
| 备选 | 若实测遮挡不可接受且 mask 无效 → 回退 L2（canvas = barH，接受按压裁切）并记录决策 |

**必须记录的实测项**：headroom 覆盖到的具体元素（Home 的 hero/列表、Book 的 `.book-bar`）、覆盖前后截图、是否出现"白色矩形底板"、safe-area 变化时的高度差。

> 注意：`BookBar` 的 `z-index:90` 低于 canvas 99，且其 `bottom:66px` 与 canvas 顶部可能重叠约 16px —— 这是本轮必须重点验证的遮挡场景（Book 页）。

### 5.3 DOM 与 canvas 的层级与样式

```
z-index 200  ToastHost
z-index 160  dialog-mask
z-index 150  sheet-mask
z-index 100  nav.tabbar（透明背景，图标/文字/点击）
z-index 99   canvas（玻璃容器 + 指示器，pointer-events:none）
z-index 90   BookBar
```

- `TabBar.vue`：玻璃模式下移除 `background`、`backdrop-filter`、`border-top`，左右 padding 改为 **40px**（对齐内容区）；与背景透明化一起用 `tabbar--glass` 类承载，可整类移除以回滚
- canvas：`position:fixed; left:<barLeft>px; top:<barTop-16>px; width:<barW>px; height:<barH+16>px; pointer-events:none; z-index:99`
- 必须 **`Teleport to="body"`**：`.app-shell` 目前无 transform，但在其中挂 fixed 会在未来加 transform/filter 时失效（`02` §11）
- 居中/尺寸不得写死：用 `getBoundingClientRect()` 读取 `nav.tabbar` 的实际 rect；安全区通过实测 `barH` 自然包含

### 5.4 纹理源（P1 的折衷，必须写明）

- P1 使用 **A 类**纹理：由 adapter 生成一张与 canvas 尺寸一致的离屏 canvas，填充 `#f4f6f3 → #ffffff` 竖直渐变（顶部贴近页面底色，减少 headroom 突兀感），调用 `renderer.loadWallpaperFromSource(canvas)`
- **P1 不宣称"折射了真实页面内容"**：底栏下方的列表/卡片不在纹理里。真实内容折射属于 C 路径（P2/P3），需把页面视觉迁入 renderer
- 纹理在 canvas 尺寸变化时重建（`loadWallpaperFromSource` 内部已清 `backdropBlurCache` 并 `wallpaperVersion++`，**调用方不得再补 `requestRender()`**）

---

## 6. 交互流程

### 6.1 点击（保持 DOM 接管）

```
用户点击 nav.tabbar > a.router-link
  → vue-router 切换路由（App.vue:11）
  → TabBar 的 :class 高亮由 route.name 驱动（TabBar.vue:21）
  → adapter 的 watch(route.name) 触发 setTabSelected('tabbar', index, 3)
```

- canvas `pointer-events:none`，不参与命中测试；无需移植 `pointer-handlers.ts`
- 不再需要上游的 `draggingGroups` 竞态保护（没有拖拽时不存在"路由 effect 与拖拽互相打架"）

### 6.2 路由 → index 映射

| `route.name` | index | 备注 |
|---|---|---|
| `home` | 0 | `/` |
| `book` | 1 | `/book` |
| `mine` | 2 | `/mine` |
| 其它（`detail/checkin/login/glass-lab`） | — | `hideTab`，组件整体卸载 → `dispose()` |

### 6.3 首帧与切换

- 首次挂载：`ensureToggleState(groupId, tabIndex, TAB_PRESSED_SCALE, 2)` 以 `initialFraction=tabIndex` 创建状态（`methods-tabs.ts:47-52`）→ 指示器**直接落位**，无 0→2 的滑动
- 后续路由切换：`setTabSelected` 设置目标并触发一次 press-and-release 脉冲（`methods-tabs.ts:64-68`）
- 切换时 `st.isDragging` 为 false（无拖拽），不会被 `return` 拦截（`:53`）
- 指示器首帧烘焙问题由 `pendingExtraRenders=1` 处理（`methods-elements.ts:230-236`）——P1 没有 tab 内容元素，影响更小，但仍会多渲一帧

### 6.4 拖拽（P1 不做）

上游 `beginTabDrag/dragTab/endTabDrag` 已可直接用（`methods-tabs.ts:77-178`），但需要：
1. 在 canvas 上接管指针（与"DOM 接管点击"冲突）；
2. 拖拽结束后 `onSelect(finalIndex)` 反向驱动路由；
3. 维护 `draggingGroups` 避免路由 watch 与拖拽抢状态（`context.tsx:301`）。

→ **P1-1 到 P1-3 不实现拖拽**；作为 P1-4 可选增量，且必须先通过真机触摸验证（R-22）。

---

## 7. `backdropBlurCache` 在 Tab 状态变化时的失效策略

| 元素 | 模糊路径 | 是否使用 `backdropBlurCache` | 结论 |
|---|---|---|---|
| 容器 | `independentBackdrop:true` + `blurRadius:8` | **是**：`wallpaper_<qRadius>_<type>`（`methods-render-glass-backdrop.ts:194-384`） | Tab 状态变化不改壁纸 → 无需清；但按压动画改变 `layerScale` → `qRadius` 变化（8 → 8.1/8.2）→ 按压期间会有少量缓存 miss（每帧最多 1 次，受 `blurCacheMissesPerFrame=1` 限流） |
| 指示器 | `blurRadius:0` | **否**：`shouldUseSeparableBlur` 在 `blurRadius<0.5` 与 `isBottomTabIndicator` 两处直接返回 false（`methods-render-glass-backdrop.ts:49-50`） | 无缓存问题 |
| 未来的场景采样玻璃 | `blurRadius>=0.5` + `independentBackdrop:false` | **是**：`scene_<id>_<qRadius>`，key 不含场景版本（`:394-430`） | **必须**在场景变化后 `clearBackdropBlurCache()`（P0 实测，`07` §6 / `03` §3.1 第 9 条） |

**P1 的具体动作**：
1. 底栏元素集合变化（如重建、切换 tab 数量）后调用 `renderer.clearBackdropBlurCache()`（与 P0 lab 的 `applyElements()` 一致）；
2. 路由切换不改壁纸 → 不清缓存；只有 adapter 重建壁纸纹理时，`loadWallpaperFromSource()` 内部已清；
3. 若 P1 期间观察到按压时掉帧，可在按压开始/结束时 `clearBackdropBlurCache()`，或临时 `useBlurCache=false`（分别记录）。

---

## 8. 风险清单（P1 专项）

| 编号 | 风险 | 等级 | 证据 | 对策 |
|---|---|---|---|---|
| P1-R1 | canvas 不透明，L1 方案顶部 16px 会遮住页面内容 | S2 | `index.ts:970-972`；§5.1 | 优先页面底色纹理 + 可选 CSS mask；或 L2 接受裁切 |
| P1-R2 | 指示器按压 78–94px 超出 66px 栏高，被 canvas 裁切 | S2 | `transform:218-245`；§5.1 | L1 headroom 16px；或关闭按压脉冲（需改 adapter 调用方式，不推荐） |
| P1-R3 | DOM 图标/文字在 canvas 之上 → 指示器无法给选中项染色 | S3 | `TabBar.vue:59-62` vs 上游 `:243-282` | 用 `.tab.active` 颜色代替；P1-5 再评估 canvas 内容 |
| P1-R4 | P1 的折射源是合成底色，不是真实页面内容 | S2 | §5.4 | 明确验收口径；真实内容折射留 P2/P3（C 路径） |
| P1-R5 | canvas 尺寸/安全区测量错误 → 玻璃与 DOM 错位 | S2 | `TabBar.vue:38`；§5.3 | 实测 `getBoundingClientRect` + `paddingBottom`；ResizeObserver |
| P1-R6 | z-index 冲突（BookBar 90 / sheet 150 / toast 200） | S2 | `05` R-14 | canvas 固定 99；不改变现有层级；弹层打开时底栏仍在其下 |
| P1-R7 | 路由卸载时 renderer 动画未停 → 泄漏 | S2 | `methods-dispose.ts`；P0 §8 | 复用 P0 host 的 `dispose()`；卸载前 `cancelAnimationFrame` |
| P1-R8 | 按压脉冲在每次路由切换触发，可能与视觉预期不符 | S3 | `methods-tabs.ts:64-68` | 先按上游行为保留，观察后再决定是否抑制 |
| P1-R9 | 真机触摸/iOS 未验证 | S2 | `05` R-22/R-23 | P1-4 真机 Gate |
| P1-R10 | 容器按压导致 `qRadius` 抖动，按压期间重复模糊 | S3 | §7 | 记录 `perfMonitor`；必要时按压期间清缓存/关缓存 |

---

## 9. 决策记录（第五轮已确认）

| 决策 | 最终选择（2026-12-14 确认） | 落实位置 |
|---|---|---|
| **D-P1-1 形态** | **上游浮动胶囊，左右留白 36px** | §3 `TABS_PAD=36`、§4 容器 `x=36,w=barW-72` |
| **D-P1-2 文字/图标归属** | **DOM 继续渲染图标与文字**，不画进 canvas、不做文字染色 | §4（无 tab 内容元素）、§5.3 |
| **D-P1-3 canvas 覆盖** | **L1：canvas 高度 = 实测 barH + 16px headroom**，底边与 TabBar 对齐 | §5.2 |
| **D-P1-4 折射源** | **合成页面底色渐变**（`#f4f6f3 → #ffffff`），不使用 DOM 采集/截图库 | §5.4 |

**附加约束（已确认）**：

- canvas `z-index: 99`，DOM `.tabbar` 保持 `z-index: 100`
- canvas `pointer-events: none`，点击完全由现有 `router-link` 接管
- P1-1 **不实现**拖拽、**不实现** `watch(route.name)` / `setTabSelected()` 路由联动动画；指示器静止在 index 0
- 允许为展示玻璃做**最小必要**的 DOM 调整（背景透明化 + 左右 padding 40px 以对齐内容区），统一挂在 `tabbar--glass` 类上，移除即回滚
- 不开展 P1-3 的完整视觉调优，不引入新依赖，不改 Shader

---

## 10. P1 实施顺序（待审查通过后执行）

| 步 | 内容 | 验收 |
|---|---|---|
| P1-1 | `useGlassTabBar` + `GlassTabBarCanvas.vue`：创建 host、注入底色纹理、注册容器 + 指示器（固定 index 0） | 玻璃胶囊出现在正确位置；指示器静止时与第 1 个 tab 对齐；无 console 错误 |
| P1-2 | 路由联动：`watch(route.name)` → `setTabSelected` | 点 3 个 tab，指示器弹簧滑动到对应位置；`fraction` 终值 = index；首帧不滑动 |
| P1-3 | 视觉对齐：移除 `.tabbar` 背景/`backdrop-filter`/边框，调 `surfaceColor`、z-index、headroom/mask | 截图与现状对比：文字可读、玻璃边缘高光可见、无 1px 错位 |
| P1-4 | 真机与回归：Android/iOS 触摸、滚动、弹层、路由往返 | `dispose` 无泄漏（复用 P0 §8 计数法）；弹层/Toast 层级正确；无滚动竞争 |
| P1-5（可选） | 拖拽切换 + canvas 文字/图标（对齐上游） | 需先通过 D-P1-2 决策与 R-22 真机验证 |

**P1 完成判据**：3 个 tab 点击联动、指示器动画、视觉与现有设计一致、无泄漏、真机通过；**不**以"玻璃折射了真实列表内容"作为 P1 验收项（该项属于 P2）。

---

## 11. 本轮不做的事（边界）

- 不修改 `TabBar.vue`、`App.vue`、`router/index.js`、任何业务页面
- 不新增玻璃业务组件（本文件只给方案）
- 不修改 `vendor/renderer`、`vendor/shaders`
- 不引入截图库、不引入新运行时依赖
- 不实现拖拽、不做 canvas 文字/图标、不做页面内容折射
