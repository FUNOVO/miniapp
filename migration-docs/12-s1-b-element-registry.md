# 12 · S1-B 全局 Glass Stage 元素注册表 · 实施与验收记录

> 第十一轮交付。严格按第十一轮任务书仅实施 **S1-B**：全局元素注册表 `GlassElementRegistry`（由 `GlassRendererHost` 唯一持有）、确定性 layer/seq 排序、同 tick 批量合并 flush、整表替换副作用隔离、D4 最小 vendor 补丁 `removeToggleGroup(groupId)`、缓存所有权边界。
> 基线：`d288e82`（S1-A 完成）；验证记录见 `migration-docs/qa/s1-b-tests.txt`。
> **未实施**：滚动同步、`setScrollY` / `setContentHeight`、DPR/resize 策略修改、页面背景/卡片/面板迁移、业务玻璃元素、TabBar 迁入全局 Stage、删除旧底栏 Canvas、Shader/Renderer 核心修改、R-26 复现、S1-C、S2。

---

## 0. 结论摘要

| 项 | 结果 |
|---|---|
| 新增文件 | `src/liquid-glass/host/GlassElementRegistry.js`、`src/liquid-glass/vendor/VENDOR-PATCH-S1B.diff`、`migration-docs/12-s1-b-element-registry.md`、`migration-docs/qa/s1-b-tests.txt` |
| 修改文件 | `src/liquid-glass/host/GlassRendererHost.js`（持有注册表、注册表门面、Host 唯一提交入口、失败/Context Lost 拦截）、`src/liquid-glass/vendor/renderer/methods-toggle.ts`（最小补丁 +`removeToggleGroup`）、`src/liquid-glass/vendor/VENDOR.md`（登记 §3.3）、`migration-docs/10-...md` / `05-risk-list.md`（追加修订，不删历史） |
| 未修改 | `GlassStage.vue`（无需改动，`snapshot()` 自动包含 `registry`）、`App.vue`、`TabBar.vue`、`GlassTabBarCanvas.vue`、`use-glass-tabbar.js`、`adapter/*`、Shaders、其他 vendor 方法、页面/样式 |
| 核心保证 | `setElements()` 只在 Host 私有 `#commitRegistryPlan` 调用；每次提交都是所有 owner 合并后的**完整有序表**；单 owner 更新/注销不会删除其他 owner 的 `buttonStates/fgTextures/elFboCache`；D4 按 groupId 精确清理单组 toggle 状态且不影响其他组 |
| R-26 | **未解决**，保留为 S3 硬门禁；未修改 `useBlurCache`、未全局关闭 blur cache；仅建立注册表→Host 的缓存失效所有权边界（scene 层变化由 Host 调 `clearBackdropBlurCache()` 一次） |
| 构建 | `npm run build` 通过：135 modules，JS 472.82 kB（gzip 145.45 kB），CSS 30.11 kB（gzip 6.46 kB） |
| 验收 | 任务书第九节 18 项全部验证，记录见 §9 与 `qa/s1-b-tests.txt` |

---

## 1. 实施前审计（以当前源码为准）

审计基线：`master` HEAD `d288e82`，工作区干净，与 `origin/master` 同步。

