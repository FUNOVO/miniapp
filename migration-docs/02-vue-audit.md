# 02 · 现有 Vue 项目（miniapp）源码审计

> 项目根：`d:/TarimEDU/Developm/yuyue/server/miniapp`（下文路径省略该前缀）
> 仓库：<https://gitee.com/fun123123/miniapp>（分支 `master`）
> 规模：`src/` 下 32 个源文件，无 TypeScript、无测试、仅 2 个运行时依赖
> 本文所有结论均来自实读代码，标注为 `文件:行号`；无法确认处标注**待验证**。

---

## 0. 结论摘要

| 结论 | 依据 |
|---|---|
| 应用极简：`createApp(App).use(router).mount('#app')` 一行启动，无 Pinia/Vuex | `src/main.js:6` |
| 状态管理是**手写 `reactive` 单例**：`store`（预约域）+ `toastState` | `src/stores/booking.js:15`、`src/lib/toast.js:3` |
| 路由为 **hash 模式**，7 条路由，有异步守卫与 401 全局跳转 | `src/router/index.js:1,36,51-80,87-93` |
| **所有页面都在 window 上滚动**：没有任何 `overflow:auto` 的滚动容器、零 `scroll` 监听 | `src/styles/main.css:21-25`；grep `addEventListener('scroll')` / `scrollTop` / `IntersectionObserver` 均 0 命中 |
| 底部导航是 `position:fixed` + `backdrop-filter:blur(14px)` 的 3 个 `router-link`，**无滑块/指示器** | `src/components/TabBar.vue:14-43` |
| 全局 CSS 只有 13 个变量、无暗色模式、无间距/z-index token | `src/styles/main.css:1-15` |
| 安全区只处理 `bottom`（6 处），顶部/左右未处理 | `main.css:94,98,255,381`、`TabBar.vue:38`、`BookView.vue:705` |
| 现有"玻璃感"全靠 `backdrop-filter`（7 处）+ 半透明白 + 阴影，**没有真实折射** | `TabBar.vue:42` 等（见 §9） |
| 最适合第一批试验：`CheckInView` + `DetailView`（都 `hideTab`、结构静态、无列表） | `src/router/index.js:24,30` |
| **风险点**：`.app-shell` 有 `overflow-x:hidden`，若给祖先加 `transform/filter` 会让所有 `fixed` 元素错位 | `main.css:72-81` |

---

## 1. 应用初始化链路

```
index.html (15 行)
 └ <div id="app">
 └ <script type="module" src="/src/main.js">
      src/main.js
       ├ import router from './router'
       ├ import './styles/main.css'          ← 唯一全局样式
       ├ createApp(App).use(router).mount('#app')
            src/App.vue
             └ .app-shell
                ├ <router-view />
                ├ <TabBar v-if="!route.meta.hideTab" />
                └ <ToastHost />
```

| 环节 | 事实 | 位置 |
|---|---|---|
| 入口 HTML | `#app` + module script | `index.html:14-15` |
| 启动 | `createApp(App).use(router).mount('#app')` | `src/main.js:6` |
| 根组件脚本 | `useRoute()` 取 `route.meta.hideTab` 控制底栏 | `src/App.vue:1-8` |
| 根模板 | `.app-shell > router-view + TabBar + ToastHost` | `src/App.vue:10-14` |
| 布局外壳 | `max-width:460px; margin:0 auto; min-height:100dvh; overflow-x:hidden` + 外层阴影 | `main.css:72-81` |
| 全局状态 | `export const store = reactive({ user, reader, reservations, sites, areas, busyBySite, busyDate, loading, loaded, error, announcements })` | `stores/booking.js:15-32` |
| Toast 状态 | `export const toastState = reactive({message, visible})` + 模块级单 `timer` | `lib/toast.js:3-14` |
| 页面切换过渡 | **无**（`<router-view />` 外没有 `<Transition>`） | `App.vue:11` |

样式生效顺序（构建产物实测）：组件 scoped 样式在前、`main.css` 在后；但 scoped 选择器带属性选择器（specificity 更高），因此 `DetailView:182`、`LoginView:245` 的 `padding-bottom` 能覆盖 `.page` 的 88px。

---

## 2. 路由结构

`src/router/index.js`

