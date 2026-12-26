# 网站用户的鹰角绑定与签到

已登录用户可通过短信绑定鹰角账号、用密码刷新授权，查看明日方舟和终末地角色，选择部分或全部角色手动签到，最后解除绑定。

## Sub-features

- `register` 取得本次网站用户会话。
- `link` 发送短信、绑定账号并刷新授权。
- `roles` 查看两款游戏的角色列表。
- `overview` 查询两个角色的概览并拒绝未绑定的角色。
- `selection` 验证指定角色、去重和无效选择。
- `all-roles` 通过三种空输入为全部角色签到。
- `partial` 显示部分失败和可重试状态。
- `unlink` 解除绑定并确认列表不可用。

## How to get to it (user POV)

- 先按[普通账号的注册入口](./account.md)获得网站会话。
- `POST /game/hypergryph/account/sms` 请求短信，`POST /game/hypergryph/account` 以 `method=sms` 绑定或以 `method=password` 刷新。
- `GET /game/hypergryph/account/games` 选择角色，`GET /game/hypergryph/account/overview` 使用该角色的 `appCode`、`uid`、`gameId` 三项查询参数。
- `POST /game/hypergryph/account/check-in` 提交 `roles` 数组或使用全部角色入口。
- `DELETE /game/hypergryph/account` 解绑，`GET /user/current` 确认关联状态。

## Driving it with verify.cjs

Preconditions:

- [基线检查](./README.md)通过。需要模拟短信、同一鹰角身份的两种登录方法、明日方舟和终末地各一个角色。当前用户初始未绑定。

- **执行**　在交互会话输入 `run linked`，或在根目录执行 `node .agents/skills/verify-common-server-api/verify.cjs run linked`。
- **取得身份并绑定**　`register` 取得网站会话。`link` 未绑定时角色列表为 409，匿名短信请求为 401，不触发出站调用。登录后获取短信、用短信绑定和用密码刷新均为 200。资料可见关联，绑定记录为 1。
- **查看角色**　`roles` 返回两个角色，标识均为字符串。`overview` 非本人角色为 403 且未请求其档案。明日方舟等级为 17，主线进度保留空字符串。终末地等级为 23，三档勋章数均为 0，含两类额外详情请求。
- **指定角色**　`selection` 将 `roles` 拼成 `role` 或传空数组时均为 400。混入未绑定角色时为 403。三次都应有 `attendanceRequests=0`。重复选择同一明日方舟角色只产生一次签到，结果成功并含数量为 1 的奖励。
- **全部签到**　`all-roles` 分别不传请求体、传零字节 JSON 和传 `{}`，每次为 200，各产生两次签到，两个角色均成功。
- **部分失败**　`partial` 让终末地上游返回 429。应收到 207，结果总数 2，成功 1、失败 1，终末地的 `errorCode` 为 `rate_limited`，`retryable=true`。
- **解绑和取证**　`unlink` 为 200，账号资料中的绑定为空，绑定记录为 0，再查角色为 409。检查 `PASS linked`、各批次计数、概览和签到响应的 `privateCache=true`。

## Gotchas

- 本组必须使用网站 Cookie。角色列表缺一项、短信未捕获或某个详情请求缺失时，保留失败证据。不能用旧版密码签到抵扣。
- 空数组表示无效选择。无请求体、零字节 JSON 和 `{}` 都会请求全量签到，只可对隔离的模拟服务执行。
- 概览和手动签到在成功和失败时都应返回 `Cache-Control: private, no-store`。207 的业务结果在 `data` 中，须展开逐角色结果。
