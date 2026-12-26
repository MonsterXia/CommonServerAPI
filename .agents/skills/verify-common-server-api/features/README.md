# CommonServerAPI 验证地图

这里维护通过用户入口验证 CommonServerAPI 的方法。先按[技能说明](../SKILL.md)启动，再读目标功能文件。全量范围包含 OpenAPI 的 32 个操作，另检查规范和文档页面。

## Baseline preconditions

- 在仓库根目录用 `node .agents/skills/verify-common-server-api/verify.cjs shell` 启动，记下 `EVIDENCE` 路径和动态分配的回环地址。
- 等 `READY`，输入 `doctor`。应完成全部 9 个本地迁移、32 个操作的规范检查、数据库读取和两种匿名会话拒绝检查。
- 使用本次进程的临时数据和模拟收件箱。只有历史额度这条预置记录，用户凭据均由驱动临时生成。不要使用真实账号、外部联调地址或已有开发实例。

## Driving conventions

- 每个文件中的 `run` 命令都在上述会话内输入一次。它按列出的子功能顺序完成整个流程。各步骤不需要手动拷贝凭证或重复执行命令。
- 同一实例串行执行 `run all` 可覆盖全部功能。互相独立的验证可各自启动 `shell`，不共用地址、会话或数据库。
- 路径、大小写和方法都属于入口。以 `step.id` 对应的子功能 ID 查找事件。`register` 是账号、Post 和游戏绑定三组共用的普通用户注册步骤。
- 每个依赖网站身份的流程都从新账号开始。不要通过 SQL 设置用户或跳过校验。结束输入 `quit`，核对清理结果和保留的两个证据文件。

## Proof and skip reporting

- 记录驱动命令、功能 ID、实际入口、状态和结果。保留 `events.jsonl` 与 `summary.json`。敏感值只在临时实例和驱动内流转。
- 业务响应同时检查 HTTP 状态与 JSON 的 `httpStatus`。用另一次公开读取、存储计数或模拟服务请求验证副作用。明确哪些调用由外部服务模拟。
- 缺少某个前提时报告失败，列出尝试的命令、具体路径、缺失条件和最后事件。其他路径成功不能证明未到达的入口。
- `run all` 要求本轮成功命中全部已发布操作。文档页面单独检查，授权失败的请求、只读体检和仅解析规范都不计入成功覆盖。

## Feature entry contract

每个文件先给出一个一级标题和一段用户视角的说明，随后按顺序使用四个二级标题。

1. `Sub-features` 每项一行，列出与事件匹配的短 ID 和结果。
2. `How to get to it (user POV)` 列出所有用户入口和方法。
3. `Driving it with verify.cjs` 以 `Preconditions:` 开始，给出精确命令、动作和能观察到的状态。
4. `Gotchas` 写明容易误判的情形、失败原因及缺失的前提。

## Features

- [服务状态与接口文档](./catalog.md) 覆盖健康检查、OpenAPI 和 Swagger UI。
- [普通账号](./account.md) 覆盖用户名查询、注册、邮件、密码重置、登录和退出。
- [Post 管理员](./post.md) 覆盖邮件链接、独立会话和双身份绑定与解绑。
- [网站用户的游戏账号](./linked.md) 覆盖短信绑定、密码刷新、角色概览和手动签到。
- [旧版游戏协议](./legacy.md) 覆盖凭证交换、身份验证、角色列表和密码签到。
