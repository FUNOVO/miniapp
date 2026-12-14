# 14 · S1-D（R-26 缓存一致性缺陷修复） · 实施与验收记录

> 第十三轮交付。短轮次：在 S1-A/B/C 基础上修复 **R-26**（多元素场景模糊缓存的滚动误判定），修复后 **S1 正式关闭**，下一轮可进入 S2（页面视觉表面进入 Scene）。本轮不进入 S2。
> 验收记录：`migration-docs/qa/s1-d-r26-tests.txt`；vendor 登记：`src/liquid-glass/vendor/VENDOR.md` §3.4。
> 范围外：TabBar 迁移、页面背景/卡片/面板迁移、S2/S3、Shader 修改、大规模 vendor 重构。

---

## 0. 结论摘要

| 项 | 结果 |
|---|---|
| 修改文件 | `src/liquid-glass/vendor/renderer/index.ts`、`methods-render.ts`、`methods-render-glass-backdrop.ts`（共 3 个文件、纯判定逻辑） |
| 新增文件 | `src/liquid-glass/vendor/VENDOR-PATCH-R26.diff`（本补丁单独 diff）、`src/liquid-glass/vendor/VENDOR-DIFF-UPSTREAM.diff`（当前 vendor 相对上游的全量差异）、`migration-docs/14-s1-d-r26-cache-scroll-fix.md`、`migration-docs/qa/s1-d-r26-tests.txt` |
| 文档追加 | `migration-docs/10-p1-3-global-glass-stage-architecture.md`、`05-risk-list.md`、`03-migration-plan.md`（仅追加修订） |
| R-26 状态 | **已复现 → 已修复**（同脚本修复前后对照：修复前第二块玻璃命中旧缓存且像素为旧色；修复后滚动帧不再查询缓存且像素为新色） |
| 未改动 | `useBlurCache`（保持 true）、scene key 格式、`blurCacheMissesPerFrame`、Shader/blur 算法/绘制顺序/动画参数、公开 API 集合 |
| 构建 | `npm run build` 成功：136 modules，JS 481.59 kB（gzip 147.52 kB） |
| S1 状态 | **关闭**：S1-A（Host/Stage）+ S1-B（注册表）+ S1-C（视口/滚动/服务/所有权）+ S1-D（R-26 修复）完成；S2 未开始 |

---

## 1. 修复前的 vendor 差异基线

对照副本：`.audit-upstream/liquid-glass-webgl-main/src/components/liquid-glass/renderer`（上游 zip 快照）。

| 状态 | 与上游不同的文件 | 说明 |
|---|---|---|
| 修复前（HEAD `567b078`） | `methods-wallpaper.ts`、`methods-dispose.ts`、`methods-toggle.ts` | S2 纹理注入、S8 dummyTex 释放、S1-B `removeToggleGroup` 三个已登记补丁；合并 diff 180 行 / 6 hunk |
| 修复后（本轮） | 上述 3 个 + `index.ts`、`methods-render.ts`、`methods-render-glass-backdrop.ts` | 新增 R-26 帧级滚动判定补丁；全量差异见 `vendor/VENDOR-DIFF-UPSTREAM.diff`（241 行），本补丁单独见 `vendor/VENDOR-PATCH-R26.diff`（61 行） |

---

## 2. 缺陷与根因

`resolveBackdropTex()` 的 scene 分支原实现：

```ts
const isScrolling = this.scrollY !== this._lastBlurCacheScrollY
this._lastBlurCacheScrollY = this.scrollY   // ← 逐元素立即更新
```

- 判定与基准更新发生在**每个元素**的调用里；
- 第一个场景玻璃消费掉“滚动中”状态后，同帧后续玻璃看到 `scrollY === _lastBlurCacheScrollY`，
  误判为静态场景 → 命中旧的 `scene_<id>_<qRadius>_<k|g>` 缓存 → 玻璃显示滚动前的旧内容；
- 与元素 id 无关，只与遍历顺序有关（实测交换两块玻璃顺序后，命中的旧 key 跟着“第二个玻璃”变化）。

复现（修复前，真实 Renderer，DPR=1，两个场景玻璃 + 同帧“改色块 + `setScrollY(2)`”）：

```
warm        : keys=[scene_g0_8_k, scene_g1_8_k]，像素 red/blue
scrollChange: cache .get 日志 = [scene_g1_8_k:HIT]，像素 red/blue   ← 第二块仍为旧蓝
afterClear  : .get = [scene_g0_8_k:MISS, scene_g1_8_k:MISS]，像素 red/magenta
```

---

## 3. 补丁内容（最小、纯判定）

### 3.1 `renderer/index.ts`

- 新增内部字段 `sceneScrollChangedThisFrame = false`（帧级滚动标志）。
- `_lastBlurCacheScrollY` 语义改为“上一次 `render()` 帧的 scrollY”（原先是逐元素更新的比较基准）。

### 3.2 `renderer/methods-render.ts`（`render()` 帧首）

```ts
const sceneScrollChangedThisFrame = this.scrollY !== this.lastRenderedScrollY
this.sceneScrollChangedThisFrame = sceneScrollChangedThisFrame
this._lastBlurCacheScrollY = this.scrollY
if (this.allDirty || sceneScrollChangedThisFrame) { /* 原有脏矩形 push，语义不变 */ }
```

