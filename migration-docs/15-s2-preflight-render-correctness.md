# 15 · S2 前置渲染正确性修复（R-21 + R-31） · 实施与验收记录

> 第十四轮交付。S2 前置修复轮次：**R-21**（场景内容变化后旧 blur cache 仍被命中）与 **R-31**（solid 背景路径下 plain-rect 只画首帧）已定位根因并修复；**R-26 回归通过**。
> 验收记录：`migration-docs/qa/s1-e-preflight-render-correctness.txt`；vendor 登记：`src/liquid-glass/vendor/VENDOR.md` §3.5 / §3.6。
> 本轮**未开始 S2**：未迁移首页背景、图书卡片、个人面板、TabBar，未删除旧底栏 Canvas，未改 Vue 页面与布局。

---

## 0. 结论摘要

| 项 | 结果 |
|---|---|
| 修改文件 | `vendor/renderer/methods-render-background.ts`（R-31）、`vendor/renderer/index.ts`、`methods-elements.ts`、`methods-render-glass-backdrop.ts`、`methods-scroll.ts`、`methods-wallpaper.ts`（R-21）、`src/liquid-glass/host/GlassRendererHost.js`（snapshot 增补 `sceneContentVersion`） |
| 新增文件 | `vendor/VENDOR-PATCH-S1E-R31.diff`（24 行）、`vendor/VENDOR-PATCH-S1E-R21.diff`（161 行）、`migration-docs/15-s2-preflight-render-correctness.md`、`migration-docs/qa/s1-e-preflight-render-correctness.txt` |
| 更新文件 | `vendor/VENDOR-DIFF-UPSTREAM.diff`（全量上游差异，401 行）、`vendor/VENDOR.md`（§3.5 / §3.6 + 表格）、`05-risk-list.md`、`03-migration-plan.md` |
| R-21 | **已关闭**：scene 缓存条目带场景内容版本，内容变化即失效（不再依赖“只在滚动期间绕过缓存”） |
| R-31 | **已关闭**：solid 背景路径解绑纹理单元 0，消除帧缓冲/纹理反馈回路，plain-rect 逐帧正常绘制 |
| R-26 | **回归通过**：2/3 玻璃、交换遍历顺序、静止命中、`useBlurCache=true` 全部保持 |
| 构建 | `npm run build` 成功：136 modules，JS 482.69 kB（gzip 147.85 kB） |
| S2 状态 | 前置正确性门禁通过；S2 本身未开始（下一轮授权后再做） |

---

## 1. 审计结论

### 1.1 R-31 根因：WebGL 帧缓冲/纹理反馈回路（draw 被静默丢弃）

调用链：

```
render() (methods-render.ts)
  └─ renderBackground() (methods-render-background.ts)
       ├─ bindFBO(fboA)                  ← fboA 的颜色附件就是 fboATex
       ├─ gl.disable(gl.BLEND)
       └─ backgroundColor 分支: drawSolidFill()   ← 不重绑纹理单元
  └─ 元素循环 → renderPlainRectElement() → bindFBO(curFbo=fboA) → gl.drawArrays(...)
       └─ plain-rect 程序声明 sampler `uContinuousSdf`，默认采样单元 0
```

- 上一帧末尾的最终 blit `drawCopy(curTex)` 把场景纹理 `fboATex` 留在**纹理单元 0**；
- 下一帧 `bindFBO(fboA)` 时单元 0 上的纹理正是 fboA 的附件 → **反馈回路**，
  WebGL 规范要求丢弃这类 draw（非报错），于是 plain-rect 从第二帧起消失；
- wallpaper 分支恰好会 `bindTexture(TEXTURE_2D, wallpaperTexture)` 重绑单元 0 → 不构成回路 → 不复现。

实测证据：失败帧 draw 前采样到 `units[0]=fboATex` 且绑定 FBO=fboA；每帧绘制前解绑纹理单元后连续三帧均正常。

### 1.2 R-21 根因：scene 缓存条目没有内容版本

- scene key 为 `scene_<id>_<qRadius>_<k|g>`，不含任何内容标识；
- 内容变化后旧条目仍留在 Map 中：滚动期间因“跳过缓存”看不到旧内容，但**滚动停止后旧条目会被重新命中**；
- Host 侧只有“scene 层签名变化”才做全局 `clearBackdropBlurCache()`，因此：不经注册表的内容变化、
  非 scene 层变化、滚动期间变化后停止滚动等路径都可能继续使用旧缓存。

### 1.3 变更路径审计（逐条确认是否被覆盖）

