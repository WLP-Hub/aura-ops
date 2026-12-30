# 更新日志（Changelog）

本文件记录 **光环智维 AuraOps** 各版本的重要功能变更、修复与部署说明。

---

## [1.1.0] - 2026-12-31

### 新增（Added）
- **总览驾驶舱实时化与可视化**
  - 接入真实 Prometheus PromQL 查询（CPU、内存、磁盘、Load1、拨测延迟、`up` 目标数），未连通时自动优雅回退 `offline-sample`。
  - 新增 **集群健康评分 SVG 环形仪表盘**（0~100 自动评分）与 **极光渐变 Hero 状态条**。
  - 新增 **过去 1 小时 CPU / 内存双折线实时 SVG 趋势图**（零外部图表库依赖，深浅色自适应）。
  - 新增 **4 个快捷运维操作卡**（一键 AI 巡检、查异常日志、监控与拨测、执行干跑检查）及 **AI 今日 Token 按模块拆分展示**。
- **Grafana 内置反向代理与真实内嵌视图**
  - 新增 `GRAFANA_UPSTREAM_URL` 配置与原生零依赖 `/grafana/` 反向代理（自动处理 `X-Frame-Options: SAMEORIGIN`）。
  - 监控与告警中心接入真实 `<iframe>` 内嵌 Grafana 大屏，支持浅/深色主题联动、时间范围切换（15m / 1h / 6h / 24h）、刷新与新窗口打开。
- **监控与告警增强**
  - 新增 `GET /api/monitoring/targets`：展示 Prometheus 采集目标与抓取耗时。
  - 新增 `GET /api/monitoring/probes`：展示 `blackbox_exporter` 拨测状态、响应延迟与 SSL 证书剩余天数。
  - 新增 `GET/POST/DELETE /api/monitoring/silences`：直接在控制台创建/移除 Alertmanager 静默窗口（带审计留痕）。
- **日志与根因中心增强**
  - 顶部新增 4 张日志摘要统计卡（检索总数、ERROR 数、WARN & HTTP 4xx-5xx、扫描器命中）。
  - 支持日志级别筛选（全部 / ERROR / WARN / INFO）与彩色高亮行；一键将真实日志片段带入 AI 对话工作台。
- **AI 对话工作台增强**
  - 新增 4 个高频运维快捷提问 Chip 与会话删除接口（`DELETE /api/ai/sessions/:id`）。
  - 每条 AI 回复展示运行模式徽章（`在线 LLM` / `离线规则引擎`）。
- **资产与执行中心增强**
  - 新增 Playbook 执行输出终端框与 **标准 Docker Compose 模板库**（Nginx / Redis / Uptime Kuma，一键复制）。
- **安全与系统设置补全**
  - 前端完整接入 **API Key 管理**（创建、一次性展示明文、吊销，仅存 SHA-256 哈希）与 **用户 / RBAC 角色管理**。

### 变更（Changed）
- `monitoring/docker-compose.monitoring.yml`：监控栈容器名统一使用 `auraops-*` 前缀以避免与原有 `aura-*` 容器冲突，并固定复用 `prom/prometheus:v2.55.1`、`prom/node-exporter:v1.8.2`、`grafana/grafana:11.3.0` 以节省磁盘。
- `package.json` 版本号升级至 `1.1.0`。

### 修复（Fixed）
- 修复监控与告警中心在无活跃告警时表格完全空白的问题，改为展示清晰的状态提示与数据源标识。

### 验证
- 本地：`npm run check` 通过、`npm test` 7/7 全部通过。
- 线上（`10.0.0.112:3080`）：`GET /api/overview`（`prometheus-live`）、`GET /api/monitoring/silences`（`alertmanager-live`）、`GET /api/logs`（`loki-live`）及 `/grafana/api/health` 均验证通过。

---

## [1.0.0] - 2026-12-31

### 新增（Added）
- 独立仓库初始化与母子品牌视觉体系（**光环节点 AURA NODE** + **光环智维 AuraOps** 子商标 SVG）。
- 零外部 npm 运行时依赖控制面（Node.js 22+ 原生 ESM + `node:sqlite` WAL + `BaseRepository` 抽象）。
- `scrypt` 密码哈希、会话与 API Key `SHA-256` 哈希存储、后端强制 RBAC（`admin` / `ops` / `editor` / `viewer`）、无硬编码明文默认密码。
- AI 运维大脑：OpenAI 兼容多轮 Tool Calling + 零依赖离线 SRE 规则引擎兜底 + 每日 Token 80% 预警 / 100% 自动熔断 + 4 场景提示词优化器。
- Dockerfile、`docker-compose.yml`、`monitoring/docker-compose.monitoring.yml`、Ansible 示例与基础文档。