| 审计对象 | 源码事实（本轮编码前） | 对设计的影响 |
|---|---|---|
| `GlassRendererHost.js` | S1-A 私有字段保存 renderer/canvas；公开 `init/resize/dispose/snapshot`；失败/Context Lost 即 teardown 并把 renderer 置 null；无注册表 | 在 Host 内部新增 `#registry` 与统一提交入口；renderer 仍不外露；失败/Context Lost 由 Host 提交前拦截 |
| `GlassStage.vue` | 持有 Host，DEV 探针 `window.__glassStage.snapshot()` | Host snapshot 增补 `registry` 与 live 状态字段即可，无需改 Stage |
| `setElements()`（`methods-elements.ts:76-234`） | `setElements → setButtons`，**整表替换** `this.buttonConfigs = configs`；末行 `requestRender()` | 注册表每次必须提交所有 owner 合并后的完整表；不得增量/单 owner 直接提交 |
| 元素清理行为（`methods-elements.ts:155-193`） | 仅对「上一次表中存在、本次表不存在」的 id 清理：`buttonStates.delete(id)`、`fgTextures` 删除并 `gl.deleteTexture`、`fgDirtyIds.delete(id)`、`deleteElFboCacheEntry(id)`；新 id 创建默认 `buttonStates`；保留 id 保留其状态（仅按差异标 `fgDirtyIds` / `markElementDirty`） | 合并完整表即可保留其他 owner 的状态/纹理/缓存；若组件直接提交自己的数组，会误删其他 owner 全部状态/纹理/elFbo |
| `toggleStates`（`methods-toggle.ts:54-104`、`methods-tabs.ts:41-71`） | `Map<groupId, ToggleGroupState>`；`ensureToggleState` 对已存在组只更新 `pressedScale/valueRangeSpan`，不重置 `fraction/targetFraction`；**全 vendor 无按 groupId 删除/清空的公开 API**；`setElements` 不清理 toggleStates | 必须新增最小 vendor API 按 groupId 删除；注销后不残留；重建组时 `ensureToggleState(initialFraction=index)` 保证首帧直接落位 |
| `toggleStates` 引用点 | 渲染变换/绘制/动画循环通过元素上的 `isToggleKnob/isToggleTrack/isSliderFill/isBottomTabContainer/isBottomTabContent/isBottomTabIndicator.groupId` 查找；`markGroupDirty(groupId)` 遍历元素匹配这 6 个字段 | 注册表 `groupIds` 从元素这 6 个字段的 `groupId` 精确推导/校验，确保所有权与清理范围完整 |
| `dispose()`（`methods-dispose.ts`） | 取消 `rafId/animRafId`；删除 texture/framebuffer/program/buffer；不处理 `toggleStates`（随实例丢弃） | Host dispose 时继续整体销毁 Renderer；单组清理不触碰 GL/FBO/program |
| `backdropBlurCache`（`methods-fbo.ts:248-262`、`methods-render-glass-backdrop.ts`） | `Map<key,{fb,tex,...}>` + FBO 池 + snapshots；公开清理 API 只有全局 `clearBackdropBlurCache()`（`resizeFBOs` 实际改尺寸时、`uploadWallpaper`、`useBlurCache` 切换会调用）；无按 id 清理 | 注册表不直接清缓存；本轮只记录 scene 层变化并由 Host 唯一入口决定调用 `clearBackdropBlurCache()`；R-26（scene 滚动误判）不在本轮修 |
| 现有 Adapter | `use-glass-tabbar.js` 使用独立 `createRendererHost` + 自己的 canvas，直接调用自己的 `renderer.setElements()` / `clearBackdropBlurCache()`；`GlassLabView.vue` 为 P0 独立实验页 | 仅作为纯工厂（几何/元素）可复用；本轮不修改、不迁移，Stage 注册表与旧底栏独立 Renderer 互不感知 |
| P0 元素工厂 | `adapter/p0-elements.js` 提供满足必填字段的 `makeP0Glass/makeP0BarTop` 等 | 作为 S1-B 验证的真实元素配置来源（不新增业务元素） |

**兼容性结论**：注册表方案与 Renderer 当前整表替换实现完全兼容——注册表持有“每个 owner 的元素 + 全局顺序”，Host 每次只提交完整表；所有“移除了什么”的判断由 Renderer 对整表做差分（`prevIds - nextIds`），不会误删未注销 owner 的资源。

---

## 2. 文件职责与架构

```
App.vue
└── GlassStage.vue (未改)
      └── GlassRendererHost (唯一持有 renderer + registry)
            ├── #s.renderer / canvas / 生命周期 / 计数器 (S1-A)
            ├── #registry: GlassElementRegistry
            │     ├── 状态：Map<ownerId,{ownerId,layer,layerOrder,seq,elements,groupIds}>
            │     ├── API：register / update / unregister / getSnapshot / flush
            │     ├── 调度：queueMicrotask 合并同 tick 变更
            │     └── 产出：plan { elements, elementIds, groupIds, removedGroupIds, changedOwners, sceneChanged, revision }
            ├── 公开门面（业务/测试唯一入口，不含 renderer）：
            │     register(ownerId, config) / update(ownerId, elements) /
            │     unregister(ownerId) / getRegistrySnapshot() / flushRegistry()
            └── #commitRegistryPlan(plan)  ← 全项目唯一调用 renderer.setElements() 的位置
                  ├── 守卫：disposed/failed/contextLost/!initialized/gl.isContextLost()
                  ├── renderer.setElements(plan.elements)       （完整有序表）
                  ├── renderer.removeToggleGroup(groupId) × removedGroupIds（D4）
                  ├── plan.sceneChanged → renderer.clearBackdropBlurCache()（缓存所有权）
                  └── 失败 → 回滚 renderer.setElements(previousElements)（保留上一份有效表）
```