| 项 | 事实 | 行号 |
|---|---|---|
| 模式 | `createWebHashHistory()`（静态托管免 rewrite，README 有说明） | `:1,36` |
| `scrollBehavior` | `() => ({ top: 0 })` 每次跳转强制回顶，**不保存滚动位置** | `:38` |
| 路由表 | `/login`(hideTab)、`/`(home)、`/book`、`/mine`、`/checkin`(hideTab)、`/reservation/:id`(hideTab)、`*`→`/` | `:10-33` |
| 守卫 | 异步 `beforeEach`：扫码参数转发 → `await ensureSessionRestored()` → 未登录拦截 → `NEED_LOGIN` 白名单 | `:51-80` |
| 需登录 | `const NEED_LOGIN = ['mine','detail','checkin']` | `:42` |
| 标题 | `afterEach` 写 `document.title` | `:82-84` |
| 401 处理 | `window` 监听自定义事件 `reader-expired` → `router.replace('/login')` | `:87-93` |

扫码兜底：hash 路由读不到 `?seat=` 时从 `location.search` 取并 `replaceState` 清参（`router/index.js:44-64`，`BookView.vue:44-57` 再清一次）。

---

## 3. 底部导航栏 `TabBar.vue`（现状基线）

### 3.1 脚本（`TabBar.vue:1-12`）

```js
const tabs = [
  { name: 'home', to: '/',     label: '首页', icon: 'home' },
  { name: 'book', to: '/book', label: '选座', icon: 'seat' },
  { name: 'mine', to: '/mine', label: '我的', icon: 'user' },
]
```

### 3.2 模板（`TabBar.vue:14-27`）

```html
<nav class="tabbar">
  <router-link v-for="tab in tabs" :key="tab.name" :to="tab.to"
               class="tab" :class="{ active: route.name === tab.name }">
    <AppIcon :name="tab.icon" :size="22" />
    <span>{{ tab.label }}</span>
  </router-link>
</nav>
```

- 结构：`nav > a > (svg + span)`，**没有指示器/滑块 DOM**
- 选中判定：`route.name === tab.name`
- 图标：内联 SVG 字典 `ICONS` + `v-html`（`AppIcon.vue:9-30,47`），无图标字体/外部资源
- 点击：纯 `router-link` 声明式跳转，无 JS 处理

### 3.3 样式（`TabBar.vue:29-63`）

```css
.tabbar {
  position: fixed; bottom: 0; left: 50%; z-index: 100;
  display: flex; width: 100%; max-width: 460px;
  padding: 6px 10px calc(6px + env(safe-area-inset-bottom));
  background: rgba(255,255,255,.95);
  border-top: 1px solid var(--line);
  transform: translateX(-50%);
  backdrop-filter: blur(14px);
  -webkit-backdrop-filter: blur(14px);
}
.tab { flex:1; display:flex; flex-direction:column; align-items:center; gap:2px;
       padding:7px 0 5px; font-size:11px; color:var(--muted); border-radius:12px;
       transition: color .16s ease; }
.tab.active { font-weight:600; color:var(--primary); }
```

关键事实：
- **未声明 `height`**，由 padding 6+6 + 内容推算约 **64px**；旁证：`BookView` 的吸底条刻意让位 **66px**（`BookView.vue:705`），README 也写 66px
- 与 `.app-shell` 的 460px 居中靠"数值同步"，不是父子约束
- 安全区只有 `bottom`，无左右
- 选中态只有颜色 + 字重，**无位移、无缩放、无滑块**

---

## 4. 页面布局骨架与吸底组件

全项目**没有定高滚动容器**：`html, body, #app { min-height:100% }`（`main.css:21-25`），因此所有页面在 document 上滚动，`TopBar` 的 `sticky` 相对视口生效。