- 滚动判定**每帧一次**；`_lastBlurCacheScrollY` 的更新从“逐元素”移到“每帧”。

### 3.3 `renderer/methods-render-glass-backdrop.ts`（scene 分支）

```ts
const isScrolling =
  this.sceneScrollChangedThisFrame || this.scrollY !== this._lastBlurCacheScrollY
```

- 只读帧级标志，删除逐元素更新语句；
- 第二个子句仅在 `resolveBackdropTex` 于 `render()` 帧外被调用时生效（调试路径），保证帧外调用保守地视为“可能在滚动”。

### 3.4 明确未改动

`useBlurCache`（仍为 true）、scene key 格式、`blurCacheMissesPerFrame`、独立壁纸路径的 `wallpaper_*` 缓存、
blur 算法、Shader、绘制顺序、动画参数、公开方法集合。

---

## 4. 验收结果（任务书列出的 6 项）

| 验收项 | 结果 |
|---|---|
| 两个玻璃元素 | 滚动帧不再查询 scene 缓存（`gets=[]`），g1 像素由旧 blue 变为新 magenta；静止帧 4 次 HIT / 0 MISS，缓存行为不变 |
| 多个玻璃元素 | 三个玻璃：warm 3 keys、hits=9/misses=3；static 6 HIT/0 MISS；scrollChange `gets=[]`，三块像素 red/magenta/green 全部反映新场景 |
| 不同遍历顺序一致 | 顺序 g0→g1 与 g1→g0 结果完全一致（`gets=[]`、像素一致）；修复前两种顺序分别命中 scene_g1 / scene_g0 |
| 场景变色后不命中旧缓存 | 滚动帧内无任何 scene cache 查询，像素为新颜色；停止滚动后若内容在滚动期间变化，旧条目仍可能命中 → 属 R-21（见 §6.1） |
| 静止场景仍正常命中缓存 | 静止帧 HIT 计数与修复前完全一致（2 玻璃 4 HIT、3 玻璃 6 HIT），无额外失效 |
| vendor 补丁与登记 | `VENDOR.md` 新增 §3.4 与表格行；`VENDOR-PATCH-R26.diff`（61 行）与 `VENDOR-DIFF-UPSTREAM.diff`（241 行）已生成；构建通过 |

附加回归：应用 `/home → /book` 正常，旧底栏 glass canvas 与路由联动 fraction/target=1 不变，控制台无错误，`useBlurCache` 仍为 true。

---

## 5. 行为与性能取舍

- **正确性优先**：滚动帧内所有场景玻璃都放弃 scene cache，改为每帧重算（仍受 `blurCacheMissesPerFrame=1` 的逐帧 miss 限流约束）。这比修复前“第一个玻璃实时、其余玻璃用旧缓存”更昂贵，但不会出现新旧混搭的玻璃内容。
- **静止路径不变**：静态场景的缓存命中、绘制次数与修复前一致。
- 与 R-30（`useBlurCache` 为全局开关、无法按路径关闭）的关系：本补丁未改动该开关；滚动期成本需在 S2/S3 结合真实场景规模实测（多块场景玻璃同屏时的帧耗时）。

---

## 6. 残留问题与后续

### 6.1 R-21（未修，需 Host 侧配合）

scene key 不含内容版本：滚动期间内容变化后，缓存条目仍是旧内容，滚动停止后可能再次命中旧条目（实测 `afterScroll` 帧 g1 回到旧蓝）。
Stage/Host 已通过“scene 层元素变化时统一 `clearBackdropBlurCache()`”缓解（S1-C §7.1，`registryCacheInvalidations` 计数可查）；本补丁不改变该行为。

### 6.2 上游疑似行为（与本补丁无关，S2 前需单独定位）

使用 `setBackgroundColor(...)`（而非 wallpaper）时，非玻璃 scene 元素（plain-rect）在**首帧之后不再被重绘**：首帧像素为色块颜色，第二帧起该区域为背景色，`markAllDirty()` 后仍复现；同一场景改用 wallpaper 路径则每帧正常重绘。
本补丁只改滚动判定，不涉及 plain-rect/背景绘制路径，补丁前后表现一致。
影响：S2“页面表面进入 Scene”前必须确认，否则场景表面可能只在首帧可见（本轮不处理，不做额外 vendor 改动）。

### 6.3 真机项

iOS Safari、真机软键盘/地址栏、真实滚动下的模糊成本仍未验证（沿用既有 `[待真机验证]` 标记）。

---

## 7. S1 关闭与下一轮边界

S1 已完成并关闭：Host/Stage 骨架（S1-A）、元素注册表（S1-B）、视口/滚动/服务/数据所有权（S1-C）、R-26 修复（S1-D）。
**下一轮可进入 S2**：把页面背景、卡片、面板等主要视觉表面逐步放入 Scene。S2 开始前需先处理 §6.2 的 plain-rect 重绘疑点与 §6.1 的 R-21 缓存内容版本问题。

本轮到此停止，不进入 S2。
