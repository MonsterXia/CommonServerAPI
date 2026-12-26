# 旧版鹰角与森空岛协议

旧客户端可以直接交换上游凭证、验证身份并读取游戏角色，也可以通过一次密码请求完成手动签到。这些兼容入口不使用网站登录会话。

## Sub-features

- `provider-login` 发送短信，分别使用短信和密码登录并校验鹰角身份。
- `exchange` 取得授权码、交换森空岛凭证并校验身份。
- `accounts` 使用上游凭证读取两个游戏角色。
- `password-check-in` 走密码签到流程，验证登录失败时停止后续调用。

## How to get to it (user POV)

- `POST /game/hypergryph/sms` 请求短信，`POST /game/hypergryph/token/sms` 用短信换取令牌，或 `POST /game/hypergryph/token/password` 使用密码登录。
- `GET /game/hypergryph/token/validate` 使用 `token` 查询参数，`POST /game/hypergryph/token/oauth` 使用请求体中的 `token` 申请授权码。
- `POST /game/hypergryph/skLand/cred` 提交 `code`，`GET /game/hypergryph/skLand/cred/validate` 使用 `cred` 查询参数。
- `POST /game/hypergryph/skLand/accounts` 提交森空岛凭证对，`POST /game/hypergryph/skLand/checkIn` 使用手机号和密码签到。

## Driving it with verify.cjs

Preconditions:

- [基线检查](./README.md)通过。需要有模拟短信收件箱、临时密码和两个游戏角色。无需普通用户、Post 管理员或网站绑定。

- **执行**　在交互会话输入 `run legacy`，或在根目录执行 `node .agents/skills/verify-common-server-api/verify.cjs run legacy`。
- **获取令牌**　`provider-login` 的短信发送、短信登录、密码登录和短信令牌校验均为 200。两种登录返回非空令牌，校验结果对应本次模拟身份。
- **交换凭证**　`exchange` 使用密码登录得到的令牌换授权码，再换取 `cred`、`token` 和 `userId`。校验森空岛身份返回 200，并与模拟账号一致。
- **查询角色**　`accounts` 返回 200 和两个角色，检查 `normalizedRoles=2`，各角色标识为字符串。
- **签到和取证**　`password-check-in` 首次返回 200，两个角色各产生一次签到，结果成功。模拟拒绝上游登录后再次请求返回 502，仅尝试登录，`attendanceRequests=0`。要求 `PASS legacy` 和 `stoppedAtLogin=true`。

## Gotchas

- 路径区分 `skLand`、`checkIn` 和网站会话入口的 `check-in`，不可互换。鹰角令牌和森空岛令牌也不能混用。
- 旧版校验入口使用查询串。只保留参数名，禁止录制或分享带参数值的 URL。
- 模拟凭证只在当前实例有效。缺少短信、授权交换或角色时不能直接注入令牌继续。真实上游连通性、账号状态与签到结果不在本次验证范围内。
