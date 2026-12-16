# S3 · 底部 TabBar 迁入全局 Glass Stage

2026-12-16，基线 e851dd0。本文与同编号 Sunset Ivory 文档并存。

## 绘制和坐标

P1 的 GlassTabBarCanvas 通过 Teleport 挂载独立画布，旧 Host 创建 Renderer 并上传渐变壁纸。
S3 删除该组件和底栏纹理、Context、独立销毁逻辑。renderer-host.js 仅由 P0 GlassLabCanvas 使用。
生产路由共用 App 的 GlassStage、Host、Registry 和一条 Scene FBO 合成链。Renderer 内仍有 A/B、模糊及 tabsBackdrop 等内部缓冲。

TabBar.vue 保留三个 router-link、图标、文字、点击和选中色。use-glass-tabbar.js 通过 Service 将
tabbar-container 和 tabbar-indicator 两个 glass-shape 作为 global:tabbar 一次注册到 fixed 层。
二者 scroll:false、independentBackdrop:false。胶囊读取 Sunset Ivory、Hero 和页面玻璃合成的场景，
指示器使用同 Renderer 的容器后快照。DOM 文字不会参与折射。

左右 36px、容器高 64px 半径 32px、内边距 4px、指示器高 56px 半径 28px。
横坐标以首个链接和 Stage 左边界之差确定，纵坐标按链接中心减 Stage 顶边定位，
不叠加 scrollY，不手乘 DPR。安全区在链接下方，ResizeObserver、窗口和 visualViewport 事件触发重测。
旧画布额外的 16px 顶部预留和渐变遮罩随独立画布移除。Stage 仍 z1、pointer-events:none，
.page z2 在玻璃启用时按导航顶边裁掉与底栏重叠的 DOM，滚动只更新裁切边界，nav 保持 z100。
原来底部的白色壁纸带变为暖白 Scene。透明画布上的指示器暗色与阴影使用独立 Alpha 混合，
以免淡化选中底色。补丁见 VENDOR-PATCH-S3.diff。

## 同步、缓存和回退

App 等待路由名称有效后才挂载底栏，避免异步守卫期间先选首页。
Registry 合并提交后、首个绘制 rAF 前检查 appliedOwnerIds，再由 Service.selectTab → Host.selectTab 调用
上游 setTabSelected('tabbar', index, 3)。home/book/mine 对应 0/1/2。
首次 ensureToggleState 直接使用目的索引。后续复用同组 fraction、press、scale 及速度积分，重复索引跳过。
保留上游点击时重置拖动 tracker 的行为。没有附加动画循环。
底栏存在时按带模糊的玻璃数量分配冷帧 miss 预算，当前最多三块，避免首页卡片耗尽唯一名额。
无底栏恢复 1，useBlurCache 保持开启。

hideTab 或组件卸载注销整个 owner，Host 通过 removedGroupIds 定向 removeToggleGroup。
初始化失败直接保留 DOM。注册、提交或动画失败时撤销本组并回退，停止本次挂载的同步。
Context Lost 时 Host 在释放 Renderer 前单独清掉底栏状态。现有其他 owner 失败态残留问题仍在。
不改变业务 API、路由结构、Hero、卡片或 S4。

## 验收

[QA 与实测数据](qa/s3-tabbar-global-stage-tests.txt) 包含资源、路由、异常和像素对照。
Home、Book、Mine 实测均为一套 WebGL 实例，五轮切换后静置无持续 rAF。
[迁移前](qa/s3-before.png) · [首页](qa/s3-home.png) · [选座](qa/s3-book.png) · [我的](qa/s3-mine.png) · [安全区](qa/s3-safe.png)
构建通过。测试使用模拟身份和接口错误态，仍需真机与真实业务数据验证裁切、性能和峰值显存。