- `GlassStage.vue` 未修改：Host 的 `snapshot()` 已包含 `registry: host.getRegistrySnapshot()` 及 live 的 `elementIds / buttonStateIds / toggleGroupIds / toggleGroupSummary / fgTextureIds / fgDirtyIds / elFboCacheIds / blurCacheKeys / useBlurCache`，DEV 探针 `window.__glassStage.snapshot()` 可读。
- 未在 Stage 增加 `provide/inject`（本轮无业务 owner，任务禁止创建业务玻璃元素；等待 S1-C/S3 首个适配器接入时再按 `10` §4.2 注入只读句柄）。

---

## 3. 注册表数据结构

```js
// GlassElementRegistry.js（实现在 Host 私有字段中，仅此一份）
Map<ownerId, {
  ownerId: string,          // 非空字符串（trim 后非空）；作为唯一所有者键
  layer: 'scene'|'page-glass'|'fixed'|'overlay',
  layerOrder: 0|10|20|30,   // 由 layer 固定映射
  seq: number,              // 单调递增注册序号（不复用）
  elements: GlassElementConfig[],  // 数组浅拷贝（元素对象引用由调用方保持不可变约定）
  groupIds: string[],       // 由元素 6 个 groupId 字段推导 + 与 config.groupIds 精确校验；排序后存储
}>
```

- 另有内部 applied 快照：`#appliedEntries`（上次成功提交时的 entries 克隆）、`#appliedSignature`、`#appliedSceneSignature`、`#appliedElementIds`、`#appliedGroupIds`、`#appliedRevision`，用于变更检测、`removedGroupIds`、`sceneChanged` 与提交失败回滚。
- 计数器：`registerCalls/updateCalls/unregisterCalls/validationErrors/flushes/noopFlushes/commitAttempts/appliedFlushes/skippedUnchanged/blockedFlushes/failedFlushes/rollbacks`。
- Host 侧计数：`registryCommitAttempts/registrySetElementsCalls/registryCommitted/registryCommitBlocked/registryCommitFailures/registryRollbackCalls/registryRollbackSuccesses/registryRollbackFailures/registryToggleGroupRemovals/registryToggleGroupsRemoved/registryGroupCleanupErrors/registrySceneChanges/registryCacheInvalidations`。

---

## 4. API 契约

### 4.1 注册表（Host 门面与 `GlassElementRegistry` 同名方法）

| 方法 | 参数 | 行为 | 失败/返回 |
|---|---|---|---|
| `register(ownerId, config)` | `ownerId: string`；`config: { layer, elements, groupIds? }` | 校验 layer、elements、groupIds 与全局 id/groupId 冲突；写入 entry，`seq = ++nextSeq`；置脏并调度微任务 flush | 校验/重复/冲突抛 `GlassRegistryError`（同步），**任何状态不变、不调度 flush**；成功返回 owner 摘要 |
| `update(ownerId, elements)` | `ownerId` 必须已注册；`elements: GlassElementConfig[]` | 仅替换该 owner 的 elements；**layer、seq 不变**；groupIds 从新 elements 重新推导（被移除的组在提交时清理）；置脏调度 | 未知 owner / 校验 / 跨 owner 冲突抛错，旧 entry 与已提交状态完全保留（原子） |
| `unregister(ownerId)` | `ownerId` | 移除 owner 的 elements + groupIds；置脏调度 | 未知 owner 返回 `false`，不置脏不调度（幂等）；成功返回 `true` |
| `getSnapshot()` | — | 返回纯对象快照（见 §4.3），不含元素对象引用/renderer | — |
| `flush()` | — | 合并当前全部 owner，按 layerOrder→seq 排序生成完整表；比较 canonical 签名；调用 Host commit；处理 applied / unchanged / blocked / failed | 永不抛异常；返回 `{ status: 'applied'\|'unchanged'\|'blocked'\|'failed'\|'noop'\|'dry-run', applied, ... }` |

**元素校验规则**：`elements` 必须为数组；每个元素为非 null 非数组对象；`id` 为非空字符串；同一 owner 内 id 不得重复；不同 owner 间 element id 不得冲突。`groupIds` 从元素字段 `isToggleKnob / isToggleTrack / isSliderFill / isBottomTabContainer / isBottomTabContent / isBottomTabIndicator` 的 `.groupId` 推导（字段存在时必须是含非空字符串 `groupId` 的对象）；如果 `config.groupIds` 传入，必须是数组/Set、项为非空字符串、无重复，且与推导集合**精确相等**（缺/多均报错）；groupId 全局只能归属一个 owner。未对元素其余 60+ 渲染字段做深层 schema 校验（保持最小校验，不复制 Renderer 参数表）。

