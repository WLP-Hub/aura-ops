# 光环智维 AuraOps

> **AURA NODE（光环节点）** 旗下企业级轻量 AI 运维平台。前期支持 **2~3 台内网虚拟机（Docker Compose）**，底层全面接入标准 GitHub 开源组件，平滑演进至 **K3s / Kubernetes + Argo CD**。

## 快速开始（本地开发 / 冒烟测试）

需要 **Node.js 22+**（零外部 npm 运行时依赖，原生使用 `node:sqlite` WAL 与 `node:test`）。

```bash
cp .env.example .env
# 在 .env 中设置 AURA_INIT_ADMIN_PASSWORD（至少 8 位，严禁硬编码默认弱密码）
npm run check
npm test
AURA_INIT_ADMIN_PASSWORD='YourStrongPassword!' npm start
```

访问 `http://127.0.0.1:3080`。

## 文档索引

- [更新日志（Changelog）](CHANGELOG.md)
- [系统架构与演进说明](docs/architecture.md)
- [Docker Compose 部署手册](docs/deployment.md)
- [日常运维、安全与故障排查](docs/operations.md)