| 页面 | 根节点 | 骨架 | 滚动 | 固定/吸底 | 滚动监听 |
|---|---|---|---|---|---|
| `HomeView` | `.page.home`（`HomeView.vue:100`） | NoticeBar → `.hero`（渐变，`border-radius:0 0 30px 30px`，`:229-238`）→ `.home-body`（quick-stats / next-card / area-list / notice） | window | 无自身固定条；靠 `.page` 的 88px 让位（`main.css:93-95`） | 无 |
| `BookView` | `.page.book`（`:303`） | sticky TopBar → NoticeBar → `.book-body`（4 个 `.panel`）→ `.book-bar`(fixed) → BottomSheet | window；仅 `.date-strip` 横向滚动（`:501-511`） | **`.book-bar` fixed，`bottom: calc(66px + env(...))`，`z-index:90`**（`:703-718`） | 无 |
| `DetailView` | `.page.detail`（`:78`） | TopBar(back) → `.ticket`（渐变券面，`:195-197`）→ `.info` → `.actions` → `.rules` → ConfirmDialog | window | 无（`hideTab`） | 无 |
| `CheckInView` | `.page.checkin`（`:56`） | TopBar(back) → 单张 `.result` 卡（三态） | window（几乎不滚） | 无 | 无 |
| `MineView` | `.page.mine`（`:204`） | TopBar → `.mine-body`（user-card / stats / seg / res-list / menu）→ 2×BottomSheet + 1×ConfirmDialog | window | 无 | 无 |
| `LoginView` | `.page.login`（`:138`） | `.login` 纵向 flex，`min-height:100vh`，`margin-top:auto` 压底 | **不滚**（`LoginView.vue:244`） | 无 | 无 |

无上拉加载、无下拉刷新、无虚拟列表、无滚动位置记忆；数据刷新靠 `watch`（`BookView.vue:83`、`HomeView.vue:82-87`）与生命周期。

---

## 5. 弹窗机制

| 组件 | 挂载方式 | 遮罩 | 动画 | 行号 |
|---|---|---|---|---|
| `BottomSheet` | `<Teleport to="body">` + `<Transition name="sheet">` + `v-if` | `.sheet-mask`：`fixed; inset:0; z-index:150; display:flex; align-items:flex-end` + `rgba(12,24,20,.45)` + `blur(2px)`；`@click.self` | 遮罩 fade .2s；面板 `translateY(100%)→0`，.3s `cubic-bezier(.32,.72,.24,1)` | `BottomSheet.vue:17-33`；`main.css:237-246,291-309` |
| `ConfirmDialog` | `<Teleport to="body">` + `<Transition name="dialog">` + `v-if` | `.dialog-mask`：`fixed; inset:0; z-index:160; display:grid; place-items:center` + 同款遮罩 | fade .2s；面板 `scale(.94)→1`，.22s | `ConfirmDialog.vue:23-43`；`main.css:312-331,358-376` |
| HomeView 公告 | **不 Teleport、不 Transition**，页面内 `v-if` | `.notice-mask`：`fixed; inset:0; z-index:60` + `rgba(12,28,24,.45)` + `blur(2px)` | 无 | `HomeView.vue:208-224`；样式 `:554-564` |
| `ToastHost` | `App.vue` 常驻 | 无遮罩，胶囊 | fade + `translate(-50%,8px)` | `App.vue:13`；`ToastHost.vue:5-11`；`main.css:379-406` |

**z-index 契约（做 WebGL 覆盖层必须遵守）**

```
TopBar 20 < Home 公告遮罩 60 < BookBar 90 < TabBar 100 < sheet-mask 150 < dialog-mask 160 < toast 200
```
依据：`TopBar.vue:38`、`HomeView.vue:557`、`BookView.vue:707`、`TabBar.vue:34`、`main.css:240,315,383`。

> 代码事实：公告遮罩 60 **低于** TabBar 100，弹窗打开时底栏浮在遮罩之上。
> 滚动穿透：三个弹层只做 `fixed` 遮罩，**没有** `body{overflow:hidden}`、没有 `preventDefault`、没有 `overscroll-behavior`；`BottomSheet` 自身 `max-height:88dvh; overflow-y:auto`（`main.css:251-252`）。边界行为**待验证**。

---

## 6. 全局 CSS 与移动端适配

### 6.1 CSS 变量（全部 13 个，`main.css:1-15`）

`--bg #f4f6f3`、`--surface #fff`、`--ink #16211d`、`--ink-2 #3d4a44`、`--muted #7a877f`、`--line #e4e9e3`、`--primary #0f766e`、`--primary-dark #0b5e57`、`--primary-soft #e7f3f0`、`--accent #e2a33c`、`--danger #c0443c`、`--shadow 0 10px 30px rgba(20,42,35,.07)`、`--radius 16px`

