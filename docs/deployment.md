# Docker Compose 部署手册

## 1. 启动控制面

```bash
cp .env.example .env
# 编辑 .env，务必设置 AURA_INIT_ADMIN_PASSWORD
docker compose up -d --build
```

## 2. 启动开源可观测性栈（可选，按需拉起）

```bash
docker compose -f monitoring/docker-compose.monitoring.yml up -d
```

- Prometheus: `http://<host>:9090`
- Alertmanager: `http://<host>:9093`
- Grafana: `http://<host>:3000/grafana/`（已开启 `GF_SECURITY_ALLOW_EMBEDDING=true`）
- Loki: `http://<host>:3100`
- Blackbox Exporter: `http://<host>:9115`

建议在生产/内网网关层通过 Nginx 统一反代 `/grafana/` 与 AuraOps 控制面（`:3080`），并配置 TLS。
