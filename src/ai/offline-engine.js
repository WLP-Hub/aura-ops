/**
 * 零依赖离线 SRE 规则引擎兜底
 * 融合：Google SRE 四大黄金信号 + USE 方法 + HTTP 状态码异常字典 + Docker 退出码知识库
 */

const HTTP_DICTIONARY = {
  400: { label: 'Bad Request', hint: '请求语法错误或疑似路径穿越/畸形扫描请求，建议核对 Nginx access.log 与 WAF 规则。' },
  401: { label: 'Unauthorized', hint: '鉴权失败或 Token 过期，检查会话 TTL、API Key 是否已吊销。' },
  403: { label: 'Forbidden', hint: '权限拒绝或命中扫描器黑名单（如 /.env、/.git 探测），可结合 Loki 核查源 IP 频次。' },
  404: { label: 'Not Found', hint: '路由不存在或静态资源缺失，若短时间大量出现需排查扫描行为。' },
  429: { label: 'Too Many Requests', hint: '触发限流阈值，检查上游并发配额或恶意突发流量。' },
  500: { label: 'Internal Server Error', hint: '应用未捕获异常，优先查阅 Loki 最近 15 分钟 ERROR 堆栈。' },
  502: { label: 'Bad Gateway', hint: '上游服务未响应或连接池提前关闭（upstream prematurely closed），排查 OOM / 重启 / 端口状态。' },
  503: { label: 'Service Unavailable', hint: '服务过载或维护模式，检查副本数、CPU/内存饱和度与健康检查探针。' },
  504: { label: 'Gateway Timeout', hint: '上游处理超时，结合 p95/p99 延迟定位慢 SQL、阻塞 I/O 或下游依赖超时。' },
};

const DOCKER_EXIT_CODES = {
  0: { label: 'Normal Exit', hint: '进程正常退出（若为常驻服务，检查启动命令是否误用前台立即退出脚本）。' },
  1: { label: 'General Error', hint: '应用通用错误，执行 `docker logs --tail=100` 查看启动异常。' },
  125: { label: 'Docker Run Error', hint: 'Docker 参数、挂载路径或端口冲突错误。' },
  126: { label: 'Permission Denied', hint: '入口脚本无执行权限，检查 `chmod +x` 与用户权限。' },
  127: { label: 'Command Not Found', hint: '镜像内缺少目标命令或 PATH 配置错误。' },
  137: { label: 'SIGKILL / OOMKilled', hint: '常因内存超限被 OOM Killer 强杀（或手动 kill -9）。检查 `docker inspect` 的 `OOMKilled` 字段与 cgroup 限额。' },
  139: { label: 'SIGSEGV', hint: '段错误（内存越界/原生扩展崩溃），排查依赖版本与宿主机内核兼容性。' },
  143: { label: 'SIGTERM', hint: '收到优雅停止信号，通常为滚动发布或手动 stop/restart 触发。' },
};

