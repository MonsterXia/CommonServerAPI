# 已有 D1 数据库升级至 0009

以下命令在仓库根目录运行，使用本地 D1 和 Node.js 24。新库直接执行 `npx wrangler d1 migrations apply common-server-db --local` 即可。已有数据先在隔离副本演练，核对目标库、备份及恢复方案，暂停账号写入，完成全部检查后再恢复服务。生产操作须另外获得授权。

先通过 `npx wrangler d1 migrations list common-server-db --local` 核对待执行迁移，按已应用的版本选择步骤。以下假设迁移历史与实际表结构一致。文件 `0001` 至 `0007` 保持原样。

| 当前版本 | 升级前准备 |
| --- | --- |
| 0001 或空库 | 还没有业务用户表，直接应用剩余迁移 |
| 0002、0003 | 先检查 User 邮箱，再检查是否有历史鹰角绑定 |
| 0004 | 只检查 User 邮箱，跳过旧绑定暂存 |
| 0005 至 0008 | 检查 User 和 PostAdmin 邮箱，已完成暂存的升级继续应用剩余迁移 |
| 0009 | 直接执行末尾的核对步骤 |

## 1. 校验邮箱归属

在本机选择只有操作人员可读的临时目录。下文使用已被 Git 忽略的 `.wrangler` 目录，预先创建目录并使用新的文件名。导出和生成的 SQL 都含个人信息，禁止提交、上传或写入共享日志。使用 UTF-8 重定向，例如 PowerShell 7.4+ 或 Bash。只导出身份类型、行 ID、邮箱与结果总数。

已应用 0005 的库执行以下查询。

```bash
npx wrangler d1 execute common-server-db --local --file scripts/email-preflight.sql --json > .wrangler/emails.json
```

尚未应用 0005 的库使用下面的单表查询。

```bash
npx wrangler d1 execute common-server-db --local --command "SELECT 'User' AS kind,id,email,count(*) OVER () AS total FROM User WHERE email IS NOT NULL ORDER BY id" --json > .wrangler/emails.json
```

确认导出命令成功，再执行预检。脚本只生成本地文件，不连接数据库。

```bash
npm run db:prepare-emails -- .wrangler/emails.json .wrangler/unicode.sql
```

- 预检按应用的 `trim().toLowerCase()` 规则分别检查 User 和 PostAdmin。两个身份体系允许相同邮箱，User 的 NULL 不参与。若同表冲突，脚本报告相应 ID 并停止。核对归属并修正数据后重新导出、预检，不能自动合并或删除账号。0007 会拒绝完全相同的非空邮箱，0009 会拒绝归一化后的唯一键冲突。
- 若提示导出不完整，先确认结果覆盖了全部非空邮箱，不能把不同分页分别当作完整库检查。数据量较大时应在受控副本上合并全量结果，再一次性执行检查。
- 0009 处理 ASCII 大小写和首尾空白。只有还需处理 Unicode 的地址才会生成 SQL。文件通过行 ID 和原值限定更新。仅当本次命令成功生成文件时才检查并执行下方命令，然后重新导出预检，确认不再生成更新。旧文件不会被覆盖或自动删除。

```bash
npx wrangler d1 execute common-server-db --local --file .wrangler/unicode.sql
```

## 2. 仅在 0002 或 0003 有历史鹰角绑定时暂存

0004 要求以手机号为主键，旧表只存绑定 ID、所属用户、凭证和时间。先用 `SELECT COUNT(*) FROM HypergryphAccount;` 记录原始绑定数，另行安全核对用户关联。空表跳过本节。若此前已经开始暂存，先核对两张表中的记录，不能仅凭原表为空判定无需恢复。

1. 保持停写，确认备份包含原始绑定。在同一个数据库创建手机号映射表。

   ```bash
   npx wrangler d1 execute common-server-db --local --file scripts/legacy-hypergryph/setup.sql
   ```

2. 对每个旧绑定核实其鹰角账号手机号。按旧 `HypergryphAccount.id`、`userId` 和核实后的 `phone` 准备受保护的本地 SQL 文件，以这三个列名向 `_CommonServerAPI_0004_phones` 插入映射。不能推断 `User.phone` 就是鹰角手机号，也不能用占位号码。无法核实时停止升级。文件中无需包含凭证。

   ```bash
   npx wrangler d1 execute common-server-db --local --file .wrangler/verified-phones.sql
   npx wrangler d1 execute common-server-db --local --file scripts/legacy-hypergryph/stage.sql
   ```

3. 脚本先持久化已核实的完整记录，再仅移除已逐字段核对的旧记录。缺少映射、格式错误、重复或冲突都会阻止继续。核对下方结果，旧表必须为空，暂存数和映射数应等于原始绑定数。若在复制与移除之间中断，保持停写，核对后可重跑 `stage.sql`。若数据不一致，保留备份及暂存表并排查。

   ```sql
   SELECT (SELECT count(*) FROM HypergryphAccount) AS remaining,
          (SELECT count(*) FROM _CommonServerAPI_0004_staged) AS staged,
          (SELECT count(*) FROM _CommonServerAPI_0004_phones) AS mapped;
   ```

## 3. 迁移与核对

```bash
npx wrangler d1 migrations apply common-server-db --local
npx wrangler d1 migrations list common-server-db --local
npx wrangler d1 execute common-server-db --local --command "PRAGMA foreign_key_check"
npx prisma generate
npm run typecheck
npm test
```

0008 从同库暂存表恢复绑定，成功后移除两张辅助表。已有绑定冲突时不会覆盖现有数据。若 0004 至 0008 期间中断，在恢复服务前应核实当前迁移版本与暂存表，解决冲突后仅继续未执行的迁移。切勿手工跳过 0008。

确认无待执行迁移、外键检查无结果。比对迁移前后的绑定总数、用户归属和已核实的手机号，包括原有创建和更新时间。重新导出两类邮箱做预检，核对非空邮箱数与账号数量未减少。验证后按本地数据保留策略清理私有文件。迁移和核对成功后再切换应用版本，避免新旧注册流程同时发信。

0009 增加 Post 注册挑战表和过期索引。此前只存在于 KV 的 Post 待验证链接不能继续使用，没有新挑战时返回 410，须重新申请。已注册账号不受影响。若同时跨过 0007，注意 [README 的发信首日规则](../README.md#邮件额度与日志)。
