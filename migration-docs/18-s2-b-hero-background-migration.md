# 18 · S2-B 首页 Hero 渐变背景迁移 · 实施与验收记录

> 第十七轮交付。在 S1 全局 Stage 与 S2-A 首张统计卡片基础上，完成 **S2-B**：把首页 Hero 的 CSS 渐变背景
> （`radial-gradient(...) + linear-gradient(150deg, ...)`）迁入全局 WebGL Scene，使 S2-A 统计玻璃卡片通过内部 Scene FBO 真实折射 Hero 渐变。
> 验收记录：`migration-docs/qa/s2-b-hero-background-tests.txt`；截图：`migration-docs/qa/s2-b-hero-*.png`；vendor 登记：`src/liquid-glass/vendor/VENDOR.md` §3.9。
> 本轮**未迁移**整个首页、Book/Mine 页面、底部 TabBar；未创建第二 Canvas/Renderer；未迁移 Hero 文字/按钮到 Canvas；未使用 DOM 截图或外部图片上传。

---

## 0. 结论摘要

| 项 | 结果 |
|---|---|
| 迁移对象 | `HomeView.vue` `.hero` 背景渐变（`radial-gradient(120% 90% at 88% 0%, rgba(226,163,60,.34), transparent 55%)` + `linear-gradient(150deg, #119a8c 0%, #0f766e 46%, #0b5751 100%)`） |
| 是否由全局 Stage 绘制 | **是**：H​​ero 渐变作为 `home:hero:scene` owner 的 2 个 `plain-rect` 元素进入 Renderer 内部 Scene FBO |
| 渐变还原方式 | 给 `plain-rect` 增加最小可选 `gradient`（linear/radial，最多 3 stops）与逐角 `cornerRadii` 的 vendor 补丁（S2-B）；用「linear 底层 + radial 叠加层」两个 `plain-rect` 还原 CSS 多层背景 |
| 玻璃折射 | S2-A 卡片保留；玻璃 `independentBackdrop:false`，采样内部 Scene FBO；重叠 30px 区域像素由纯白变为 Hero 青色渐变（详见 QA §三） |
| 绘制顺序 | `home:hero:scene`（scene seq1）→ `home:quick-stats:scene`（scene seq2）→ `home:quick-stats:glass`（page-glass seq3）；卡片 backdrop 下边界裁剪到 hero.bottom |
| DOM 内容 | Hero 文字/按钮/CTA、统计卡片文字数字、路由与 API 全部保留 DOM；Hero `::after` 圆环保留 DOM；Hero 设置 stacking context `z-index:1` 使文字/装饰位于透明 Stage 之上 |
| 回退 | Stage 初始化失败/Context Lost：`data-glass-scene` 属性移除 → Hero 恢复原 CSS 渐变、卡片恢复原白底+阴影；旧底栏不受影响 |
| 缓存回归 | R-21 / R-26 / R-31 均通过；`useBlurCache` 保持 true；未关闭缓存 |
| 资源 | Canvas 2（Stage + 旧底栏）；Stage Renderer 1 / Context 1；owners 3；Scene 元素 4；Program 19/19；应用卸载 GL 计数平衡 44/44、38/38、40/40、2/2；空闲 rAF 0 |
| 构建 | `npm run build` 成功：138 modules，JS 492.88 kB（gzip 150.89 kB），CSS 30.28 kB（gzip 6.48 kB） |
| 未验证 | iOS Safari / 真机触摸 / 真实设备 DPR、地址栏、软键盘、显存、低端 GPU、多玻璃同屏滚动成本（`[待真机验证]`） |

---

## 1. 实施前检查（源码与运行态）

基线：`master` HEAD `8fe02ec`（S2-A），工作区干净；`HomeView.vue` 中 `.quick-stats.card` 已由 S2-A 迁移，Hero 仍为 CSS 背景
（`HomeView.vue:245-265`）；`use-glass-scene-card.js` 注册 card scene(backdrop) + glass 两个 owner；Registry layer 固定
`scene=0 / page-glass=10 / fixed=20 / overlay=30`，同层按 seq 排序；Host 透明画布 `alpha:true`、`transparentCanvas=true`，透明模式 Scene 清屏 `(0,0,0,0)`；
Stage `z-index:1`，`.hero` 原 `z-index:auto`，`.home-body z-index:2`。

