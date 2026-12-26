# CommonServerAPI

基于 TypeScript、Hono 和 Cloudflare Workers 的后端 API，为 EasonWeb 等客户端提供用户账号、Post 管理员身份、鹰角账号绑定、森空岛游戏概览与手动签到能力。

- [线上服务](https://api.246801357.xyz/)
- [Swagger UI](https://api.246801357.xyz/docs)
- [OpenAPI JSON](https://api.246801357.xyz/openapi.json)

参与开发和反馈问题请参阅[贡献指南](CONTRIBUTING.md)。涉及账号、凭证或访问权限的疑似漏洞，请按[安全政策](SECURITY.md)私密报告。

## 功能与技术栈

| 模块 | 能力 |
| --- | --- |
| 普通用户 | 邮箱验证码、注册、登录 / 登出、当前用户、密码重置与旧会话失效 |
| Post 管理员 | 独立注册验证与登录会话，可与普通用户建立可选的一对一绑定 |
| 鹰角账号 | 短信 / 密码登录后绑定账号、刷新凭证、解绑与角色列表查询 |
| 森空岛概览 | 明日方舟理智、基建与记录；终末地帝江号、探索、地区建设、光荣之路、战争回响和影拓丰碑等数据 |
| 手动签到 | 全部或指定角色签到、逐角色结果、奖励与可重试错误信息 |
| 接口文档 | OpenAPI 3.0.3、Swagger UI、Zod 请求校验与契约测试 |

运行时使用 Workers。D1 保存业务数据、普通用户与 Post 管理员注册挑战、密码重置挑战和邮件日额度。Prisma Client 按请求携带的 D1 绑定复用，KV、R2 和邮件服务使用本次请求的绑定。邮件使用 Resend / React Email，测试使用 Vitest。

当前没有定时签到任务。Workflow 仅包含初始步骤，超管路由尚未挂载；终末地概览由统一账号接口提供，没有独立的角色技能 / 装备详情接口。

## 快速开始

### 1. 准备环境与依赖

使用 Node.js 24 和 npm，与 CI 保持一致。当前锁文件的 Wrangler 要求 Node 22.19 或更高版本。

在仓库根目录执行：

```bash
npm ci
npx prisma generate
```

### 2. 配置本地变量

在根目录创建 `.dev.vars`，填写自己的开发配置：

```dotenv
JWT_SECRET="replace-with-a-long-random-development-secret"
RESEND_API_KEY="replace-with-your-resend-api-key"
```

`JWT_SECRET` 用于会话签名、注册和密码重置验证码哈希。邮件服务在需要发信时读取当前请求的 `RESEND_API_KEY`。实际发送邮件还需使用已在 Resend 验证的发件域名，发件地址配置见 [email.ts](src/common/config/email.ts)。

本地秘密变量放在 `.dev.vars` 或 `.env` 中，两者选其一；存在 `.dev.vars` 时，Wrangler 不会把 `.env` 中的值加载到本地 Worker 的 `env`。这些文件已被 Git 忽略。详见 [Cloudflare 本地变量说明](https://developers.cloudflare.com/workers/local-development/environment-variables/)。

### 3. 初始化本地数据库并启动

以下命令适用于新库。已有数据请先按[旧库升级指南](docs/database-upgrade.md)完成备份、邮箱预检和旧绑定核对。

```bash
npx wrangler d1 migrations apply common-server-db --local
npm run dev
```

`npm run dev` 会设置 `APP_ENV:development`。以 Wrangler 输出的地址为准，默认可访问：

- [本地健康检查](http://localhost:8787/)
- [本地 Swagger UI](http://localhost:8787/docs)
- [本地 OpenAPI JSON](http://localhost:8787/openapi.json)

健康检查返回：

```json
{ "message": "Common Server API is running." }
```

本地模式使用本地 Cloudflare 资源模拟，但邮件、鹰角短信、游戏查询和签到仍会请求真实上游；Swagger 的 Try it out 也会实际执行相应操作。自动化测试使用 mock。

## 配置说明

### 资源绑定与变量

资源配置见 [wrangler.jsonc](wrangler.jsonc)，手写类型见 [src/index.ts](src/index.ts)。

| 名称 | 类型 | 用途 |
| --- | --- | --- |
| `DB` | D1 | 数据库 `common-server-db` |
| `KV` | KV Namespace | 旧验证流程的临时数据 |
| `OBS` | R2 Bucket | 对象存储，当前桶名为 `common-server-r2` |
| `COMMON_SERVER_API` | Workflow | 对应导出的 `CommonServerAPI` 类 |
| `APP_ENV` | 普通变量 | `production` / `development`，影响来源策略和前端链接 |
| `JWT_SECRET` | Secret | JWT 签名、注册和密码重置验证码哈希 |
| `RESEND_API_KEY` | Secret | 邮件服务凭证 |
| `API_KEY` | Secret | 仅用于尚未挂载的超管 Bearer 鉴权 |
| `PUBLIC_ACCESS_KEY` | 类型声明 | 当前业务源码未使用 |

部署到自己的 Cloudflare 账号时，需要将 D1、KV、R2 的资源标识及名称替换为自己的配置；修改数据库名后也应调整命令中的 `common-server-db`。

修改绑定后运行 `npm run cf-typegen`（即 `wrangler types`），同时检查手写 `Bindings`。Workflow 绑定名为 `COMMON_SERVER_API`，导出类名为 `CommonServerAPI`。

### 邮件额度与日志

发信前通过 D1 事务原子占用额度，每个 UTC 日最多 **100 次发送尝试**，在 UTC 00:00（北京时间 / 香港时间 08:00）恢复新一天的额度；失败或结果未知的发送仍计数，数据库不可用时不发送。这与 [Resend Free 的日额度重置时间](https://resend.com/docs/api-reference/rate-limit)一致。Resend Free 还有每月 3,000 封限制；同一账户的其他应用、收信和多个收件人也占用平台额度，本项目的计数不能代表账户总用量。Free 达到平台额度后返回 429，付费套餐的计费取决于账户设置。

**新计数器首次用于发信的 UTC 当天会暂停发信，下一次北京时间 08:00 自动恢复。** 旧 KV 计数可能因并发少算，因此不直接导入或在切换当天重新发放额度。此规则也适用于全新安装；注册 / 重置等依赖邮件的操作当天会返回发送失败，次日重试。保留 `EmailDailyQuota` 历史记录作为初始化标记；清空整表会重新触发暂停。切换时须一次性替换旧版本，不能让仍使用 KV 计数的旧版本持续并行发送。

应用请求日志只记录方法、路径、状态和耗时；Workers observability 启用 `redact_query_string`，移除平台日志 / trace 请求 URL 的查询字符串。旧鹰角错误响应不序列化上游异常对象。配置不会删除已经保存的历史日志。

### 浏览器会话与来源

普通用户使用 `auth_token`，Post 管理员使用 `post_auth_token`。两者均为 HttpOnly Cookie，`SameSite=lax`，通过 HTTPS 请求设置时启用 Secure。跨源浏览器请求需携带 Cookie，例如 `fetch` 使用 `credentials: 'include'`。

[来源策略](src/common/config/origin.ts) 在生产环境允许 `246801357.xyz` 的 HTTPS 子域，不包含根域；开发环境额外允许 `localhost`。本地前后端建议统一使用 `localhost`，不要混用 `127.0.0.1`。自部署需同步调整该策略、[邮件前端链接](src/common/config/frontend.ts)和发件地址。

当前 Post 邮件验证链接在开发环境指向 `http://localhost:5173`，生产环境指向 `https://post.246801357.xyz`。CORS 允许来源不等于已通过身份认证，接口仍会校验自己的 Cookie 或上游凭证。

## 接口文档与接入

完整参数、响应字段和状态码以同一版本服务的 `/docs` 与 `/openapi.json` 为准。保留路径大小写，例如 `/skLand` 和 `/checkIn`。

Swagger 使用同源 API：先调用登录接口建立 Cookie，再调用受保护接口。浏览器不能通过 Authorize 手动设置 HttpOnly Cookie。UI 不持久化授权信息，并关闭外部规范校验和 URL 配置覆盖。

### 普通用户

以下路径均以 `/user` 为前缀；“公开”表示不要求登录，仍受请求校验和来源策略约束。

| 方法 | 路径 | 身份 | 用途 |
| --- | --- | --- | --- |
| GET | `/username/{username}/exist` | 公开 | 检查用户名 |
| POST | `/email/verify` | 公开 | 请求邮箱验证码 |
| POST | `/register` | 公开 | 注册并建立会话 |
| POST | `/login` | 公开 | 登录 |
| POST | `/logout` | 公开 | 清除普通用户 Cookie |
| GET | `/current` | 普通用户 | 查询当前用户及公开关联信息 |
| POST | `/password/reset/code` | 公开 | 使用 `{ username, email }` 请求重置码 |
| POST | `/password/reset` | 公开 | 使用 `{ username, email, code, password }` 重置密码 |

密码重置使用专用接口，不使用旧 `/email/verify` 的 `reset_password` 类型。重置码有效期为 5 分钟，最多 5 次错误尝试，仅保存与服务端密钥关联的哈希。重置成功后递增 `User.sessionVersion`、消费挑战并清除当前 Cookie，之前签发的用户会话随即失效。

注册验证码通过 `/email/verify` 的 `register` 类型发送，D1 只保存与服务端密钥关联的哈希，五分钟有效且有效期内不重复发送。创建 User 与消费验证码在同一事务中完成，用户名或邮箱冲突返回 409，冲突不会消耗验证码。`User.email` 对非空值有唯一约束，`User.phone` 仍可为空。

注册在写库前签发会话，签名失败时账号和验证码都不会改变。写库成功后若未能附加 Cookie，仍返回 201 和已签名的 token，浏览器用户可以直接登录。

### Post 管理员

以下路径均以 `/post/admin` 为前缀。Post 管理员与普通用户拥有独立身份；管理员可以保持未绑定状态，绑定为可选的一对一关系。

| 方法 | 路径 | 身份 | 用途 |
| --- | --- | --- | --- |
| POST | `/register/valid-email` | 公开 | 检查邮箱是否可用 |
| POST | `/register/init` | 公开 | 接受 `{ email, password }`，发送 30 分钟有效的验证 token |
| POST | `/register/validate` | 公开 | 接受 `{ email, token }`，创建管理员 |
| POST | `/login` | 公开 | 建立管理员会话 |
| POST | `/logout` | 公开 | 清除管理员 Cookie |
| GET | `/current` | Post 管理员 | 查询当前管理员公开信息 |
| POST | `/binding` | 普通用户 + Post 管理员 | 绑定当前两种身份 |
| DELETE | `/binding` | 普通用户 + Post 管理员 | 解除当前绑定 |

绑定接口必须同时具备两个 Cookie。任一身份已绑定其他账号时返回 409。待验证注册由 D1 的 `PostAdminRegistration` 按邮箱独占。有效期内重复申请返回 409，验证成功时创建账号和消费挑战一起提交。**旧 KV 链接升级后失效**，没有对应 D1 挑战时返回 410，需要重新发起注册。已注册账号不受影响。

普通注册、密码重置和 Post 注册都会检查挑战有效期。每次尝试写入挑战时，按过期时间索引从对应表清理最多 32 条过期记录。没有新申请时不会主动清理。

### 鹰角绑定、概览与手动签到

以下路径均以 `/game/hypergryph/account` 为前缀，全部要求普通用户 Cookie。此流程的上游 token 保存在后端，账号公开响应不返回该 token。

| 方法 | 路径 | 用途 |
| --- | --- | --- |
| POST | `/sms` | 使用 `{ phone }` 请求鹰角短信验证码 |
| POST | `/` | 使用 `{ phone, method: 'sms', code }` 或 `{ phone, method: 'password', password }` 绑定 / 刷新凭证 |
| DELETE | `/` | 解除绑定 |
| GET | `/games` | 获取绑定账号下的游戏角色 |
| GET | `/overview` | 使用 query 参数 `appCode`、`uid`、`gameId` 获取指定角色概览 |
| POST | `/check-in` | 全部或指定角色手动签到 |

概览和签到使用 `/games` 返回的角色标识；`appCode` 为 `arknights` 或 `endfield`，`gameId` 是区服标识，不是显示名称。后端检查角色归属，两个接口均返回 `Cache-Control: private, no-store`。

概览包含基础资料、资源时钟、指标、分区记录及干员简表；终末地还提供可选的光荣之路、战争回响、地区建设与影拓丰碑扩展。上游缺失数据可能为 `null` 或省略可选对象，不能当成 0；可选详情失败时可保留已有摘要。图片字段仅返回校验后的 URL，后端不下载或代理图片。

签到不传正文、发送零字节的 JSON 正文或发送 `{}` 时处理全部已绑定角色。指定角色时只接受顶层 `roles`，拼成 `role`、传空数组或仅传空白字符都返回 400。以下请求选择一个角色。

```json
{
  "roles": [
    { "appCode": "arknights", "uid": "role_uid", "gameId": "server_id" }
  ]
}
```

选择器最多 100 项，整批归属校验通过后才发送签到请求。结果包含 `results`、`summary`、`requestId`、`completedAt`（Unix 秒）、`durationMs`，并保留 `checkInResults` / `errorResults`。

- 角色状态为 `success`、`already_checked_in` 或 `failed`；已签到视为成功结果。
- 有失败角色时返回 HTTP 207，包括全部角色失败的情况；客户端应读取逐角色状态。
- 奖励明细缺失不推翻已确认的签到成功；未知名称 / 数量为 `null`，`rewardsComplete=false`。
- 网络或超时错误不会自动重发签到 POST，结果可能已在上游生效；可根据 `retryable` 手动重试。`clock_skew` 表示时间校正失败，不应直接要求重新登录。

故障排查可使用 `requestId` 对照 `skland.check_in` 日志。协议、签名和错误分类见[协议参考](.agents/skills/skland-backend/references/protocol.md)，字段与模块导航见[森空岛后端指南](.agents/skills/skland-backend/SKILL.md)。

### 旧协议接口

`/game/hypergryph` 下仍保留短信、token 校验与 OAuth 交换接口，`/game/hypergryph/skLand` 下保留 cred、角色查询及 `/checkIn` 等旧接口。这些接口接收上游凭证，鉴权与响应契约不同于网站 Cookie 账号流程；新的浏览器客户端优先使用上面的绑定账号接口，完整旧契约查阅 OpenAPI。

### 响应格式

业务正常响应（包括 HTTP 207）使用：

```json
{ "message": "OK", "data": {}, "httpStatus": 200 }
```

错误响应使用：

```json
{ "message": "Invalid request", "error": null, "httpStatus": 400 }
```

`GET /` 健康检查是例外，仅返回 `message`。内部 `success` 字段不会自动输出给客户端。请求体最多 64 KiB，超限返回 413，按实际流字节检查，不仅依赖 Content-Length。大小限制在鉴权前执行；鉴权先于 JSON 结构 / 字段校验。结构错误返回 400，最多返回五条简短错误，不支持的 body 媒体类型返回 415；其他状态如 201、409、410、502、503 以各接口契约为准。

## 数据库迁移

模型定义在 [prisma/schema.prisma](prisma/schema.prisma)，增量 SQL 位于根目录 [migrations/](migrations/)。使用 Wrangler 管理 D1 迁移，流程见 [Cloudflare D1 迁移文档](https://developers.cloudflare.com/d1/reference/migrations/)。

已有数据库先阅读[旧库升级指南](docs/database-upgrade.md)。完成预检后，按顺序应用待执行迁移。

```bash
npx wrangler d1 migrations list common-server-db --local
npx wrangler d1 migrations apply common-server-db --local
```

新增模型变更时：

1. 修改 Prisma schema，并用 `npx wrangler d1 migrations create common-server-db describe_change` 创建新的迁移文件。
2. 在新文件中编写、审查增量 SQL；如使用 Prisma diff，先核对旧 schema 基线，再将结果写入这个新文件。
3. 本地应用迁移，运行 `npx prisma generate`，检查类型及相关测试。
4. 将 schema 与迁移一起提交；不要修改已执行的历史迁移，也不要用 `--from-empty` 生成的全量建表 SQL 覆盖现有增量文件。

`prisma/differ/` 中的快照不保证与当前模型同步。`prisma.config.ts` 指向本机 Wrangler SQLite 路径，且配置的 `prisma/migrations` 与实际目录不同；不要直接照搬该路径或使用 `prisma migrate dev` 代替上述流程。生成目录 `src/generated/prisma/` 不提交。

从旧版本升级时需包含 [0006_password_reset.sql](migrations/0006_password_reset.sql)：它添加 `User.sessionVersion` 和 `PasswordResetChallenge`。先完成迁移再发布依赖这些字段的代码。

- [0007](migrations/0007_registration_and_email_integrity.sql) 添加非空邮箱唯一索引、`RegistrationChallenge` 和 `EmailDailyQuota`。旧 KV 注册验证码需要重新请求。首次启用发信的暂停规则见上文。
- [0008](migrations/0008_restore_legacy_hypergryph.sql) 恢复通过专用脚本暂存的历史鹰角绑定。尚未执行 0004 且存在绑定的库，必须在 0004 **之前**核实手机号并暂存。普通用户手机号可空，鹰角绑定手机号必填。
- [0009](migrations/0009_registration_consistency.sql) 统一普通用户和 Post 管理员的历史邮箱格式，添加 `PostAdminRegistration` 与三张挑战表的过期索引。先通过 `npm run db:prepare-emails` 预检大小写与空白归一化冲突并处理 Unicode 地址，再应用迁移。多个 NULL 邮箱仍被允许。

## 部署

部署前配置自己的 Cloudflare 资源及域名相关代码，并确认目标账号。云端 Secret 使用以下命令交互输入；它们会修改远程配置，不能替代本地 `.dev.vars`。详见 [Cloudflare Secrets](https://developers.cloudflare.com/workers/configuration/secrets/)。

```bash
npx wrangler login
npx wrangler secret put JWT_SECRET
npx wrangler secret put RESEND_API_KEY
```

先执行发布验证：

```bash
npx prisma generate
npm run typecheck
npm test
npx wrangler deploy --dry-run
```

确认目标数据库、迁移内容及备份后，执行远程迁移和发布：

```bash
npx wrangler d1 migrations list common-server-db --remote
npx wrangler d1 migrations apply common-server-db --remote
npm run deploy
```

`npm run deploy` 会先生成 Prisma Client 再运行 `wrangler deploy`，不会自动应用数据库迁移。`--dry-run` 仅验证打包，不会发布服务，也不代表线上资源或第三方接口已验证。

## 开发与测试

### 项目目录

```text
src/
  index.ts       Worker 入口、Bindings、CORS / CSRF
  router/        路由挂载与 OpenAPI 注册
  controller/    请求处理器与业务调用
  service/       用户、Post 管理员和游戏业务
  model/         业务类型与请求解析
  openapi/       请求 / 响应 schema、路由契约和文档
  middleware/    身份认证中间件
  lib/           会话与请求绑定服务
  common/        上游 API、配置、校验、邮件、网关和存储
prisma/          数据模型与历史差异快照
migrations/      D1 增量迁移
scripts/         OpenAPI 导出、邮箱预检与历史绑定升级脚本
tests/           Vitest 回归测试
```

通常沿 `router → controller → service → 存储 / 外部 API` 组织代码，部分路由直接调用 service。`@/` 指向 `src/`，测试统一放在 `tests/`，游戏回归也包含 `tests/` 根目录的用例。

### 常用命令

| 命令 | 用途 |
| --- | --- |
| `npm run dev` / `npm start` | 本地开发，设置开发环境 |
| `npm run typecheck` | TypeScript 类型检查 |
| `npm test` | 全量测试 |
| `npm test -- tests/service/user/userService.test.ts` | 指定测试 |
| `npm test -- tests/openapi` | OpenAPI 覆盖、请求与响应契约测试 |
| `npm run openapi:export` | 导出 `build/openapi.json` |
| `npm run cf-typegen` | 生成 Workers 绑定类型 |
| `npm run email:dev` | 预览邮件模板 |

Vitest 使用 Node 环境，不是 Workers pool。注册、密码重置和邮件并发测试通过 `node:sqlite` 内存数据库模拟 D1；Node 22.12 等需要显式启用该模块的版本使用：

```bash
NODE_OPTIONS=--experimental-sqlite npm test
```

mock 与内存 SQLite 测试不代表真实 D1 / KV 或第三方平台验证。`src/resources/SKIslandCheckIn.ts` 是有顶层执行的历史脚本，不作为测试运行。

新增或修改接口时同步 `src/openapi/schemas.ts`、`src/openapi/routes.ts` 和测试；业务路由通过 `createNewRouter()` / `.openapi()` 注册。导出的 `build/openapi.json` 不提交。Controller / Service 约定、响应封装与验证范围见 [AGENTS.md](AGENTS.md) 和[项目开发指南](.agents/skills/common-server-api/SKILL.md)。

### 依赖维护

使用 `npm ci` 复现锁文件中的依赖树。当前 `package.json` 有三条 scoped overrides，分别为 Prisma 配置加载器的 `effect`、Prisma CLI 的 `mysql2`、邮件纯文本转换器 `html-to-text` 的 `htmlparser2` 指定经审计的版本。后者跨主版本升级，用于引入修复后的 `domutils`。邮件预览 UI 与 Prisma 配置加载器已直接提供更新的 Next.js 和 DeepmergeTS，无需旧的两条覆盖。

更新时核对上游版本和兼容性，运行 `npm audit`、`npm audit --omit=dev`、Prisma Client 生成、类型检查、全量测试和 Workers dry-run。涉及邮件依赖时还要检查两个模板的预览、HTML 和纯文本渲染。

Workers API、绑定和限制可能变化，相关开发先查 [Cloudflare 官方文档](https://developers.cloudflare.com/workers/)，并遵循 [AGENTS.md](AGENTS.md) 的文档检索与协作要求。
