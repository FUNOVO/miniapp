# 16 · S2 前置 · 场景签名覆盖补齐（S1-F） · 实施与验收记录

> 第十五轮交付（短轮次）。目标：**只做一件事** —— 补齐 `sceneContentVersion` 的场景签名覆盖范围，使所有会改变场景表面像素的配置字段都能正确失效 scene blur cache，并用针对性用例验证；随后即可正式进入 S2。
> 验收记录：`migration-docs/qa/s1-f-scene-signature-coverage.txt`；vendor 登记：`src/liquid-glass/vendor/VENDOR.md` §3.7。
> 本轮**未开始 S2**：未迁移首页背景、图书卡片、个人面板、TabBar，未删除旧底栏 Canvas，未改 Vue 页面与布局。

---

## 0. 结论摘要

| 项 | 结果 |
|---|---|
| 问题（上一轮审查指出） | `sceneSurfaceSignature()` 只覆盖了少量字段（rect + 颜色/文本部分字段），`enterProgress`、`enterStretchFactor`、`scroll`、`text.maxLines`、`text.icon` 等会影响实际绘制的字段**未进入签名**；配置外的运行期状态（toggle track 颜色、slider fill 宽度）也未覆盖 |
| 修复 | ① 场景签名改为**整个元素配置的规范化序列化**（仅排除非视觉字段），字段新增自动覆盖；② 表面元素被标记脏时自增版本；③ 驱动表面的 toggle 组动画时自增版本 |
| 修改文件 | `vendor/renderer/methods-elements.ts`、`index.ts`、`methods-dirty.ts`、`methods-animation.ts` |
| 新增文件 | `vendor/VENDOR-PATCH-S1F.diff`（161 行）、`migration-docs/16-scene-signature-coverage.md`、`migration-docs/qa/s1-f-scene-signature-coverage.txt` |
| 更新文件 | `vendor/VENDOR-DIFF-UPSTREAM.diff`（488 行）、`vendor/VENDOR.md`（§3.6 修订 + §3.7）、`05-risk-list.md`、`03-migration-plan.md` |
| 验证 | 19 个字段用例全部符合预期（影响像素 → 版本自增 + 缓存 miss；非视觉字段 → 不失效）；toggle track 动画 → 版本自增；玻璃元素变化 → 不失效；R-26 与静止命中不回归 |
| 构建 | `npm run build` 成功：136 modules，JS 483.23 kB（gzip 148.04 kB） |
| S2 状态 | **前置正确性门禁通过**（R-21 覆盖补齐 + R-31 + R-26 回归）；S2 本身仍未开始，下一轮授权后进行 |

---

## 1. 审查意见对应的缺口分析

上一轮（第十四轮）实现中，`sceneSurfaceSignature()` 只覆盖：

- `plain-rect`：rect + `plainRect.color`
- `progressive-blur`：rect + `blurRadius` / `tintColor` / `tintIntensity`
- `text`：rect + `content` / `color` / `fontSizePx` / `fontWeight` / `align` / `wrap` / `paddingPx` / `valign` / `halo`

缺失且**确实影响像素**的字段（依据渲染路径实测）：

| 字段 | 影响来源 | 是否进入本轮签名 |
|---|---|---|
| `enterProgress` / `enterSafeProgress` / `enterStretchFactor` | `renderPlainRectElement` / `renderTextElement` 的 r2 计算（位移/缩放/拉伸/透明度） | ✔ |
| `scroll` | 渲染循环 `effRect()`：`scroll:true` 时 `y = rect.y - scrollY` | ✔ |
| `clipRect` | `renderPlainRectElement` / `renderTextElement` 的裁剪 | ✔ |
| `cornerRadius` | SDF 形状 | ✔（原已覆盖） |
| `useContinuousSdf` | 连续曲率 SDF 路径 | ✔ |
| `text.maxLines` / `text.icon` | 文本栅格化（`methods-raster.ts`：换行截断、图标绘制） | ✔ |
| `text.fontSizePx` / `fontWeight` / `align` / `wrap` / `paddingPx` / `valign` / `halo` | 文本栅格化 | ✔ |
| `rect` 全量 | 位置与尺寸 | ✔ |
| `id` | 缓存 key 本身 | 排除（key 已含 id） |
| `hitRect` | 仅触摸命中区域，不影响像素 | 排除（避免无意义失效） |

另有**配置不变但像素会变**的一类：依赖运行期状态的表面（`isToggleTrack` 的颜色插值、`isSliderFill` 的宽度、`isBottomTabContent` 的缩放）——上一轮完全未覆盖，本轮补齐。

---

## 2. 修复原理

### 2.1 规范化全配置签名（methods-elements.ts）

```ts
const NON_VISUAL_SURFACE_FIELDS = new Set(['hitRect', 'id'])

function canonicalValue(value: unknown): string { /* 排序键的确定性序列化 */ }

function sceneSurfaceSignature(el: GlassElementConfig): string {
  if (el.kind === 'button' || el.kind === 'glass-shape') return ''  // 玻璃元素不参与
  return canonicalValue(el)                                        // 非玻璃表面：整份配置
}
```

- 采用**整份配置的规范化签名**而不是逐字段白名单：以后新增任何影响像素的字段都会自动纳入，无需再逐轮补审计；
- 仍然只对**非玻璃表面**（`plain-rect` / `progressive-blur` / `text`）计算：玻璃元素变化不失效 scene cache（决策 4）；
- 仅排除两个非视觉字段（`hitRect`、`id`）。