### 1.1 Hero 实际样式与几何（511×680 实测，scrollY=0）

```
.hero {
  position: relative; padding: 22px 20px 56px; overflow: hidden; color: #f3faf7;
  background:
    radial-gradient(120% 90% at 88% 0%, rgba(226, 163, 60, 0.34), transparent 55%),
    linear-gradient(150deg, #119a8c 0%, #0f766e 46%, #0b5751 100%);
  border-radius: 0 0 30px 30px;
}
.hero::after { right:-70px; bottom:-110px; width/height:260px; border:34px solid rgba(255,255,255,.07); border-radius:50%; }
```

- hero rect = `(25.5, 0, 460, 330)`；stage rect = `(25.5, 0, 460, 680)`（桌面实际视口 1280×756 时 stage 为 `410..870`）。
- 统计卡片 rect = `(41.5, 300, 428, 82.5)`，通过 `.home-body { margin-top:-30px }` 与 Hero 重叠 **30px**（300..330）。
- 页面内容高度在 511×680 下等于视口高度（不可滚动，QA 用临时 900px spacer 验证滚动）。

### 1.2 上游能力缺口

上游 `plain-rect` 仅支持单色 `plainRect.color`（`vendor/renderer/types.ts:112-114`）与统一 `cornerRadius`（`setSdfUniforms` 写四角同值），
无法表达 Hero 的 `radial-gradient + linear-gradient(150deg)` 与 `border-radius: 0 0 30px 30px`。
按任务要求优先复用既有元素类型与 Scene 渲染链路；在不引入 DOM 截图/外部图片、不新增元素类型的前提下，对 `plain-rect` 做一个
**默认行为不变的最小 vendor 扩展**（S2-B，§4），再用两层 `plain-rect` 叠加还原 CSS 多层背景。

---

## 2. 实现结构

```
HomeView.vue
├── heroRef <section ref="heroRef" class="hero">
│     └── useGlassHeroBackground(heroRef, { ownerId: 'home:hero:scene' })
│           owner home:hero:scene (layer=scene)
│             ├── home:hero:scene:linear  plain-rect: linear-gradient(150deg, 3 stops)
│             └── home:hero:scene:radial  plain-rect: radial-gradient(120% 90% at 88% 0%, amber .34 → alpha 0 @55%)
├── .home-body z-index:2
│     └── .quick-stats.card ref=quickStatsRef
│           └── useGlassSceneCard(...)  （保留 S2-A）
│                 owner home:quick-stats:scene (scene, seq2)  backdrop plain-rect（下边界裁剪到 hero.bottom）
│                 owner home:quick-stats:glass (page-glass, seq3) glass-shape（采样 Scene FBO）
└── CSS：.hero { z-index:1 }；.hero[data-glass-scene='on'] { background: transparent }
```

### 2.1 新增 / 修改文件

| 文件 | 说明 |
|---|---|
| `src/liquid-glass/adapter/use-glass-hero-background.js` | **新增**：Hero 背景适配器（单 owner、2 个 plain-rect 渐变元素、文档坐标 + `scroll:true`、border-box 祖先链 ResizeObserver、`window.resize`、服务可用性 watch、失败释放并恢复 DOM 渐变） |
| `src/liquid-glass/adapter/use-glass-scene-card.js` | 新增 `backdropTopBoundary` 选项：卡片背景 surface 下边界裁剪到 Hero 底部、顶部角改方形（`plainRect.cornerRadii`）；ResizeObserver 改为观察元素及祖先链的 border-box，修复 Hero/上方内容高度变化导致卡片位置不重测的问题 |
| `src/views/HomeView.vue` | 引入并调用 `useGlassHeroBackground(heroRef, ...)`（在 `useGlassSceneCard` 之前调用以保证 scene 层顺序）；`heroRef` 绑定；`.hero z-index:1`；`.hero[data-glass-scene='on'] { background: transparent }` |
| `vendor/renderer/types.ts` | 新增 `PlainRectGradientStop` / `PlainRectGradientSpec`；`PlainRectSpec` 增加可选 `gradient`、`cornerRadii` |
| `vendor/shaders/scene-fg.ts` | `PLAIN_RECT_FRAGMENT_SHADER` 增加 gradient uniforms 与 linear/radial 渐变求值；`uGradientMode=0` 时保持原 solid 路径 |
| `vendor/renderer/methods-uniforms.ts` | `prNames` 增加 9 个 gradient uniform location |
| `vendor/renderer/methods-render-nonglass-plain-rect.ts` | 读取 `plainRect.gradient` / `cornerRadii` 设置 uniforms；无渐变时强制 `uGradientMode=0`；渐变模式 `uColor.a=enterA` |
| `vendor/VENDOR.md` / `VENDOR-PATCH-S2B.diff` / `VENDOR-DIFF-UPSTREAM.diff` | 登记 §3.9 与单补丁/全量上游 diff |
| `migration-docs/18-...md` / `qa/s2-b-*` | 本文档、QA 文本与 5 张实际页面截图 |
| `migration-docs/03/05/10` | 追加第十七轮修订说明（不删历史） |