### 4.2 顺序规则的明确回答（确定性排序，不依赖 Map 遍历顺序）

| 问题 | 结论 |
|---|---|
| layer 顺序 | 固定数值：`scene=0` → `page-glass=10` → `fixed=20` → `overlay=30`（导出 `GLASS_LAYER_ORDER`） |
| 同 layer 排序 | 按 `seq` 升序；`seq` 从 1 开始严格单调递增、全局唯一 |
| 排序实现 | 每次 `#sortedEntries()` 对 `[...entries.values()]` 显式 `.sort((a,b)=> a.layerOrder-b.layerOrder \|\| a.seq-b.seq)`；所有者语义顺序与 Map 插入/删除偶然行为无关 |
| layer 是否允许更新 | **不允许**：`update(ownerId, elements)` 无 layer 参数，保留原 layer/layerOrder；需改 layer 必须先 `unregister` 再 `register`（获得新 seq） |
| 更新后是否改变 seq | **不改变**：`update` 保留原 seq；同 owner 元素顺序由传入 elements 数组顺序决定，所有者跨 owner 位置不变 |
| 同一 owner 重复 register | **抛错** `owner "<id>" is already registered`；原 owner、seq、已提交状态全部不变，不消耗新 seq |
| 不同 owner 使用相同 element id | **抛错** `element id "<id>" is already owned by owner "<other>"`；后注册/更新失败且原子回滚（不改已有 owner） |
| 不同 owner 使用相同 groupId | **抛错** `groupId "<g>" is already owned by owner "<other>"` |
| unregister 后重新 register | **获得新的 seq**（`nextSeq` 不复用、不回退），因此排在同 layer 现有 owner 之后，即便原先位置更靠前 |
| 提交失败回滚后的 seq | `nextSeq` 保持单调不回退（可能留序号空洞），保证重新注册永远取得严格更大的 seq |
| 同一 owner 内元素顺序 | 即传入 `elements` 数组顺序（RenderConfig 数组顺序 = 绘制 z 序，如容器先于指示器） |

### 4.3 `getSnapshot()` 字段

```
{
  layers, revision, appliedRevision, dirty, scheduled,
  owners: [{ ownerId, layer, layerOrder, seq, elementIds, groupIds }]   // 按 layerOrder→seq 排序
  elementIds, groupIds,            // 当前合并表（所有 owner，有序）
  appliedOwnerIds, appliedElementIds, appliedGroupIds,  // 上次成功提交的
  counters, lastFlush
}
```

Host `snapshot()` 顶层新增 `registry`（上述对象），live 新增有序 `elementIds` 及 `buttonStateIds / toggleGroupIds / toggleGroupSummary / fgTextureIds / fgDirtyIds / elFboCacheIds / blurCacheKeys / useBlurCache`（全部为纯值/字符串数组），用于验收与 DEV 诊断。

---

## 5. Flush 机制与提交失败处理

1. `register/update/unregister` 只修改注册表内存状态并置 `dirty=true`，随后 `#scheduleFlush()`：若未排队则用 `queueMicrotask` 安排一次 flush（不占用 Renderer 的 rAF，不创建 Host 动画循环）。
2. **同 tick 合并**：同一同步 tick 内任意次 register/update/unregister 只对应一个微任务、一次 `flush()`、一次 `#commitRegistryPlan`、一次 `renderer.setElements()`（实测 5 个 owner 同 tick 注册、同 tick 两次 update 均只 +1 次调用）。
3. flush 构造完整有序表后计算 canonical 序列化签名（键排序的稳定序列化）：
   - 与上次成功提交的 `#appliedSignature` 相同 → 不发提交，`status='unchanged'`，`skippedUnchanged++`（实测同内容新对象 update 外部 `setElements` 增量 0；手动 `flushRegistry()` 空脏为 `noop`）。
   - 不同 → 生成 plan，调用 Host 私有 commit。
