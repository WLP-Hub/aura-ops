import path from 'node:path';

export function loadConfig(env = process.env) {
  return {
    port: Number(env.PORT || 3080),
    host: env.HOST || '0.0.0.0',
    nodeEnv: env.NODE_ENV || 'development',
    dbDriver: env.DB_DRIVER || 'sqlite',
    sqlitePath: path.resolve(env.SQLITE_PATH || './data/aura-ops.sqlite'),
    initAdminUser: (env.AURA_INIT_ADMIN_USER || 'admin').trim(),
    initAdminPassword: env.AURA_INIT_ADMIN_PASSWORD || '',
    sessionTtlHours: Math.max(1, Number(env.SESSION_TTL_HOURS || 24)),
    prometheusUrl: (env.PROMETHEUS_URL || 'http://127.0.0.1:9090').replace(/\/+$/, ''),
    lokiUrl: (env.LOKI_URL || 'http://127.0.0.1:3100').replace(/\/+$/, ''),
    alertmanagerUrl: (env.ALERTMANAGER_URL || 'http://127.0.0.1:9093').replace(/\/+$/, ''),
    grafanaEmbedUrl: (env.GRAFANA_EMBED_URL || '/grafana').replace(/\/+$/, ''),
    grafanaUpstreamUrl: (env.GRAFANA_UPSTREAM_URL || 'http://grafana:3000').replace(/\/+$/, ''),
    llmBaseUrl: (env.LLM_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, ''),
    llmApiKey: env.LLM_API_KEY || '',
    llmModel: env.LLM_MODEL || 'gpt-4o-mini',
    llmProvider: env.LLM_PROVIDER || 'openai-compatible',
    llmDailyTokenLimit: Math.max(1000, Number(env.LLM_DAILY_TOKEN_LIMIT || 200000)),
    llmAlertWebhookUrl: env.LLM_ALERT_WEBHOOK_URL || '',
    ansibleInventoryPath: path.resolve(env.ANSIBLE_INVENTORY_PATH || './ansible/inventory.example.yml'),
    ansiblePlaybooksDir: path.resolve(env.ANSIBLE_PLAYBOOKS_DIR || './ansible/playbooks'),
    ansibleDryRunDefault: env.ANSIBLE_DRY_RUN_DEFAULT !== 'false',
    s3Endpoint: env.S3_ENDPOINT || '',
    s3Bucket: env.S3_BUCKET || '',
    s3AccessKey: env.S3_ACCESS_KEY || '',
    s3SecretKey: env.S3_SECRET_KEY || '',
  };
}