### 2.2 owner 与 layer

| ownerId | layer | layerOrder | 元素顺序 | 说明 |
|---|---|---|---|---|
| `home:hero:scene` | `scene` | 0 | `home:hero:scene:linear` → `home:hero:scene:radial` | Hero 线性底层 + 径向叠加层 |
| `home:quick-stats:scene` | `scene` | 0 | `home:quick-stats:scene:backdrop` | S2-A 卡片页面底色 surface（顶部裁剪到 Hero 底部） |
| `home:quick-stats:glass` | `page-glass` | 10 | `home:quick-stats:glass:glass` | S2-A 玻璃体（采样 Scene FBO） |

注册顺序由 HomeView setup 中 composable 调用顺序保证（Hero 先注册 → 同名 layer seq 更小）：
`hero linear → hero radial → card backdrop → card glass`；滚动/更新不改 layer/seq；离开首页全部 `unregister`，返回重新注册。

---

## 3. 渐变还原配置

### 3.1 Hero 两个 Scene 元素

| 字段 | `home:hero:scene:linear` | `home:hero:scene:radial` |
|---|---|---|
| kind | `plain-rect` | `plain-rect` |
| rect | Stage 内文档坐标 `{x, y, w, h}`（`x = hero.left - stage.left`，`y = hero.top + scrollY - stage.top`） | 同左 |
| cornerRadius / cornerRadii | `30` / `[0, 0, 30, 30]`（对应 CSS `0 0 30px 30px`） | 同左 |
| useContinuousSdf | `false`（解析圆角 SDF 支持逐角半径） | `false` |
| plainRect.color | `[15/255,118/255,110/255,1]`（fallback） | 同左 |
| plainRect.gradient.type | `linear`, `angleDeg:150` | `radial`, `center:[0.88,0]`, `radius:[1.2,0.9]` |
| stops | `0: #119a8c` → `0.46: #0f766e` → `1: #0b5751` | `0: rgba(226,163,60,.34)` → `0.55: rgba(226,163,60,0)` |
| scroll | `true` | `true` |

- CSS `linear-gradient(150deg, ...)`：方向向量 `(sin150°, -cos150°) = (0.5, 0.866)`（top-left 坐标 y 向下），渐变线长 `|w·sinθ| + |h·cosθ|`，着色器计算 `t = dot(local - halfSize, dir)/length + 0.5`。
- CSS `radial-gradient(120% 90% at 88% 0%, ...)`：椭圆中心 `(0.88w, 0)`、半径 `(1.2w, 0.9h)`，着色器计算 `t = length((local - center)/radius)`，按 stop offset 插值。
- CSS `transparent` 的第二停止点用同色 alpha=0 表示（避免非预乘插值产生灰黑边缘）；实测采样点与 CSS 基线差 ≤1/255。
- 颜色/方向/过渡与 Hero 原样式一致；未修改首页设计、Hero 高度或圆角尺寸。

### 3.2 与 S2-A 卡片的关系