| 变化路径 | 是否经过 Host 的 sceneChanged 检测 | 本轮机制覆盖情况 |
|---|---|---|
| Registry register（scene 层） | 是（Host 清缓存） | 版本自增 ✔ |
| Registry register（非 scene 层表面） | 否 | 版本自增（表面元素变化）✔ |
| Registry update（含位置/尺寸/颜色变化） | 是（若在 scene 层） | 版本自增 ✔ |
| Registry unregister（移除表面元素） | 是 | 版本自增 ✔ |
| 非玻璃表面元素增删改（不经注册表，直接调 renderer） | 否 | 版本自增 ✔ |
| 玻璃元素变化（指示器/按压） | 否（刻意不清缓存） | **不**自增（保留决策 4）✔ |
| wallpaper 变化 | vendor 内部已清缓存 | 版本自增 ✔（场景内容变了） |
| backgroundColor 变化 | 否 | 版本自增 ✔ |
| 滚动期间内容变化 → 停止滚动 | 部分 | 版本失配 → 重新计算 ✔ |
| 内容变化与滚动同帧 | 部分 | 版本失配 + 滚动跳过缓存 ✔ |
| 运行期非配置驱动的表面重绘 | 否 | **未覆盖**（已知限制，需上层显式失效） |

---

## 2. 修复原理

### 2.1 R-31（vendor，最小改动）

`methods-render-background.ts` 的 `backgroundColor` 分支在 `drawSolidFill()` 之前解绑纹理单元 0：

```ts
gl.activeTexture(gl.TEXTURE0)
gl.bindTexture(gl.TEXTURE_2D, null)
this.drawSolidFill(r, g, b, 1)
```

与 wallpaper 分支“占用单元 0 前先重绑”的既有约定一致；**只改这一处**，不动 Shader、绘制顺序、玻璃折射算法。

### 2.2 R-21（vendor，场景内容版本）

| 位置 | 改动 |
|---|---|
| `index.ts` | 新增实例字段 `sceneContentVersion = 0`；`backdropBlurCache` 条目类型增加可选 `sceneVersion` |
| `methods-elements.ts` | `setButtons()` 计算非玻璃表面元素（`plain-rect` / `progressive-blur` / `text`）的绘制签名（rect + 颜色/文本/字号/排版等），与上一份元素表比较；增删改任一表面元素即 `sceneContentVersion++`；玻璃元素不参与 |
| `methods-render-glass-backdrop.ts` | scene 分支查表时校验 `entry.sceneVersion === this.sceneContentVersion`，不匹配即按 miss 处理（随后由新模糊覆盖同一 key）；写入条目时记录当前版本 |
| `methods-scroll.ts` | `setBackgroundColor()` 真正改变颜色时 `sceneContentVersion++` |
| `methods-wallpaper.ts` | `uploadWallpaper()` 上传新壁纸后 `sceneContentVersion++` |

### 2.3 缓存失效策略（全局）

| 触发 | 动作 | 作用范围 |
|---|---|---|
| 场景内容变化（表面元素增删改 / 背景色 / 壁纸） | `sceneContentVersion++`；旧 scene 条目版本失配 → 视为 miss | **仅 scene 缓存条目**；`wallpaper_*`（独立壁纸）缓存不受影响 |
| 滚动帧（R-26） | 跳过 scene 缓存（`sceneScrollChangedThisFrame`） | 仅当前帧 |
| 玻璃元素变化（指示器/按压/拖拽） | 不失效任何缓存 | 保留决策 4 |
| Registry 提交中 scene 层变化 | Host 仍调用一次全局 `clearBackdropBlurCache()`（S1-C 已验证的粗粒度保险） | 全局，但只在 scene 层提交变化时 |
| resize 实际尺寸变化 | vendor `resizeFBOs()` 内部已清缓存 | 全局（vendor 既有行为） |
| wallpaper 替换 | vendor `uploadWallpaper()` 内部已清缓存 | 全局（vendor 既有行为） |

明确**未做**：每帧无条件清缓存、全局关闭 `useBlurCache`、随机化 key、破坏静止场景命中。

> 说明：Host 的“scene 层变化即全局清理”与 renderer 的版本机制并存。前者是 S1-C 已验收的粗粒度保险，
> 后者是精确机制；两者互不冲突。S2 可评估移除 Host 的全局清理，以保留 `wallpaper_*` 缓存（仅影响性能，不影响正确性）。

---

## 3. 验收结果

### 3.1 R-31（backgroundColor 路径）

| 项 | 结果 |
|---|---|
| A 单 plain-rect 连续三帧 | red / red / red（修复前 blue→white→white） |
| B 多 plain-rect 叠加与顺序 | red,blue,green，两帧一致 |
| C 改颜色 | red → green → green |
| D 改位置/尺寸 | 旧位置白、新位置红（正确跟随） |
| E wallpaper 路径 | red / red / red（行为未变） |
| F 两个玻璃采样 plain-rect | g0=red、g1=blue（折射内容正确） |
| G 连续滚动 | scroll:true 表面随 scrollY 正确移动 |
| H 连续 resize | 两次 resize 后仍正确绘制 |
| I clearBackdropBlurCache | 清理前后均正确绘制 |