4. Host 提交前守卫：`disposed / failed / contextLost / !initialized / !renderer / gl.isContextLost()` 任一成立即拒绝（返回 `{ok:false, blocked:true, reason}`），**不调用 renderer 任何 API**；若通过 `gl.isContextLost()` 即时发现丢失，还会立即进入 `context-lost` 清理并通知 Stage（覆盖 `webglcontextlost` 事件异步派发前微任务先执行的竞态）。
5. **提交失败保留上一次有效状态**：
   - 校验/冲突错误：在 mutating 之前抛出，注册表旧 entry 与 Renderer 已提交表均不变（实测 update 冲突后外部 `setElements` 增量 0、live 元素与 owners 完全一致）。
   - `renderer.setElements` 抛错：Host 捕获后调用 `renderer.setElements(previousElements.slice())` 回滚到上一份成功提交的完整表（若回滚也失败则 `#fail('registry-rollback')` 进入安全回退），返回 `{ok:false,error}`；Registry 收到失败后恢复 `#appliedEntries` 克隆（旧 owner 元素/顺序/组归属全部回滚），`failedFlushes++/rollbacks++`，不半更新；后续正常 update 仍可再次成功提交（mock commit 失败/throw 两种场景均验证）。
   - blocked（Host 不可用）：不清空注册表期望状态（便于诊断），但**不更新** applied 快照，不调用 Renderer；`blockedFlushes++`，不会无限重试微任务。
6. 成功后 Registry 记录 applied 快照（elements 签名、scene 签名、elementIds、groupIds、entries 克隆）并清脏。

---

## 6. Renderer `setElements()` 整表替换副作用处理

| Renderer 内部状态 | `setElements(完整表)` 的行为（源码） | 注册表处理与验证 |
|---|---|---|
| `buttonConfigs` | 直接赋值为传入数组 | 每次传**所有 owner 合并排序后的新数组**（Host 保存一份副本用于回滚）；不把注册表内部数组暴露给 Renderer 后续改写 |
| `buttonStates` | 新 id 建默认状态；移除 id 删除；保留 id 保持同一状态对象 | 其他 owner 元素始终在合并表中 → 状态保留；实测合并替换后保留元素状态对象引用与自定义值（.42/.33）不变 |
| `fgTextures` | 被移除 id 的纹理 `gl.deleteTexture` 并删除；保留 id 不动 | 其他 owner 保留 → 纹理不删；更新 owner 只让被移除的本 owner id 清理 |
| `fgDirtyIds` | 新增/文本属性变化标脏；被移除 id 删除 | 保留 id 不误标脏（只按实际内容差异） |
| `elFboCache` | 被移除 id 调 `deleteElFboCacheEntry`；保留 id 的缓存保留并按签名差异 `markElementDirty` | 其他 owner 的 elFbo 保留；更新 owner 只影响自己变化 id |
| `toggleStates` | **不清理**（`setElements` 整表替换不触碰） | 由 Host 在提交后按 plan.removedGroupIds 调 `removeToggleGroup(groupId)`（本组补丁，见 §7）；仍保留的 owner 组不动 |
| `backdropBlurCache` | 不清理 | 由 Host 按 scene 层变化决定是否 `clearBackdropBlurCache()`（见 §8）；本组不按元素 id 清 |
| `requestRender()` | `setButtons` 末尾调用一次 | 注册表不额外调 `requestRender()`；无变化时跳过 setElements 也就不触发重绘；空闲 rAF 0（实测 900ms 增量 0） |

对照验证：直接对单组件数组调 `setElements([B])` 会移除 A 的 `buttonStates`/元素；注册表式合并表 `setElements([A2, B])` 保留 B 的状态对象与值，仅替换 A。这就是组件被禁止直接调用 `setElements()` 的原因。

---

## 7. D4 toggle group 生命周期与最小 vendor 补丁

### 7.1 源码结论

- `toggleStates` 为实例级 `Map<groupId, ToggleGroupState>`（`index.ts:98`）；全 vendor 无 delete/clear 单组 API；`setElements` 移除元素不清理 `toggleStates`；`ensureToggleState` 对已存在 group 不重置 `fraction/targetFraction`。常驻单例下 owner 注销会残留无法访问的状态（R-25）。
- 旧 P1-2 底栏当前仍用独立 Renderer（未迁移），不调用新接口。

### 7.2 最小 vendor API（已登记 `VENDOR.md` §3.3，diff：`vendor/VENDOR-PATCH-S1B.diff`）