- 卡片 backdrop 仍是 S2-A 的页面底色 `#f4f6f3` surface，但 **`backdropTopBoundary` 把其顶部裁剪到 hero.bottom**：card 顶部 30px 与 Hero 重叠区不再被 `#f4f6f3` 覆盖，玻璃在该区域采样 Hero 渐变；Hero 下方（卡片其余部分）仍采样页面底色。
- 裁剪后的 backdrop 顶部角改为方形 `cornerRadii:[0,0,26,26]`（底角保持圆角 26），避免采样面在边界处出现圆角缺口。
- Registry 元素顺序：Hero 渐变（2 个）→ 卡片 backdrop → 卡片玻璃；所有元素只经 Registry 合并、由 Host 唯一 `setElements` 提交，组件不直接调用 renderer。

---

## 4. vendor 最小补丁（S2-B）

详见 `vendor/VENDOR.md` §3.9、`vendor/VENDOR-PATCH-S2B.diff`（209 行）、`vendor/VENDOR-DIFF-UPSTREAM.diff`（753 行）：

1. `PlainRectSpec` 增加可选 `gradient`（`linear`/`radial`、`angleDeg`/`center`/`radius`、`stops` 最多 3 个）与可选 `cornerRadii`（`[TL,TR,BR,BL]`）；`color` 仍必填。
2. `PLAIN_RECT_FRAGMENT_SHADER` 增加 `uGradientMode / uGradientDir / uGradientLength / uGradientCenter / uGradientRadius / uGradientColor0..2 / uGradientOffsets`；`uGradientMode=0` 执行原 `uColor` solid 路径；渐变路径 `uColor.a` 为 `enterProgress` alpha 乘子。
3. `methods-render-nonglass-plain-rect.ts`：仅非 toggle/slider 的 `plain-rect` 读取 `gradient`；无渐变强制 `uGradientMode=0`（复位状态）；`cornerRadii` 覆盖 `uCornerRadii`；渐变模式设置 `uColor.a=enterA`，solid 模式保持 `color.a*enterA`。
4. `methods-uniforms.ts` 缓存新增 uniform location。
5. **默认行为不变**：不提供 `gradient` / `cornerRadii` 的既有 plain-rect（底栏、卡片背景、toggle/slider 等）完全走原 solid 路径；未改其他 ElementKind、Shader、缓存 key、绘制顺序、`useBlurCache`、动画参数。
6. 新增配置字段自动进入 S1-F 的整份配置规范化场景签名，渐变参数变化会触发 `sceneContentVersion++`。

---

## 5. 视觉与折射验证

完整数值与像素采样见 `qa/s2-b-hero-background-tests.txt` §三、§六。摘要：

| 验证项 | 结果 |
|---|---|
| Hero 颜色还原 | 同点对比迁移前/后：`(60,100)` `(16,138,126)`→`(16,138,127)`；`(400,100)` `(41,119,99)`→`(41,120,100)`；`(400,260)` `(12,98,91)`→`(12,98,92)`（误差 ≤1/255） |
| 玻璃采样来源 | `live.blurCacheKeys=['scene_home:quick-stats:glass:glass_6_k']`（`scene_` 前缀 = 内部 Scene FBO）；`independentBackdrop:false`；非 wallpaper、非 DOM 截图 |
| 玻璃重叠区像素 | 迁移前卡片顶 `(60,305/315/325)`=`251/253/253` 白；迁移后=`(219,233,232)`→`(222,235,234)`→`(230,240,239)`（Hero 青色渐变透入玻璃，并非纯白矩形） |
| 玻璃非重叠区 | 卡片下部 `(60,360)`/`(400,370)` 仍 `(253,254,253)`，与页面底色叠加白 0.86 一致，无接缝/无纯色覆盖 Hero |
| 玻璃边缘/高光/模糊 | 局部放大图 `s2-b-hero-glass-zoom.png` 可见玻璃边缘高光与柔和的顶部渐变过渡；无明显黑边/接缝 |
| 滚动 | `scrollY=140` 时卡片屏幕 `top=160`、Hero 屏幕 `bottom=190`（重叠 30px）；玻璃重叠区仍为 Hero 青色 `(219,233,232)`→`(230,240,239)`，下部仍 `253`；`setElements` 保持 1、`sceneContentVersion` 保持 1 |
| 路由往返 | home→book：owners=0、elementIds=[]、Stage 仍 ready、canvas=2；book→home：重新注册 3 owner、4 元素、attrs 恢复、Hero CSS transparent |

