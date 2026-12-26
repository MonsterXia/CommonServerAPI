# 普通账号与密码找回

用户可以检查用户名是否已占用，通过邮件验证码注册并登录，也可以找回密码、确认旧登录失效，再用新密码登录和退出。

## Sub-features

- `register` 查询用户名、请求注册邮件、注册并读取自己的资料。
- `legacy-mail` 兼容旧版邮箱验证码请求，限制重复发送。
- `reset` 用新的找回密码入口更换密码，使旧会话失效。
- `session` 验证旧密码被拒、新密码生效和退出后清除 Cookie。

## How to get to it (user POV)

- `GET /user/username/{username}/exist` 查询用户名。`POST /user/email/verify` 的 `type` 可取 `register` 或 `reset_password`。
- `POST /user/register` 用用户名、邮箱、密码和邮件中的 `registrationCode` 注册。
- `POST /user/password/reset/code` 提交用户名和邮箱，`POST /user/password/reset` 提交同一身份、`code` 和新密码。
- `POST /user/login` 登录，`GET /user/current` 读取会话资料，`POST /user/logout` 退出。

## Driving it with verify.cjs

Preconditions:

- [基线检查](./README.md)通过。临时实例须有历史发信额度、可读写 KV 和模拟邮箱。无需预先创建账号。

- **执行**　在交互会话输入 `run account`，或在根目录执行 `node .agents/skills/verify-common-server-api/verify.cjs run account`。
- **注册**　`register` 开始时用户名查询为 `false`。请求注册邮件返回 200，同一邮箱更换大小写后重发返回 429，总共只收到一封。用收到的验证码注册返回 201 和 HttpOnly 会话。用户名查询变成 `true`，`current` 为本人，账号行数为 1，待验证记录从 1 变成 0。
- **旧版邮件**　`legacy-mail` 首次申请为 200，重复为 429。检查 `kvMatchesDelivery=true` 和单次投递。
- **更改密码**　`reset` 对不匹配的身份同样返回 200，且不发邮件。匹配身份连续申请两次只投递一次。重置返回 200，重放为 400，旧会话读取资料为 401。待验证记录清空，`sessionVersion=1`。
- **重新登录**　`session` 旧密码返回 403，新密码登录和资料查询均为 200。退出为 200，响应清除 Cookie，匿名读取为 401。
- **取证**　要求 `PASS account`，检查 `rows` 的变化、`oldSessionRejected=true`、`cookieCleared=true`，以及额度预留次数与本实例捕获的邮件总数相等。

## Gotchas

- `exist` 的 `true` 表示已占用。旧版 `reset_password` 的 KV 验证码不能用于当前密码重置流程。
- 没有历史额度时，首次切换当天会暂停发信。邮件缺失或验证码无法解析均应失败，不要直接写入验证码。
- 密码重置会使旧会话失效。退出仅验证客户端清除 Cookie，不据此推断服务端撤销全部会话。
