# 日常运维、安全与故障排查

## 安全基线
- **禁止硬编码密码**：未设置 `AURA_INIT_ADMIN_PASSWORD` 且用户表为空时，平台不会创建弱口令账号。
- **哈希存储**：密码使用 `scrypt` 随机盐哈希，会话 Token 与 API Key 仅存储 `SHA-256` 哈希。
- **二次确认**：调用 `POST /api/assets/run` 且 `dryRun: false` 时，必须传入 `confirmed: true` 且具备 `ops:execute` 权限。
- **审计留痕**：登录、登出、模型配置变更、API Key 创建/吊销、Playbook 执行、备份触发均记录审计日志。

## 备份建议
- 小规模阶段：使用 SQLite 在线备份命令归档 `./data/aura-ops.sqlite` 至离线盘或 S3 兼容对象存储。
- 大规模阶段：迁移至 PostgreSQL 并启用 `pg_dump` / WAL 归档。