---

## 6. 缓存与一致性回归

| 项 | 结果 |
|---|---|
| R-21（内容变化失效） | 应用：Hero padding 56→80 → `sceneContentVersion 1→5`，`registryCacheInvalidations 1→3`，卡片与 Hero 同步重测（回退后 card top 回到 300，version→9）；Renderer 隔离：渐变 stops 改变 → version 3→4，像素由 `(0,65,190)` 变 `(255,65,190)`，无旧缓存 |
| R-26（滚动缓存判定） | 真实 Renderer 两 scene 玻璃：预热 `scene_gA_8_k`/`scene_gB_8_k`；同帧改色 + `setScrollY(2)` 时 `sceneScrollChangedThisFrame=true`，`backdropBlurCache.get` 调用 0 次，gB 像素由暖蓝 `(219,219,255)` 变品红 `(255,219,255)`；静止帧 gB 保持新色且 `.get`=2（正常命中）；`useBlurCache=true` |
| R-31（solid 背景 plain-rect 持续绘制） | 真实 Renderer：红 plain-rect 连续三帧 `[255,0,0,255]`；先渲染渐变 plain-rect 再渲染 solid 红仍为 `[255,0,0,255]`（gradient uniform 不污染 solid 路径） |
| 缓存开关/策略 | 未全局关闭 `useBlurCache`（恒 true）；未改 `blurCacheMissesPerFrame`；未改 scene key 格式 |

---

## 7. 生命周期、异常与资源

| 场景 | 结果 |
|---|---|
| 首次加载 / 刷新 | Stage ready，3 owner / 4 元素，19/19 Program，Hero/Card attrs=on，Hero CSS background none，无 JS/shader 错误 |
| 布局 / 尺寸变化 | 视口 `390×844 @ DPR2`：stage/drawing/FBO=`390×844`/`780×1688`，`dpr=2`，`rendererResizeCalls=2`，Hero/Card 宽高与 attrs 正常；DPR3 上限仍 2；Hero padding 变化触发 border-box 观察并同步更新 Hero + 卡片 backdrop（修复了 content-box 观察不到 padding 的问题） |
| 路由 / 卸载 | 离开首页 3 owner 全部注销（owners=0），返回重新注册；HomeView 卸载清理 observer/listener；应用卸载 GL 计数平衡 |
| Stage 初始化失败（注入 `getContext=null`） | Stage failed（phase=renderer），canvas 移除；Hero attr 移除、原 CSS 渐变恢复；Card attr 移除、白底+阴影恢复；旧底栏玻璃正常 |
| Context Lost | Stage context-lost，renderer disposed、canvas 移除；Hero/Card attr 移除并恢复 DOM 样式；后续路由切换不再提交元素表（setEl 保持）；旧底栏正常 |
| 资源 | Canvas 2（Stage + 旧底栏）；Stage Renderer 1 / Context 1；owners 3；Scene 元素 4；卸载计数 texture 44/44、framebuffer 38/38、program 40/40、buffer 2/2（与 S2-A 相同，无新增 FBO/纹理/Program/Buffer）；空闲 1000ms rAF 增量 0，`needsRedraw=false` |

---

## 8. 构建

```
npm run build
✓ 138 modules transformed
dist/index.html                  0.63 kB │ gzip:  0.43 kB
dist/assets/index-*.css         30.28 kB │ gzip:  6.48 kB
dist/assets/index-*.js         492.88 kB │ gzip:150.89 kB
唯一警告：vendor/renderer/index.ts "use client" directive ignored（既有）
```

---

## 9. 已知差异与未验证项

