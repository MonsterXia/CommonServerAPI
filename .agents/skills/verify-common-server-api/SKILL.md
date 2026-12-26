---
name: verify-common-server-api
description: "通过本地 HTTP 验证 CommonServerAPI 的 Cloudflare Worker。修改用户、Post 管理员、鹰角绑定、森空岛签到、D1 迁移或 OpenAPI 后，用它启动隔离实例、复现用户流程、检查副作用并保存脱敏证据。"
---

# 验证 CommonServerAPI

先读[功能地图](./features/README.md)，按任务选择入口。主要用户界面是 HTTP API。`/docs` 是配套的 Swagger UI，验证范围到服务返回的 HTML 和配置为止。邮件预览、未挂载的超级管理员路由和 Workflow 不在地图中。

## Launch

在仓库根目录执行。建议使用与 CI 一致的 Node.js 24 和 npm，也可使用 Node.js 22.19 以上的 22.x。首次安装或锁文件变化时运行 `npm ci`，安装后或 Prisma 模型变化时运行 `npx prisma generate`。依赖准备与本地验证分开，安装可能访问包仓库。

```sh
node .agents/skills/verify-common-server-api/verify.cjs shell
```

先记下 `EVIDENCE` 打印的绝对路径，等到 `READY http://127.0.0.1:` 后出现分配的端口、`D1 9 migrations` 和 `OpenAPI 32 operations`，随后出现 `Commands:`。保持标准输入打开。完成后输入 `quit`。

- 每个进程独占随机回环端口、临时配置和空数据目录，可同时启动多个实例。只操作本次命令返回的实例。日常开发的 `npm run dev` 可能读取本机配置，勿用它代替这里的受控启动。
- 启动器沿用 `wrangler.jsonc` 的入口、兼容日期和标志，在临时目录用锁定版本的 Wrangler 执行 `deploy --dry-run --outdir worker` 和 `d1 migrations apply common-server-db --local --persist-to state`。它加载本次打包的 JS 和 Prisma WASM，用 Miniflare 的 workerd 运行真实入口。
- 本地环境使用 `APP_ENV=development`、随机密钥、独立的 D1、KV 和 R2 绑定。只预置一条过去日期的发信额度记录，让新库越过首次切换当天的暂停发信规则。账号、会话、角色绑定全部经公开 HTTP 创建。没有可复用的登录态。
- 邮件、短信和游戏请求止于 Worker 的出站接口。模拟服务只接受约定的请求，其余请求拒绝并令验证失败。无需填写 `.dev.vars` 或线上凭证。禁止运行历史脚本 `src/resources/SKIslandCheckIn.ts`。

## Doctor

同一实例出现异常时，先在它的交互会话输入 `doctor`。这一步只读业务状态。它检查本进程持有的回环地址、构建时的源码指纹、迁移清单、外键和历史额度，再读取首页、规范、用户名可用状态和两种匿名会话。两个 `current` 都应为 401，期间应没有上游调用。正向登录由对应功能在注册后验证。

若尚未启动，可独立运行下列命令。它从零准备一个实例，完成只读检查后自动退出，不能据此判断另一个端口是否健康。

```sh
node .agents/skills/verify-common-server-api/verify.cjs doctor
```

若缺依赖或生成物，按 Launch 准备后重试。若源码、迁移或操作数已变化，核对实际接口和地图再重新启动。遇到 `FAIL` 先查最后一条 `failed` 及其前面的事件，确认清理完成，修正前置条件后在新会话重试。不要把失败改成跳过。

## Drive

在 `shell` 内按需输入以下命令，每条 `run` 都先检查当前实例。`run all` 在同一实例顺序跑完五组，单组验证可以独立执行。