| 项 | 内容 |
|---|---|
| 修改文件 | 仅 `src/liquid-glass/vendor/renderer/methods-toggle.ts`（+14 行，无其他 vendor 文件改动） |
| 接口 | `removeToggleGroup(groupId: string): boolean`（声明合并进 `LiquidGlassRenderer`，加入 `toggleMethods`，经既有 `Object.assign` 上原型） |
| 参数/返回 | 参数 `groupId`；返回 `true` = 该组存在并已删除，`false` = 不存在（幂等） |
| 清理 | 仅 `this.toggleStates.delete(groupId)`（该组完整 `ToggleGroupState` 随 Map 条目移除） |
| 不清理 | 不 `clear()` 整个 `toggleStates`；不动其他 group 的任何字段；不动 `buttonConfigs/buttonStates/fgTextures/fgDirtyIds/elFboCache/backdropBlurCache/FBO/program/buffer` 或任何 GL 资源；不 `requestRender()`；不修改动画参数；不取消/创建 rAF（若被删组是唯一动画源，下一 tick 动画循环按既有逻辑 `stillAnimating=false` 后自然停止并置 `animRafId=null`） |
| 首帧落位 | 删除后下次 `setTabSelected(groupId,index,count)` 走 `ensureToggleState` 首次创建：`fraction=targetFraction=index`，`targetFraction===tabIndex` 早退，不启动 0→index 动画 |
| 登记 | `vendor/VENDOR.md` §3 表格与 §3.3；独立 diff；未修改 Shader/动画/其他方法 |

### 7.3 Host/Registry 清理流程

- Registry 的 owner `groupIds` 由元素引用推导并校验跨 owner 唯一；flush 时 `removedGroupIds = appliedGroupIds - newGroupIds`（覆盖 `unregister` 与 `update` 删除组引用两种路径）。
- Host 在 `setElements(完整表)` 之后遍历 `plan.removedGroupIds` 调用 `renderer.removeToggleGroup(groupId)`；若方法缺失/异常计入 `registryGroupCleanupErrors`（不阻断其他步骤）。
- 实测真实 Renderer：`removeToggleGroup('tabbar')` 返回 true、仅删除 tabbar 组、另一组 `other` 字段逐项不变、元素/按钮状态/`useBlurCache` 不变；重复删除 false；删除后重新 `setTabSelected('tabbar', 2, 3)` → `fraction=2, target=2, animRafId=null`（首帧落位）；Host 集成中 unregister ownerA 仅移除 g1、g2 完全不变、`rendererCreated=1, rendererDisposed=0` 未重建。
- P1-2 TabBar 影响验证：旧底栏实现与独立 Renderer 未改；最终页面回归 `/home → /book → /mine → /home → /login → /home` Stage 仅 1 个 Renderer，底栏 glass 正常、fraction/target 同步正常、hideTab 卸载正常。

---

## 8. 缓存所有权边界（R-26 未解决）

- **注册表**：不 import renderer、不持有 renderer、代码中不存在 `clearBackdropBlurCache` 调用；仅在 flush plan 中记录 `sceneChanged = (当前 scene 层元素 canonical 签名 !== 上次成功提交的 scene 层签名)`，以及 `lastFlush` 的 `changedOwners/elementIds/removedGroupIds/sceneChanged`。
- **Host**：唯一调用 `renderer.clearBackdropBlurCache()` 的位置在 `#commitRegistryPlan` 中，且仅当 `plan.sceneChanged === true` 且提交成功时调用一次（`registrySceneChanges++/registryCacheInvalidations++`）；setElements 已负责 `requestRender()`，不重复请求重绘。
  - 实测：fixed 层注册（ownerA）→ Host `cacheInvalidations=0`（外部 clear 计数仅 init resize 的一次）；加入 scene 层 ownerB → `cacheInvalidations=1`；scene 层同 tick 两次更新 → 仅一次有效提交，`cacheInvalidations` +1；无变化 update → 0；fixed 层 unregister/update → 0。
- **未做/约束**：
  - 未修改 `renderer.useBlurCache`（始终保持默认 true；快照 `live.useBlurCache=true`），未全局关闭 blur cache；
  - 未实现按元素 id 清理 blur cache（vendor 无此 API，不捏造）；
  - 未修改 scroll 路径缓存判定；**R-26 多元素场景模糊缓存滚动误判未复现、未修复、未宣称解决**；S3 前仍必须按 `10` §8.5.3/8.5.4 完成最小复现与判据记录（硬门禁）；
  - 仅在 scene 层变化时由 Host 清一次缓存，属于 `10` §8.5.6 触发条件中的第一项；滚动/动画/指示器/多玻璃策略留待 S3 与 R-26 实测决定。

---

