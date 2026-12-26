# 服务状态与接口文档

调用者可确认服务在线，下载机器可读的 API 规范，或打开文档页面了解身份要求和可用操作。

## Sub-features

- `health` 读取只含服务消息的健康响应。
- `contract` 验证规范、操作标识和 Cookie 认证说明。
- `docs` 确认 Swagger UI 链接本服务的规范。

## How to get to it (user POV)

- `GET /` 检查服务。
- `GET /openapi.json` 获取当前实例的 OpenAPI。
- `GET /docs` 获取 Swagger UI 页面。

## Driving it with verify.cjs

Preconditions:

- [基线检查](./README.md)通过，使用当前会话的回环地址，无需登录。

- **执行**　在交互会话输入 `run catalog`，或在根目录执行 `node .agents/skills/verify-common-server-api/verify.cjs run catalog`。
- **检查首页**　`health` 应返回 200，JSON 仅有 `message`，值为 `Common Server API is running.`。
- **读取契约**　`contract` 应返回 200，规范为 OpenAPI 3.0.3，引用可在本地解析，32 个操作 ID 互不重复。绑定与解绑各自要求同一安全条件中的两种 Cookie，文档中不出现 `setAdmin`。
- **读取文档**　`docs` 应返回 200 和 HTML。确认页面标题、`/openapi.json` 链接、Swagger UI 5.33.1、允许凭证且不保存授权、不启用外部校验和查询参数配置。
- **取证**　查看 `PASS catalog` 和该组的 `observation`。要求 `distinctOperations=32`、`swaggerLink=true`、`dualCookies=true` 和 `providerCalls=0`。

## Gotchas

- 本组成功覆盖一个已发布操作。规范和文档本身不会出现在 OpenAPI 路径列表中。
- HTTP 校验止于 HTML，不含浏览器渲染、CDN 资源加载或点击执行。磁盘上的旧 `build/openapi.json` 不能代替当前响应。
- 如果操作数变化，核对挂载路由、规范和其他地图条目。只修改预期数字不能补齐新入口。