| 交互命令 | 验证范围 |
| --- | --- |
| `run catalog` | [健康检查、规范和文档页面](./features/catalog.md) |
| `run account` | [注册、邮箱验证、重置密码和会话](./features/account.md) |
| `run post` | [Post 管理员注册、登录和双身份绑定](./features/post.md) |
| `run linked` | [网站用户绑定、两款游戏的概览和手动签到](./features/linked.md) |
| `run legacy` | [旧版鹰角与森空岛凭证交换和签到](./features/legacy.md) |
| `run all` | 以上全部，另外比对本轮成功访问的 HTTP 方法及路径和已发布操作 |

无交互终端时，以下命令各自完成启动、检查、驱动和清理。优先使用第一条执行全量验证。

```sh
node .agents/skills/verify-common-server-api/verify.cjs run all
node .agents/skills/verify-common-server-api/verify.cjs run catalog
node .agents/skills/verify-common-server-api/verify.cjs run account
node .agents/skills/verify-common-server-api/verify.cjs run post
node .agents/skills/verify-common-server-api/verify.cjs run linked
node .agents/skills/verify-common-server-api/verify.cjs run legacy
```

## Evidence

默认写到 Git 忽略的 `build/verification/`，每次创建独立的 `proof-` 目录。可在启动前把 `COMMON_SERVER_API_EVIDENCE_DIR` 指向一个可写、持久的绝对目录。以本次 `EVIDENCE` 输出为准，避免并行运行时混用证据。

- `events.jsonl` 按时间记录命令、功能、步骤、请求方法与路径模板、字段名、身份类型、HTTP 状态、业务 `httpStatus`、Cookie 操作和缓存策略。用 `step` 找到地图中的子功能，再一起看 `request`、`provider`、`response`、`rows` 和 `observation`。检查本地来源 `http://localhost:5173` 的凭证式 CORS 响应头、业务状态是否在规范中声明。写操作还需有二次读取、行数或出站请求计数佐证。
- `summary.json` 记录版本、源码和包摘要、执行命令、最近一轮覆盖、退出码和清理结果。要求 `status=passed`、`exitCode=0` 及目标组出现 `PASS`。全量还要求 `successfulOperations=published=32` 且 `missing` 为空。局部运行的 `missing` 表示该轮未覆盖的操作。HTTP 207 要逐角色核对，不能只看状态。
- 两条 `wrangler` 事件均应有观察器、退出码 0、`external=0` 和空的 `denied`。本地迁移可有回环连接。这里统计 Wrangler 的 Node TCP 连接，另用 `provider` 事件验证 Worker 外部调用，范围不含系统级抓包、远程 D1/KV/R2、真实投递和真实游戏结果。未执行部署或自动签到。
- 报告命令、入口、结果及证据路径。不要复制原始请求体、完整查询串、响应、日志、Cookie、密码或验证码。Vitest 可补充校验更细的分支，不能代替本次真实 HTTP 操作。

## Cleanup

向本次交互会话输入 `quit` 或结束输入。单次命令和失败的流程自动清理。优先正常退出，可用 Ctrl+C 请求中断。启动器只释放自己创建的 Miniflare 实例，探测原端口并删除经路径校验的临时 `.worker-` 目录。不要按进程名终止 Node 或 workerd，也不要删除共享的 `.wrangler`。

退出后重新读取本次 `summary.json` 和 `events.jsonl`，确认末尾有 `cleanup`，且 `disposed`、`listenerClosed`、`scratchRemoved` 均为 `true`。若启动在取得端口前失败，`listenerClosed` 为 `null`。清理不完整时报告失败并根据 `launch` 的进程号、临时目录名和 `ready` 的端口定位本次实例。保留 `proof-` 目录。

## Helpers

唯一命令入口为 [verify.cjs](./verify.cjs)。执行 `node .agents/skills/verify-common-server-api/verify.cjs --help` 查看参数。`lib/` 内为入口加载的模块，分别负责启动与回收、Wrangler 连接检查、出站模拟、HTTP 客户端和五组操作。新增公开路径时同步更新[地图](./features/README.md)、对应驱动和覆盖断言，并用 `run all` 复验。
