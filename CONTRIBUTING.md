# 贡献指南

欢迎用中文或英文提交 Issue 和 PR。提交前请搜索已有讨论。反馈故障或建议功能时，可从 [Issue 表单](https://github.com/MonsterXia/CommonServerAPI/issues/new/choose)选择对应入口。参与讨论请遵循[社区行为准则](CODE_OF_CONDUCT.md)，疑似漏洞请通过[安全报告渠道](SECURITY.md)提交。

## 在本地准备改动

从最新的 `main` 创建工作分支，使用 Node.js 24，在仓库根目录执行以下命令。Prisma Client 由 schema 生成，类型检查和测试都会用到它。

```sh
npm ci
npx prisma generate
npm run typecheck
npm test
```

测试使用 mock 和本地数据。启动开发服务所需的环境变量和本地数据库初始化步骤见 [README](README.md#快速开始)。

## 提交 PR

- 以 `main` 为目标分支，写明改动原因、影响范围和实际验证结果。如有关联的 Issue，请附上链接。
- 接口有变化时，同步更新 OpenAPI 契约与测试，核对 HTTP 状态码、响应字段和鉴权行为。数据库迁移在本地 D1 验证，Worker 入口或依赖变更执行打包 dry-run。具体命令见[仓库协作指南](AGENTS.md)。
- 文档改动请核对链接、命令及示例。共享请求、响应或日志前，用虚构值替换邮箱、账号标识和凭证。
- 合并前确认 `API checks` 通过，并处理所有未解决的审查对话。
