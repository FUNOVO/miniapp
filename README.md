# 图书馆座位预约（Vue 3 移动端）

小程序风格的图书馆预约前端：选日期 → 选区域 → 选时段（支持连选）→ 选座位 → 填信息提交，
之后可在「我的」里查看预约、签到或取消。

**数据全部走后端**（`../vms`，也就是调度台那套服务）。学生提交的预约会出现在调度台的
「今日预约」里，被推上对应座位旁的墨水屏。

## 运行

```bash
cd miniapp
npm install
npm run dev        # http://127.0.0.1:5173
```

开发时 `/api` 由 vite 代理到 `VITE_API_TARGET`（默认 `http://127.0.0.1:9000`）。
要连别的后端：

```bash
VITE_API_TARGET=http://192.168.182.128:9000 npm run dev
```

生产构建：

```bash
npm run build      # 产物在 dist/
npm run preview
```

前后端不同域时，构建前设置 `VITE_API_BASE`：

```bash
VITE_API_BASE=http://192.168.182.128:9000 npm run build
```

`dist/` 是纯静态文件，可以直接丢给 Nginx / 宝塔站点。

## 页面

| 路由 | 页面 | 说明 |
|---|---|---|
| `/` | 首页 | 开馆状态、今日空闲座位（实时查后端）、区域入口、公告、下一场预约 |
| `/book` | 选座 | 7 天日期、3 个区域、连续时段、座位图、确认弹层 |
| `/mine` | 我的 | 个人信息、预约统计、待使用 / 已完成 / 已取消 |
| `/reservation/:id` | 详情 | 预约凭证、签到 / 取消、入馆须知 |
| `/checkin` | 扫码签到 | 桌位二维码 `#/checkin?seat=A01`，登录后自动签到并显示结果 |

桌位上的二维码可以带座位号：`/miniapp/#/book?seat=A01`，打开后自动选中该桌位；
参数放在 `#` 前面（`/miniapp/?seat=A01`）也支持，会自动转到选座页。

## 底部导航：固定通栏

`components/TabBar.vue` 是最初的固定通栏底栏：整宽、白底、顶部一条细线，
三个标签「首页 / 选座 / 我的」，图标在上文字在下，选中项染主色。

- 加标签或改文案：改 `TabBar.vue` 顶部的 `tabs` 数组（`to` 路由、`label` 文字、`icon` 图标名）；
- 选座页的「下一步」吸底条贴在通栏上方（`BookView.vue` 里 `.book-bar` 的
  `bottom: calc(66px + env(safe-area-inset-bottom))`），调整通栏高度时记得同步改这个值。

改完跑 `npm run build`，把 `dist/index.html` 与 `dist/assets/` 拷进 `../vms/web/miniapp/`。

## 身份与接口

读者用「学号 + 密码」登录：新读者在「注册」里填学号、姓名、密码（至少 6 位）；
老账号（只有学号姓名、没设过密码）首次登录会提示「首次设置密码」。
成功后服务端发令牌（`X-Reader-Token`），存在 localStorage，之后自动带上。

| 接口 | 说明 |
|---|---|
| `POST /api/reader/register` | 注册（学号 + 姓名 + 密码），直接登录 |
| `POST /api/reader/login` | 登录（学号 + 密码） |
| `POST /api/reader/claim` | 老账号首次设置密码 |
| `POST /api/reader/logout` | 退出 |
| `GET /api/reader/me` | 当前读者 |
| `GET /api/reader/meta` | 区域与座位清单 |
| `GET /api/reader/seats?site=&date=` | 某天某区域的占用情况 |
| `GET /api/reader/reservations` | 我的预约 |
| `POST /api/reader/reservations` | 提交预约 |
| `POST /api/reader/reservations/{id}/cancel` | 取消 |
| `POST /api/reader/checkin` | 扫码签到 |
| `GET /api/reader/announcements` | 公告（公开） |

读者令牌只能读写自己的预约，访问调度台接口会返回 403。

## 目录

```
miniapp/
├── index.html
├── vite.config.js          /api 代理
├── .env.example
└── src/
    ├── main.js / App.vue
    ├── router/index.js      hash 路由（静态托管无需服务端 rewrite）
    ├── data/library.js      区域、座位、时段、公告（静态展示数据）
    ├── lib/api.js           后端请求封装 + 令牌存储
    ├── lib/                  时间工具、轻提示
    ├── stores/booking.js    预约状态：区域座位从后端构建、调接口、派生状态
    ├── components/          AppIcon、TopBar、TabBar、SeatMap、BottomSheet 等
    ├── views/               首页 / 选座 / 我的 / 详情
    └── styles/main.css      设计变量与通用样式
```

## 区域和座位不在前端维护

`src/data/library.js` 只剩**时段和公告**（这两样与座位无关）。

区域与座位全部来自调度台：

- 区域 = 调度台的「场所」，名字、楼层、说明都在调度台「设置 → 场所」里编辑
- 座位 = 调度台的「桌位」，用「批量新增」生成（如前缀 A、编号 1–30）
- 停用某个场所，读者端就看不到这个区域

所以**不需要改代码**，在调度台加完刷新页面即可。座位图每行 6 列、中间留一条过道，
座位数不是 6 的倍数时最后一行自动留空。

> 老版本内置的 A/B/C 三个区域已经移除；`hash(区域|座位|日期|时段)` 那套假占用也删了，
> 座位占用现在查的是真实预约（`GET /api/reader/seats`）。
