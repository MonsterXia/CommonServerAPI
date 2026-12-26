# Post 管理员与网站账号绑定

Post 管理员可以用邮箱链接完成注册、单独登录，随后在同时登录网站账号时建立或解除关联。两个身份各自有独立的资料和会话。

## Sub-features

- `register` 注册一个普通网站用户，供双身份操作使用。
- `invitation` 检查邮箱、接收注册链接并验证一次性使用。
- `admin-login` 登录管理员账号并确认两个身份相互独立。
- `bind` 在两种身份同时有效时关联账号。
- `unbind` 从双方资料中解除关联。
- `admin-logout` 退出管理员会话，保留普通用户会话。

## How to get to it (user POV)

- 按[普通账号的注册入口](./account.md)获得网站用户会话。
- `POST /post/admin/register/valid-email` 检查邮箱，`POST /post/admin/register/init` 发出邮件，`POST /post/admin/register/validate` 提交链接中的邮箱和令牌。
- `POST /post/admin/login` 登录，`GET /post/admin/current` 查看管理员资料。
- `POST /post/admin/binding` 绑定，`DELETE /post/admin/binding` 解绑。再从 `GET /user/current` 和 `GET /post/admin/current` 两侧查看。
- `POST /post/admin/logout` 退出管理员会话。

## Driving it with verify.cjs

Preconditions:

- [基线检查](./README.md)通过，模拟收件箱可以接收注册验证码和 Post 注册链接。驱动为两种身份分别生成邮箱。

- **执行**　在交互会话输入 `run post`，或在根目录执行 `node .agents/skills/verify-common-server-api/verify.cjs run post`。
- **注册**　`register` 取得普通用户会话。`invitation` 检查新邮箱得到 `true`，初始化为 200，重复初始化为 409，只收到一封链接邮件。等待中和已注册时邮箱均不可用。验证返回 201，重放为 410，待验证记录从 1 变成 0，管理员记录为 1。
- **登录**　`admin-login` 为 200，签发独立 HttpOnly Cookie。用普通用户身份读管理员资料，或反过来读取，均为 401。初始 `userId` 为空。
- **绑定与解绑**　`bind` 和 `unbind` 各自先使用两种单独身份，均为 401 且关联未变。带两个 Cookie 操作均为 200。绑定后两侧资料指向彼此，解绑后两侧关联为空。核对 `linked` 从 `false` 到 `true` 再到 `false`，且 `bothViewsMatchD1=true`。
- **退出和取证**　`admin-logout` 清除管理员 Cookie 后，管理员资料为 401，网站用户资料仍为 200。要求 `PASS post` 及 `adminCookieCleared=true`、`userSessionActive=true`。

## Gotchas

- 当前 Web 客户端隐藏了这组功能，直接验证公开后端入口。驱动从已渲染的邮件读取链接并向后端提交，不会启动前端页面。
- 缺少任一身份都会阻止绑定和解绑。不要将普通用户的管理员标志替代 Post 管理员会话。
- 收不到链接、链接不含正确邮箱或令牌、重复点击未返回 410，都应保留失败证据。