## 9. 验收结果（对应任务书第九节）

详细数值见 `migration-docs/qa/s1-b-tests.txt`。

| # | 验收项 | 结果与证据 |
|---|---|---|
| 1 | 单 owner 注册 | ownerA fixed/g1：微任务前 dirty/scheduled 且未提交；微任务后 applied，owners/seq/layer/元素/顺序正确，setElements 1 次 |
| 2 | 多 owner 注册 | B/C/D/E/T 同 tick 注册合并为 1 次 setElements；owners 与 elementIds 完整 |
| 3 | 同 layer 稳定排序 | fixed 层 A(seq1)→C(seq3)→T(seq6)（及重新注册 C seq7 排 T 后）；Scene B→page-glass E→fixed→overlay D |
| 4 | 跨 layer 排序 | 合并表 `['b:scene1','b:scene2','e:glass','a:knob','c:glass','t:knob','d:glass']`（scene 0 → page-glass 10 → fixed 20 → overlay 30） |
| 5 | owner 更新 | ownerC 更新为 c:glass2：位置不变、setElements +1、其他人元素/按钮状态保留 |
| 6 | owner 注销 | ownerC unregister 移除其元素；live 与 buttonStates 同步移除 |
| 7 | 重复注册 | ownerA 重复 register 抛 `GlassRegistryError`；原 owner 不变，不提交 |
| 8 | 重复注销 | 未知/已注销 owner unregister 返回 false；不置脏、不提交、无异常 |
| 9 | element id 冲突 | 跨 owner 冲突、同 owner 重复 id、update 冲突均抛错且原子保留旧表（外部 setElements 增量 0）；groupId 冲突/声明不匹配同样拒绝 |
| 10 | 同 tick 多次更新只触发一次有效 flush | 5 owner 同 tick 注册 +1 次 setElements；ownerB 同 tick 两次 update +1 次 setElements |
| 11 | 无变化不重复 setElements | 同内容深拷贝 update：外部 setElements 增量 0、lastFlush=unchanged、skippedUnchanged=1；手动 flush noop |
| 12 | 更新失败保留上一份有效元素表 | 校验冲突：旧表/owners 不变；mock commit 失败/throw：注册表 entries/applied 回滚到上一份有效表，Renderer 提交异常路径有 previousElements 回滚逻辑并经代码审查 |
| 13 | toggle group 按 owner 清理 | unregister ownerA → g1 删除、g2 保留；unregister ownerT → g2 删除；真实 Renderer `removeToggleGroup` 返回 true/false 幂等 |
| 14 | 清理一个 group 不影响其他 group | Host 集成 g2 状态逐字段不变；真实 Renderer 直接测试 other 组逐字段不变；元素/按钮状态/useBlurCache 不变 |
| 15 | Renderer 不重建 | 整套注册表生命周期 `rendererCreated=1, rendererDisposed=0`；Host dispose 后 disposed=1 |
| 16 | 资源创建与销毁计数平衡 | 隔离 Host 增量 texture 18/18、framebuffer 17/17、program 19/19、buffer 1/1；App 卸载后 texture 104/104、framebuffer 58/58、program 59/59、buffer 3/3；直接 Renderer 测试 36/36、34/34、38/38、2/2 |
| 17 | 空闲状态无额外 rAF | 隔离 Host 提交结束后 900ms rAF 增量 0、active 0、needsRedraw=false/rafId=null/animRafId=null |
| 18 | 初始化失败与 Context Lost 后不提交 | 失败 Host：lastFlush blocked(reason=failed)、setEl=0；Context Lost 后 update/register：blocked(reason=context-lost)、setEl 增量 0、applied 保持、renderer 已 dispose；同 tick 待提交遇到同步 loseContext：即时 gl.isContextLost() 检测进入 context-lost 并 blocked，setEl=0 |
| — | 构建 | `npm run build` 成功（135 modules；JS 472.82 kB / gzip 145.45 kB；CSS 30.11 kB / gzip 6.46 kB；仅既有 `"use client"` 警告） |
| — | 现有页面/P1-2 回归 | `/home /book /mine /login`、底栏 glass 与路由 fraction/target、hideTab 卸载均正常；Stage 初始化失败/Context Lost 时旧底栏仍正常并可路由；应用卸载资源全平衡 |

---

## 10. 与 10 号架构文档 / 05 风险清单的差异与修订

已分别追加修订说明（不删除历史结论），要点：