**缺失**：间距、安全区、z-index、字号/行高、玻璃/模糊 token。`border-radius:12px` 等字面量散落在 `BookView.vue:524,576,618`、`MineView.vue:448,456`、`main.css:113,219`。

### 6.2 暗色模式

**不支持**（全库无 `prefers-color-scheme`）。

### 6.3 安全区（全部 6 处，都是 bottom）

| 选择器 | 用法 | 位置 |
|---|---|---|
| `.page` | `padding-bottom: calc(88px + env(safe-area-inset-bottom))` | `main.css:94` |
| `.page.book` | `calc(166px + env(...))` | `main.css:98` |
| `.sheet` | `calc(18px + env(...))` | `main.css:255` |
| `.toast-host` | `bottom: calc(100px + env(...))` | `main.css:381` |
| `.tabbar` | `padding: 6px 10px calc(6px + env(...))` | `TabBar.vue:38` |
| `.book-bar` | `bottom: calc(66px + env(...))` | `BookView.vue:705` |

顶部/左右安全区**未处理**（`TopBar` 无 `padding-top: env(safe-area-inset-top)`，`TopBar.vue:35-47`）。

### 6.4 单位与媒体查询

- 唯一响应式断点 `@media (max-width:520px)`，只做"去外壳阴影 + body 换底色"（`main.css:83-91`）
- 动效降级 `@media (prefers-reduced-motion: reduce)`（`NoticeBar.vue:77-81`）
- **纯 px + dvh/vh**，零 `rem`、零 `vw` 字号
- `100vh` 仅 1 处残留：`.login`（`LoginView.vue:244`），与全局 `100dvh`（`main.css:76`）不一致，iOS 地址栏下会溢出

### 6.5 viewport 与触摸行为

| 项 | 事实 | 位置 |
|---|---|---|
| viewport | `width=device-width, initial-scale=1, maximum-scale=1, viewport-fit=cover` | `index.html:5-8` |
| theme-color | `#0f766e` | `index.html:9` |
| `touch-action` | **未使用** | — |
| `overscroll-behavior` | **未使用** | — |
| `-webkit-overflow-scrolling` | **未使用** | — |
| 点击高亮 | 全局 `-webkit-tap-highlight-color: transparent` | `main.css:37` |
| 横向滚动条隐藏 | `.date-strip` 用 `scrollbar-width:none` + `::-webkit-scrollbar` | `BookView.vue:505-511` |

---

## 7. API 与数据流

### 7.1 `src/lib/api.js`

| 项 | 事实 | 行号 |
|---|---|---|
| baseURL | `BASE = (import.meta.env.VITE_API_BASE \|\| '').replace(/\/+$/,'')`，空则同源 | `:21` |
| 令牌 | `localStorage` + 内存兜底（`memoryToken/memoryUser`） | `:11-19,23-62` |
| 统一请求 | `request(path,{method,body,query,silentAuth})`：序列化 query（跳过空值）、有 body 才设 JSON 头、带 `X-Reader-Token` | `:79-137` |
| Cookie | **`credentials:'omit'`**（避免带同源 vms 管理员 Cookie） | `:102-105` |
| 错误 | 网络失败 → `ApiError('连不上服务器…',0)`；`!response.ok \|\| data.ok===false` 判失败；消息取 `data.err` | `:108-134` |
| 401 | 若本地令牌已被换新则忽略迟到 401；否则清 token、`onExpired()`、抛错 | `:124-133` |
| 业务方法 | 14 个，全部 `/api/reader/*` | `:140-159` |

### 7.2 `src/stores/booking.js`

- 过期回调：`setExpiredHandler(() => { clearSession(); dispatchEvent('reader-expired') })`（`:225-230`），由 `router/index.js:88-92` 接住
- `areas` 由后端 `sites` 经 `buildArea` 派生，`id` 直接用场所名（`:89-127`）
- 加载器：`loadMeta`(233)、`loadAnnouncements`(245)、`loadMine`(256)、`loadSeats`(283)、`loadAllSeats`(304)
- 写操作：`createReservation` 本地**乐观写入** `busyBySite`（`:404-411`）；`cancelReservation` 先 `dropBusySegment` 再回拉（`:419-437`）
- `loading/loaded` 基本未用于 UI（无骨架屏组件）