### 2.2 运行期状态导致的表面变化

- `methods-elements.ts` 在 `setButtons()` 中额外维护两个集合：
  - `surfaceIds`：所有非玻璃表面元素的 id；
  - `surfaceGroupIds`：驱动表面的 toggle 组（`isToggleTrack` / `isSliderFill` / `isBottomTabContent` 的 groupId）。
- `methods-dirty.ts`：`markElementDirty(id)` 时，若该 id 属于 `surfaceIds` → `sceneContentVersion++`
  （表面被标记脏即代表其像素变了：按压着色、动画填充、文本重栅格化）。
- `methods-animation.ts`：toggle 组动画帧中若该组在 `surfaceGroupIds` 内 → `sceneContentVersion++`
  （轨道/填充随分数动画变化，配置未变但场景内容在变）。

### 2.3 明确未做

不改 `useBlurCache`、不清 `backdropBlurCache`、不改 scene key 格式、不改 `blurCacheMissesPerFrame`、
不改 Shader / blur 算法 / 绘制顺序 / 动画参数、不新增公开 API；玻璃元素变化仍不失效 scene cache。

---

## 3. 验收结果

### 3.1 字段覆盖（19 个用例）

影响像素的字段全部满足“**版本自增 + 缓存 miss**”：`plainRect` 的 color/posX/size/clipRect/cornerRadius/
enterProgress/enterSafeProgress/enterStretchFactor/scroll/useContinuousSdf；`text` 的 content/color/fontSizePx/
maxLines/icon/align/halo；`progressiveBlur` 的 blurRadius。
非视觉字段 `hitRect`：**版本不自增、缓存不 miss**（不无意义地清缓存）。

### 3.2 运行期状态依赖

- toggle track 动画：version 2→3、misses=1 → 配置未变也能正确失效；
- 仅玻璃元素变化：version 不变、misses=0 → 保留决策 4。

### 3.3 R-26 与静止命中回归

静止帧 misses=0（2 玻璃 lookups=4、3 玻璃 lookups=6）；滚动帧 lookups=0、misses=2/3；交换遍历顺序结果一致。

### 3.4 应用回归

`/home` Stage ready（version=0、useBlurCache=true）；`/book` 底栏 fraction/target=1；空闲 1s rAF 增量 0；
卸载后 GL 平衡（65/65、39/39、39/39、2/2）、canvases 归零、监听 7/7 成对；控制台无 JS 异常。

> 备注：一次早期回归在**旧标签页**出现 Stage failed，根因是上一轮遗留的浏览器注入脚本缺少
> `listeners` 对象（`window.__qa.listeners.added` 抛错引发 Vue 挂载级联错误），干净标签页复测全部正常，
> 与本次代码改动无关。

---

## 4. vendor 补丁与登记

| 补丁 | 文件 | diff |
|---|---|---|
| S1-F | `renderer/index.ts`（`surfaceIds` / `surfaceGroupIds` 字段）、`methods-elements.ts`（规范化全配置签名 + 集合维护）、`methods-dirty.ts`（表面脏标记自增）、`methods-animation.ts`（驱动表面的组动画自增） | `vendor/VENDOR-PATCH-S1F.diff`（161 行） |
| 全量 | vendor 相对上游的累计差异（S2 / S8 / S1-B / S1-D / S1-E / S1-F） | `vendor/VENDOR-DIFF-UPSTREAM.diff`（488 行） |

登记见 `vendor/VENDOR.md` §3.6（修订）与 §3.7（S1-F）。

---

## 5. 已知限制与未验证项

- **规范化签名随配置体积线性增长**：`setElements()` 每次会对非玻璃表面做一次规范化序列化；当前元素数极少（个位数），
  实测无感知；若 S2 后表面数量增长到数百，可改为按 kind 的字段白名单 + 缓存化签名（需另行评审）。
- **动画表面会逐帧失效缓存**：`enterProgress` 类动画表面每帧改配置 → 每帧版本自增 → scene 缓存逐帧重算。
  这是“内容变了就必须失效”的正确行为，但成本需在 S2 真实页面规模下评估（必要时对该类表面禁用缓存或接受更高帧耗）。
- **运行期像素变化仍依赖上述两条通道**（脏标记 / 组动画）；若将来出现新的运行期像素来源（例如 GPU 侧动画、
  外部纹理更新），需要补充对应通道，否则会出现同类“配置未变但内容变了”的缺口。
- iOS Safari / 真机 GPU / 多表面同屏的实测成本未验证（沿用既有 `[待真机验证]` 标记）。

---

## 6. S2 前置门禁结论

| 门禁项 | 状态 |
|---|---|
| R-21 机制（内容版本 + 条目失效） | 通过（第十四轮） |
| R-21 **签名覆盖完整性** | **本轮补齐并逐字段验证** |
| R-31 plain-rect 持续绘制 | 通过（第十四轮） |
| R-26 帧级滚动判定 | 回归通过 |
| 静止场景缓存命中 | 未受影响 |
| 资源计数 / 空闲 rAF / 页面回归 | 通过 |

**S2 前置渲染正确性门禁通过**；S2（页面背景/卡片/面板进入 Scene）本轮未开始，等待下一轮授权。