1. **S1-B 范围**：`10` §8.1/§15 中的注册表最小接口、批量合并、元素清理记录、D4 按组清理接口在本轮落地；滚动同步、setContentHeight、Scene、缓存协调完整策略、显式 reinit 仍未开始（S1-C/后续）。
2. **D4 接口命名确定**：采用“移除单组”`removeToggleGroup(groupId): boolean`（vendor 最小 patch），未同时添加 `resetToggleGroup`（本轮无调用方，遵守“不添加无实际用途接口”）；若 S3 首帧落位需要重置可再评审最小扩展。
3. **groupIds 校验**：`config.groupIds` 可选；若传入必须与元素引用推导集合精确相等（`10` §5.1 的过路字段收窄为可校验契约，避免声明与元素不一致导致漏清理）。
4. **缓存边界实现**：本轮 Host 仅在 scene 层元素变化时调用 `clearBackdropBlurCache()`；其他层与 R-26 场景滚动策略仍未实现/未验证；R-26 仍未解决，S3 硬门禁不变。
5. **调试探针**：`window.__glassStage.snapshot()` 自动包含 `registry` 与 live 状态摘要；仍为只读 DEV 探针，无业务调用接口；Vue provide/inject 句柄未在本轮加入（无业务 owner，待 S1-C/S3）。

---

## 11. 已知限制

- **Vue 组件接入层未接**：本轮无业务组件使用注册表（任务禁止创建业务玻璃元素/迁移 TabBar），Host 公开 `register/update/unregister` 作为统一接口；Vue `provide/inject` 只读句柄将在首个适配器（S1-C/S3）接入。
- **元素配置校验最小化**：只校验数组/对象/id 非空与唯一、groupId 引用结构与全局归属；不校验渲染参数完整性与类型（避免复制 Renderer 参数表）；非法渲染配置导致的渲染期异常不在本轮处理。
- **提交失败回滚粒度**：`setElements` 抛错时 Host 会重新提交上一次成功完整表；若该回滚本身也抛错则 Host 进入 `failed`（安全回退）。正常 vendor `setElements` 不会抛错，此路径为防御性逻辑；若 `removeToggleGroup` 或 `clearBackdropBlurCache` 在 setElements 之后抛错，回滚只覆盖元素表，不恢复已删除的 toggle 组/已清缓存（vendor 实现均为简单 Map/GL 操作，实测未触发）。
- **缓存策略仅边界**：仅 scene 层变化清全局 blur cache；R-26 多元素滚动误判未复现未修复，未调整 `useBlurCache`，S3 前必须复现验证。
- **toggle 首帧落位验证层级**：已在真实 Renderer 层验证 `removeToggleGroup` 后重新 `setTabSelected` 首帧 fraction=target=index、`animRafId=null`，并回归旧 P1-2 独立底栏；常驻单例下 TabBar 迁移后的整体首帧落位仍属 S3 迁移验收项。
- **Scope 限制**：Stage 仍隐藏、无 wallpaper/backgroundColor/elements 业务视觉；无滚动同步/setContentHeight；`removeToggleGroup` 后若被删组是唯一动画源，需等下一 rAF tick 自然停止（未同步 cancel rAF，避免误伤其他元素/组动画）。
- **平台**：仅 Chromium 桌面（ANGLE/NVIDIA）验证；真机/ iOS 未验证；Dev 探针与测试 spy 仅 DEV/测试页内存，不进入构建/仓库逻辑。

---

## 12. 尚未实现的 S1-C / S2 项目（明确未开始）

- 滚动同步（`setScrollY`、`setContentHeight`、scroll 坐标、passive+rAF 合并）；
- DPR/resize 策略调整（`matchMedia`、地址栏/键盘/visualViewport、Q4/Q6/Q7）；
- Scene 控制器 / 页面底色、hero、卡片、面板、TopBar/BookBar 表面迁移（S2）；F4-B 实施与残余视觉验证；
- 业务玻璃元素接入、`independentBackdrop:false` 切换、TabBar 迁移至 Stage / 删除旧底栏 Canvas / P1-2 首帧落位单例回归（S3）；
- R-26 复现与缓存策略实测、缓存协调器完整策略（S3 硬门禁）；
- Vue `provide/inject` 注册表句柄与组件适配器、指针/拖拽、显式 reinit/Context 恢复；
- 文字/图标 Canvas 化（S4）、P2 业务页面玻璃化；任何 Shader/Renderer 核心渲染修改。

**本轮到此停止，等待人工审查；不自动进入 S1-C 或 S2。**