const SCANNER_PATTERNS = [
  { name: '.env 敏感文件探测', regex: /\/\.env\b/i },
  { name: '.git 仓库泄露探测', regex: /\/\.git\b/i },
  { name: '路径穿越攻击', regex: /\.\.\/|\.\.%2f/i },
  { name: 'WordPress 后台扫描', regex: /wp-login\.php|xmlrpc\.php/i },
  { name: 'PHP/Shell 探针扫描', regex: /phpmyadmin|eval\(|cmd\.jsp/i },
];

export function detectScannerPatterns(lines = []) {
  const hits = [];
  for (const line of lines) {
    for (const p of SCANNER_PATTERNS) {
      if (p.regex.test(line)) {
        hits.push({ pattern: p.name, line: line.slice(0, 220) });
      }
    }
  }
  return hits;
}

export function diagnoseOffline(prompt, context = {}) {
  const text = String(prompt || '');
  const sections = ['### 离线 SRE 规则引擎诊断（零依赖兜底模式）'];
  const findings = [];
  let suggestedAction = null;

  // 1. HTTP 状态码字典匹配
  const httpMatches = [...text.matchAll(/\b(400|401|403|404|429|500|502|503|504)\b/g)];
  const uniqueHttp = [...new Set(httpMatches.map((m) => Number(m[1])))];
  if (uniqueHttp.length > 0) {
    findings.push('**HTTP 异常字典命中：**');
    for (const code of uniqueHttp) {
      const info = HTTP_DICTIONARY[code];
      findings.push(`- \`HTTP ${code} (${info.label})\`：${info.hint}`);
    }
  }

  // 2. Docker 退出码知识库匹配
  const exitMatches = [...text.matchAll(/\b(125|126|127|137|139|143)\b/g)];
  const uniqueExit = [...new Set(exitMatches.map((m) => Number(m[1])))];
  if (uniqueExit.length > 0 || /oom|退出码|exit code/i.test(text)) {
    findings.push('**Docker 退出码知识库命中：**');
    for (const code of uniqueExit.length ? uniqueExit : [137]) {
      const info = DOCKER_EXIT_CODES[code];
      if (info) findings.push(`- \`Exit ${code} (${info.label})\`：${info.hint}`);
    }
    suggestedAction = {
      title: '干跑检查容器健康与重启配置',
      command: 'ansible-playbook ping-check.yml -i inventory.yml --check',
      playbook: 'ping-check.yml',
      dryRun: true,
      requiresConfirmation: true,
    };
  }

  // 3. Google SRE 四大黄金信号与 USE 方法建议
  if (/cpu|内存|mem|磁盘|disk|io|延迟|latency|慢|负载/i.test(text)) {
    findings.push('**Google SRE 四大黄金信号 + USE 方法排查清单：**');
    findings.push('- **Latency（延迟）**：对比 p50 / p95 / p99，若仅 p99 抬升优先查长尾慢请求与锁等待。');
    findings.push('- **Traffic（流量）**：确认 QPS 是否突发增长或存在爬虫/扫描器冲击。');
    findings.push('- **Errors（错误）**：区分 4xx 客户端异常与 5xx 服务端故障，核查 Alertmanager 与 Loki。');
    findings.push('- **Saturation（饱和度）**：按 USE 方法逐项检查 CPU / 内存 / 磁盘 I/O / 网卡的 **Utilization（使用率）、Saturation（饱和队列）、Errors（错误计数）**。');
  }

  // 4. SSL / 证书到期检查
  if (/ssl|tls|证书|cert/i.test(text)) {
    findings.push('**SSL/TLS 证书巡检建议：**');
    findings.push('- 通过 `blackbox_exporter` 的 `probe_ssl_earliest_cert_expiry` 指标统一监控到期天数。');
    findings.push('- 建议 `< 30 天` 触发 Warning，`< 14 天` 触发 Critical 告警。');
  }

  // 5. 若传了日志上下文，顺便做扫描器识别
  if (Array.isArray(context.logLines) && context.logLines.length > 0) {
    const scanHits = detectScannerPatterns(context.logLines);
    if (scanHits.length > 0) {
      findings.push(`**扫描器特征识别**：命中 ${scanHits.length} 条可疑请求（如 ${scanHits[0].pattern}）。`);
    }
  }

  if (findings.length === 0) {
    findings.push('- 当前未命中特定异常码，已按通用 SRE 排查顺序给出建议：');
    findings.push('  1. 查看 **总览驾驶舱** 四大黄金信号趋势；');
    findings.push('  2. 在 **监控与告警** 核对 Alertmanager 与 `blackbox_exporter` 状态；');
    findings.push('  3. 在 **日志与根因** 使用 LogQL 过滤最近 15 分钟 `error`；');
    findings.push('  4. 如需执行变更，先使用 `--check` 干跑验证。');
  }

  sections.push(findings.join('\n'));
  sections.push('\n> 💡 **提示**：当前回答由零依赖离线规则引擎生成（未消耗 LLM Token）。配置 `LLM_API_KEY` 后可自动升级为多轮 Tool Calling 智能诊断。');

  return {
    mode: 'offline-rule-engine',
    content: sections.join('\n\n'),
    toolCalls: [],
    actionCard: suggestedAction || {
      title: '执行只读主机连通性干跑检查',
      command: 'ansible-playbook ping-check.yml -i inventory.yml --check',
      playbook: 'ping-check.yml',
      dryRun: true,
      requiresConfirmation: true,
    },
    usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
  };
}