---

## 8. 构建与依赖

| 项 | 事实 | 位置 |
|---|---|---|
| 依赖 | 仅 `vue ^3.5.13`、`vue-router ^4.5.0` | `package.json:12-15` |
| devDeps | `vite ^7.1.0`、`@vitejs/plugin-vue ^6.0.0` | `:16-19` |
| base | `base:'./'`（可部署在子目录） | `vite.config.js:8` |
| define | `__BUILD_TIME__`（登录页展示，`LoginView.vue:27,236`） | `vite.config.js:10-13` |
| dev server | `127.0.0.1:5173`，`open:false` | `vite.config.js:14-17` |
| proxy | `/api → process.env.VITE_API_TARGET`（默认 `http://127.0.0.1:9000`） | `vite.config.js:5,18-20` |
| TypeScript | **无**（无 tsconfig、无 `.ts`、无 `lang="ts"`） | — |
| 测试 | **无**（无 test script / vitest / playwright） | `package.json:7-11` |
| 产物 | `dist/`（`.gitignore` 已忽略） | `.gitignore:2` |

> 静态推断（未运行验证）：`vite.config.js:5` 用 `process.env.VITE_API_TARGET`，而 Vite 不会把 `.env` 注入 `process.env`（需 `loadEnv`），因此 `.env` 里的该项可能不生效，只有 shell export 有效。**待验证 R-12**。
>
> 好消息：Vite 原生支持 `.ts`（esbuild 转译，不做类型检查），因此**可以直接 import 上游 `.ts` 文件而不引入 tsconfig**——这对移植方案很关键（见 `03-migration-plan.md` §2）。

---

## 9. 现有"类玻璃"视觉层盘点

### 9.1 真正用了 `backdrop-filter: blur()` 的 7 处

| 选择器 | 值 | 位置 | `-webkit-` 前缀 |
|---|---|---|---|
| `.tabbar` | `rgba(255,255,255,.95)` + `blur(14px)` | `TabBar.vue:39-43` | 有 |
| `.topbar` | `rgba(244,246,243,.9)` + `blur(12px)` | `TopBar.vue:44-47` | 有 |
| `.book-bar` | `rgba(255,255,255,.96)` + `blur(12px)` | `BookView.vue:714-717` | **无** |
| `.toast-host` | `rgba(20,32,28,.92)` + `blur(6px)` | `main.css:389-392` | **无** |
| `.sheet-mask` | `rgba(12,24,20,.45)` + `blur(2px)` | `main.css:244-245` | **无** |
| `.dialog-mask` | `rgba(12,24,20,.45)` + `blur(2px)` | `main.css:319-320` | **无** |
| `.notice-mask` | `rgba(12,28,24,.45)` + `blur(2px)` | `HomeView.vue:562-563` | **无** |

### 9.2 伪玻璃（半透明 + 阴影）

阴影 token `--shadow`（`main.css:13`）；`.card`（`main.css:171-175`）；`.btn-primary`（`:128`）、`.btn-danger-solid`（`:160`）、`.hero-cta`（`HomeView.vue:335`）、`.date-chip.active`（`BookView.vue:547`）、`.seat.selected`（`SeatMap.vue:125`）；半透明白装饰 `.brand`（`HomeView.vue:266`）、`.open-pill`（`:278`）、`.hero-ghost`（`:341`）、`.ticket-state`（`DetailView.vue:229`）。

### 9.3 纯不透明（玻璃化必须改造）

`.sheet #fff`（`main.css:253`）、`.dialog #fff`（`:328`）、`.panel var(--surface)`（`BookView.vue:475`）、`.user-card`（`MineView.vue:374`）、`.result`（`CheckInView.vue:63` 区块）。

### 9.4 渐变（可作为 WebGL 折射的"真实背景"来源）

hero `radial+linear`（`HomeView.vue:234-236`）、ticket（`DetailView.vue:195-197`）、avatar（`MineView.vue:390`）。

---

## 10. 页面复杂度评估与首批试验对象