1. **Hero ::after 圆环与内容 DOM 层级**：`::after` 装饰环、文字、按钮仍在 DOM（`.hero z-index:1`，DOM 顺序在 Stage 之后而位于透明 Stage 之上）；WebGL 只绘制渐变背景与底部圆角。DOM 文字/按钮不参与折射（架构约定）。
2. **渐变能力范围**：S2-B 补丁支持 `linear`/`radial` + 最多 3 stops；不支持 conic/repeating/任意多 stop。Hero 的径向透明停止点用同色 alpha=0 表达，抽样像素与 CSS 基线差 ≤1/255，非逐像素完全一致。
3. **两适配器分别提交**：Hero/卡片各自 measure，同一布局变化可能产生 2 次 Registry flush / `setElements` 与多次 `sceneContentVersion` 自增（正确性无影响；后续表面增多时可评估合并测量）。
4. **布局观察策略**：两个适配器均观察元素及祖先链 border-box；若未来出现不改变尺寸/祖先高度的纯 transform 位移，ResizeObserver 不会触发（当前首页布局无此情况）。
5. **Stage 失败后 Registry 条目残留**（既有已知项）：无孤儿 GL 元素，未来 reinit 前需显式清理。
6. **`use-glass-scene-card` 双 owner 部分注册失败清理缺口**（既有未修）：本轮仅观察，未扩大范围修复。
7. **未验证**：iOS Safari（WebGL1 / highp / mask / 100dvh / 合成层）、真机触摸与滚动、真实设备 DPR/地址栏/软键盘、显存占用、低端 GPU、多场景玻璃同屏滚动成本；本轮仅桌面 Chromium（ANGLE/NVIDIA RTX 3050，DPR=1 为主 + Emulation DPR2/3）验证。
8. **构建产物未做真机部署验证**；后端未启动（API 500）不影响本轮布局/渲染验证。

---

## 10. 明确未开始

S2-C、整个首页其余卡片/表面迁移、Book/Mine 页面、TabBar 迁入全局 Stage、删除旧底栏 Canvas、文字/图标 Canvas 化、显式 reinit、缓存策略进一步优化均未开始；等待人工审查与下一轮授权。

---

## 11. 路由往返故障修复记录（S2-B-fix）

> 交付后回归发现：首页 →「立即选座」→ 底部「首页」返回首页后，Hero 渐变消失、Hero 标题/装饰弧线不可见、统计卡片出现黑色描边矩形。
> 详细验证见 `migration-docs/qa/s2-b-route-return-regression.txt`，补丁见 `vendor/VENDOR-PATCH-S2B-ROUTE-RETURN.diff`，登记 `vendor/VENDOR.md` §3.10。

- **根因**：透明 Stage 分支 `renderBackground()`（`vendor/renderer/methods-render-background.ts`）清屏前未解绑纹理单元 0。
  上一帧 `drawCopy(curTex)`（`methods-fbo.ts:326-337`）把 `fboATex` 留在单元 0；路由返回后重新注册的 3 个 plain-rect
  （Hero linear/radial + 卡片 backdrop）绘制到 `fboA` 时命中 WebGL 帧缓冲/纹理反馈回路，3 次 `glDrawArrays` 被静默丢弃
  （Console 出现 3 条 `GL_INVALID_OPERATION: glDrawArrays: Feedback loop formed between Framebuffer and active Texture.`）。
  Registry 实际始终正确（修复前返回首页仍是 owners=3 / elementIds=4 / Stage ready / Canvas 同一节点），问题是 Scene FBO 绘制丢失。
- **修复**：透明分支在 `gl.clearColor/gl.clear` 前增加 `gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, null)`（逻辑 +2 行），
  与 R-31（backgroundColor）/wallpaper 分支一致；未改 Shader、Registry、Host、缓存开关或元素配置。
- **验证**：真实点击往返 5 次每次 owners=3 / 4 元素 / 同一 Stage Canvas / 无 GL 警告，截图 `qa/s2-b-route-return-after.png` 视觉恢复；
  透明 Renderer 隔离测试：`setElements([gradient]) → 渲染 → setElements([]) → 渲染 → setElements([gradient]) → 渲染`
  fboA 像素 `[0,129,126,255] → [0,0,0,0] → [0,129,126,255]`（修复前返回帧被丢弃）；
  刷新/滚动/DPR2 尺寸模拟/Stage 初始化失败回退/Context Lost/R-21/R-26/R-31/GL 计数平衡（44/44、38/38、40/40、2/2）/空闲 rAF=0 全部通过。
- **构建**：`npm run build` 成功（138 modules，JS 492.94 kB / gzip 150.89 kB，CSS 30.28 kB / gzip 6.48 kB）。