### 3.2 R-21

| 项 | 结果（两玻璃 / 三玻璃，两种遍历顺序一致） |
|---|---|
| A 预热 | lookups=8/12，misses=2/3，hits=6/9；像素 red/blue(/green) |
| B 不滚动改一个 scene 色块 | misses=2/3（重新计算），像素 red/magenta → 新内容立即可见 |
| C 滚动帧内改内容 | lookups=0，misses=2/3，像素为新内容 |
| D 滚动停止后 | lookups=6/9、misses=2/3、hits=4/6，像素仍为新内容（不再命中旧缓存） |
| E 两块 / 三块玻璃 | 均通过 |
| F 交换遍历顺序 | 与正序结果完全一致 |
| G 两个 Scene owner 同时更新 | 一次合并提交（setEl +1），版本只自增一次 |
| H 仅玻璃元素变化 | misses=0、hits=6，版本不变 → 未无意义失效 Scene 缓存 |
| I 静止且内容未变 | misses=0，全部命中 |

其它路径：unregister / wallpaper 变化 / backgroundColor 变化均触发版本自增与旧条目失效。

### 3.3 R-26 回归

滚动帧 lookups=0（完全不查询 scene 缓存），2/3 玻璃与两种顺序结果一致；静止帧 misses=0 全部命中；
`useBlurCache` 全程为 true；`blurCacheMissesPerFrame` 仍为默认 1。

### 3.4 性能与资源

- 逐帧 hit/miss 与第十三轮一致（静止命中不变；滚动帧每块场景玻璃各自重算，受 1/帧 限流约束，后续帧补齐）。
- 应用卸载后 GL 计数平衡：texture 66/66、framebuffer 39/39、program 39/39、buffer 2/2；canvases 归零；监听 add/remove 成对。
- 空闲 1s×2 窗口 rAF=0；Stage 与旧底栏 `needsRedraw=false / rafId=null / animRafId=null`。
- 路由切换后 900ms 内 11 次 rAF 来自底栏指示器弹簧收敛尾巴，收敛后归零（非泄漏）。

---

## 4. vendor 补丁与登记

| 补丁 | 文件 | diff |
|---|---|---|
| R-31 | `renderer/methods-render-background.ts` | `vendor/VENDOR-PATCH-S1E-R31.diff`（24 行） |
| R-21 | `renderer/index.ts`、`methods-elements.ts`、`methods-render-glass-backdrop.ts`、`methods-scroll.ts`、`methods-wallpaper.ts` | `vendor/VENDOR-PATCH-S1E-R21.diff`（161 行） |
| 全量 | vendor 相对上游的累计差异（S2 / S8 / S1-B / S1-D / S1-E） | `vendor/VENDOR-DIFF-UPSTREAM.diff`（401 行） |

登记见 `vendor/VENDOR.md` §3.5（R-31）与 §3.6（R-21），含接口参数、清理/不清理范围、性能取舍与残留。

---

## 5. 已知限制与未验证项

- 运行期**非配置驱动**的表面重绘（将来若引入带 enterProgress 动画的表面）不改变配置签名，版本机制无法发现 → 需上层显式失效缓存。
- 玻璃元素动画不参与版本计算（刻意保留决策 4）。若未来出现“玻璃互相折射且玻璃本身属于场景内容”的形态，需重新评估。
- iOS Safari / 真机 GPU / 多玻璃同屏滚动的实际成本未实测；滚动帧每块场景玻璃各自重算模糊（与第十三轮一致）。
- `setBackgroundColor` 路径的反馈回路修复仅覆盖 `renderBackground()`；`renderDialogBackdrop()` 的 solid 分支绑定的是 `dialogBackdropFbo`（其附件不是场景纹理），无同类回路，未改动。
- 本轮未做真实页面视觉迁移，因此“页面表面进入 Scene 后的视觉一致性”仍属 S2 验收范围。

---

## 6. S2 前置门禁结论

| 门禁项 | 状态 |
|---|---|
| R-21 场景内容变化与缓存失效一致性 | **通过（已关闭）** |
| R-31 plain-rect 在 solid 背景路径下持续绘制 | **通过（已关闭）** |
| R-26 帧级滚动判定（第十三轮成果） | **回归通过** |
| 静止场景缓存命中能力 | 未受影响 |
| 资源计数平衡 / 空闲无 rAF | 通过 |
| 现有页面与 P1-2 回归 | 通过 |

**S2 前置渲染正确性门禁通过**；S2（页面背景/卡片/面板进入 Scene）本轮未开始，等待下一轮授权。