评分维度：静态标签数、`v-for`/`v-if` 数、运行时 DOM 放大倍数、滚动/弹窗/底栏/固定条。

| 页面 | 标签 | v-for | v-if | DOM 复杂度 | 滚动 | 弹窗 | 底栏 | 固定条 | 综合 |
|---|---|---|---|---|---|---|---|---|---|
| `CheckInView` | 25 | 0 | 1 | 1（单卡，`:56-104`） | 几乎无 | 无 | 无 | 无 | **6** |
| `LoginView` | 36 | 0 | 5 | 2 | 无 | 无 | 无 | 无 | 8 |
| `DetailView` | 47 | 0 | 3 | 2 | 短 | ConfirmDialog（`:159-166`） | 无 | 无 | 9 |
| `HomeView` | 72 | 3 | 5 | 3 | 长 | 内联公告（`:208-224`） | **有** | 无 | 14 |
| `MineView` | 70 | 2 | 6 | 4 | 有 | 3 个（`:314-365`） | **有** | 无 | 17 |
| `BookView` | 76 | 3 | 2 | **5**（座位网格 `SeatMap.vue:29-31,64-68`，798 行） | 最长 | BottomSheet（`:417-463`） | **有** | **`.book-bar`** | **21** |

### 推荐第一批：`CheckInView` + `DetailView`

1. **无底部固定层冲突**：两页都 `hideTab`（`router/index.js:24,30`）；Detail 的弹窗已 `Teleport` 到 body 且 z-index 160
2. **内容静态**：CheckIn 单卡、Detail 4 个静态区块，无列表/网格 → 不需要处理"canvas 尺寸随列表变化"
3. **覆盖两类背景**：CheckIn 是白卡浮在纯色 `--bg`；Detail 是白卡浮在渐变券面 → 一次实验即可对比纯色/渐变下的折射观感
4. **有现成基线可量化**：`blur(2px)`（dialog/mask）、`blur(6px)`（toast）

### 第二批（收益最大）：`HomeView`
渐变 hero + `.quick-stats` 卡（负 margin 叠在 hero 上，`HomeView.vue:345-350`）是最出彩的位置；但需先解决 TabBar `blur(14px)` 叠加、公告遮罩 z-index 60 低于 TabBar 100 的层级倒置、NoticeBar 26s 无限动画（`NoticeBar.vue:57-75`）是否要触发重绘。

### 暂缓：`BookView` / `MineView`
798 行 + 座位网格 + 3 层固定元素 + 166px 安全区叠加（`main.css:97-99`）；胶水层太多，容易把"玻璃不好看"和"层级算错"混为一谈。

---

## 11. 做 WebGL 覆盖层前必须知道的三个代码事实

1. **`.app-shell` 有 `overflow-x:hidden`**（`main.css:78`）。若给 `.app-shell` 或其祖先加 `transform / filter / will-change / backdrop-filter`，`TabBar(100)`、`.book-bar(90)`、三个 `fixed` 遮罩会从"视口定位"变成"相对该祖先定位"，整套 fixed 体系错位。WebGL canvas 若挂在 body 下，必须**自行复制** `left:50% + translateX(-50%) + max-width:460px` 的居中规则（与 `TabBar.vue:31-41`、`BookView.vue:704-716` 一致）。
2. **所有页面在 window 上滚动**，没有可复用的 scroll 监听（全库 0 处）。玻璃层要跟随滚动重采样，必须新增监听或改为 renderer 自管滚动。
3. **z-index 是散落魔法数字**（20/60/90/100/150/160/200），没有 token。WebGL 层必须选明确档位，否则与 `ToastHost(200)`、`dialog-mask(160)` 打架。

---

## 12. 待验证

| 编号 | 事项 |
|---|---|
| V-08 | `BottomSheet` 内部滚到边界后是否穿透滚动 body（未实测） |
| V-09 | 真机 iOS Safari 下 `dvh` 与 `backdrop-filter` 的实际表现 |
| V-10 | `process.env.VITE_API_TARGET` 是否真的能从 `.env` 生效（仅静态推断） |
| V-11 | `SeatMap.vue` 座位网格的行列上限（决定 canvas 尺寸上限） |
| V-12 | `dist/` 产物是否为当前源码构建（存在但已 gitignore） |
