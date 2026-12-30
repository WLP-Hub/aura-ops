# 系统架构与演进说明

## 分层架构

1. **控制面 (`src/server.js`)**：原生 Node.js 22 HTTP + REST API，强制后端 RBAC 鉴权（`admin` / `ops` / `editor` / `viewer`）。
2. **数据层抽象 (`src/db/`)**：统一 `BaseRepository` 契约，当前启用 `SqliteRepository`（WAL 模式）；`postgres-repository.stub.js` 预留给后续 PostgreSQL 迁移。
3. **AI 运维大脑 (`src/ai/`)**：
   - 在线模式：OpenAI 兼容多轮 Function Calling（仅暴露只读查询工具，变更操作通过 Action Card 引导人工确认）。
   - 离线兜底：零依赖规则引擎（Google SRE 四大黄金信号、USE 方法、HTTP 状态码异常字典、Docker 退出码知识库、扫描器特征识别）。
   - 配额熔断：`TokenGuard` 按天统计、80% 触发 Webhook 预警、100% 自动降级。
4. **开源可观测底座 (`monitoring/`)**：Prometheus、node_exporter、blackbox_exporter、Alertmanager、Loki、Grafana Alloy、Grafana。
5. **批量编排 (`ansible/`)**：白名单 Playbook 执行器，非干跑操作强制校验 `confirmed: true`。

## 演进路线

- **阶段 A**：2~3 台内网 VM + Docker Compose + SQLite WAL + Loki 本地存储。
- **阶段 B**：5~20 台节点 → PostgreSQL + Semaphore CE / LiteLLM Proxy。
- **阶段 C**：K3s 轻量 Kubernetes + Alloy DaemonSet + Loki 对象存储。
- **阶段 D**：Kubernetes + Argo CD GitOps + JumpServer 4A + Infisical。
