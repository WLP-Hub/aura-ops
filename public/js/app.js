import { renderSafeMarkdown } from './markdown.js';

let currentUser = null;
let currentSessionId = null;
let currentGrafanaBase = '/grafana';
let lastLogLines = [];
let toastTimer = null;

const COMPOSE_TEMPLATES = [
  {
    name: 'Nginx 反向代理',
    desc: '轻量化边缘网关与 TLS 终结模板',
    yaml: `services:\n  nginx:\n    image: nginx:alpine\n    restart: unless-stopped\n    ports:\n      - "80:80"\n      - "443:443"\n    volumes:\n      - ./nginx.conf:/etc/nginx/nginx.conf:ro`,
  },
  {
    name: 'Redis 缓存',
    desc: '内网会话/队列高速缓存（AOF 持久化）',
    yaml: `services:\n  redis:\n    image: redis:7-alpine\n    restart: unless-stopped\n    command: ["redis-server", "--appendonly", "yes"]\n    volumes:\n      - redis_data:/data\nvolumes:\n  redis_data:`,
  },
  {
    name: 'Uptime Kuma',
    desc: '极简拨测与对外状态页（MIT）',
    yaml: `services:\n  uptime-kuma:\n    image: louislam/uptime-kuma:1\n    restart: unless-stopped\n    ports:\n      - "3002:3001"\n    volumes:\n      - kuma_data:/app/data\nvolumes:\n  kuma_data:`,
  },
];

function toast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
}

function escapeHtml(s) {
  return String(s ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}

async function api(url, options = {}) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options,
  });
  if (res.status === 401 && !url.includes('/api/auth/')) {
    location.href = '/login.html';
    throw new Error('未登录');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

function updateGrafanaFrame() {
  const frame = document.getElementById('grafanaFrame');
  if (!frame) return;
  const theme = document.documentElement.getAttribute('data-theme') || 'dark';
  const from = document.getElementById('grafanaRange')?.value || 'now-1h';
  const src = `${currentGrafanaBase}/?orgId=1&theme=${encodeURIComponent(theme)}&from=${encodeURIComponent(from)}&to=now`;
  frame.src = src;
  const link = document.getElementById('openGrafanaLink');
  if (link) link.href = src;
}

function setTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  document.getElementById('themeBtn').textContent = theme === 'dark' ? '☀ 浅色' : '☾ 深色';
  document.getElementById('sidebarParentLockup').src =
    theme === 'dark' ? '/brand/logo-lockup-dark.svg' : '/brand/logo-lockup-light.svg';
  if (document.getElementById('page-monitoring')?.classList.contains('active')) {
    updateGrafanaFrame();
  }
}

function switchPage(pageId, crumb) {
  document.querySelectorAll('.page').forEach((p) => p.classList.remove('active'));
  document.getElementById(`page-${pageId}`)?.classList.add('active');
  document.getElementById('breadcrumb').textContent = crumb || pageId;
  document.querySelectorAll('.nav-item').forEach((b) => b.classList.toggle('active', b.dataset.page === pageId));
  if (pageId === 'overview') loadOverview();
  if (pageId === 'ai') loadSessions();
  if (pageId === 'monitoring') loadMonitoring();
  if (pageId === 'logs') loadLogs();
  if (pageId === 'assets') loadAssets();
  if (pageId === 'settings') loadSettings();
}

function renderHealthRing(score = 100) {
  const svg = document.getElementById('healthRing');
  if (!svg) return;
  const r = 30;
  const circ = 2 * Math.PI * r;
  const offset = circ * (1 - Math.max(0, Math.min(100, score)) / 100);
  const color = score >= 85 ? '#10b981' : score >= 60 ? '#f59e0b' : '#ef4444';
  svg.innerHTML = `
    <circle cx="40" cy="40" r="${r}" fill="none" stroke="rgba(148,163,184,0.2)" stroke-width="7" />
    <circle cx="40" cy="40" r="${r}" fill="none" stroke="${color}" stroke-width="7" stroke-linecap="round"
      stroke-dasharray="${circ.toFixed(1)}" stroke-dashoffset="${offset.toFixed(1)}" transform="rotate(-90 40 40)" />
    <text x="40" y="45" text-anchor="middle" fill="currentColor" font-size="18" font-weight="700" font-family="ui-monospace,monospace">${score}</text>
  `;
}

function renderTrendChart(cpuSeries = [], memSeries = []) {
  const box = document.getElementById('trendChart');
  if (!box) return;
  if (!cpuSeries.length && !memSeries.length) {
    box.innerHTML = '<span class="card-meta">Prometheus 正在积累时间序列数据，稍后自动绘制曲线</span>';
    return;
  }
  const w = 640;
  const h = 150;
  const pad = 12;
  const toPath = (arr) => {
    if (!arr.length) return '';
    return arr.map((pt, i) => {
      const x = pad + (i / Math.max(1, arr.length - 1)) * (w - pad * 2);
      const y = h - pad - (Math.min(100, Math.max(0, pt.value)) / 100) * (h - pad * 2);
      return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
    }).join(' ');
  };
  box.innerHTML = `
    <svg viewBox="0 0 ${w} ${h}" style="width:100%;height:100%;">
      <line x1="${pad}" y1="${h / 2}" x2="${w - pad}" y2="${h / 2}" stroke="rgba(148,163,184,0.18)" stroke-dasharray="4 4" />
      <line x1="${pad}" y1="${pad}" x2="${w - pad}" y2="${pad}" stroke="rgba(148,163,184,0.14)" />
      <line x1="${pad}" y1="${h - pad}" x2="${w - pad}" y2="${h - pad}" stroke="rgba(148,163,184,0.14)" />
      <path d="${toPath(memSeries)}" fill="none" stroke="#816cf8" stroke-width="2.5" stroke-linejoin="round" />
      <path d="${toPath(cpuSeries)}" fill="none" stroke="#10d6f2" stroke-width="2.5" stroke-linejoin="round" />
    </svg>
  `;
}

async function loadOverview() {
  try {
    const data = await api('/api/overview');
    const s = data.signals;
    const isLive = s.source === 'prometheus-live';
    const liveBadge = document.getElementById('liveSourceBadge');
    liveBadge.textContent = isLive ? '● 实时数据' : '● 演示样本';
    liveBadge.className = `badge ${isLive ? 'badge-ok' : 'badge-warn'}`;

    const score = s.healthScore ?? 95;
    renderHealthRing(score);
    document.getElementById('heroHeadline').textContent = score >= 85 ? `集群健康评分 ${score} · 运行良好` : `集群健康评分 ${score} · 需关注`;
    document.getElementById('heroSub').textContent = `数据源：${s.source} · 活跃告警 ${data.alertsCount} 条 · 采集目标 ${data.targets?.length || 0} 个`;
    document.getElementById('signalSourceNote').textContent = s.note || `实时连通 ${s.source}`;

    document.getElementById('kpiGrid').innerHTML = `
      <div class="card"><div class="card-meta">拨测延迟 (Latency)</div><div class="kpi-value">${s.latency.p50} <span style="font-size:13px;">ms</span></div><div class="kpi-sub mono">p50:${s.latency.p50} p95:${s.latency.p95} p99:${s.latency.p99}</div></div>
      <div class="card"><div class="card-meta">${s.traffic.label || 'Traffic 流量'}</div><div class="kpi-value">${s.traffic.rps}</div><div class="kpi-sub"><span class="badge badge-ok">${s.traffic.delta}</span></div></div>
      <div class="card"><div class="card-meta">Errors 异常率</div><div class="kpi-value">${s.errors.ratePercent}%</div><div class="kpi-sub"><span class="badge ${s.errors.ratePercent > 0 ? 'badge-warn' : 'badge-ok'}">离线节点: ${s.errors.downTargets ?? 0}</span></div></div>
      <div class="card"><div class="card-meta">Saturation 饱和度</div><div class="kpi-value">${s.saturation.memPercent}%</div><div class="kpi-sub mono">CPU:${s.saturation.cpuPercent}% 磁盘:${s.saturation.diskPercent}% Load:${s.saturation.load1 ?? '-'}</div></div>
    `;

    renderTrendChart(s.series?.cpu || [], s.series?.mem || []);

    document.getElementById('componentsBody').innerHTML = data.components.map((c) => {
      const cls = c.status === 'healthy' || c.status === 'embedded' ? 'badge-ok' : 'badge-warn';
      return `<tr><td>${c.name}</td><td class="mono">${c.repo}</td><td>${c.license}</td><td><span class="badge ${cls}">${c.status}</span></td><td class="col-actions"><button class="btn btn-sm" onclick="window.open('${c.url}','_blank')">打开</button></td></tr>`;
    }).join('');

    const t = data.tokenStatus;
    document.getElementById('tokenSummaryVal').textContent = `${t.total} / ${t.limit}`;
    document.getElementById('tokenPctBadge').textContent = `${t.percent}%`;
    document.getElementById('tokenBar').style.width = `${t.percent}%`;
    document.getElementById('tokenModuleList').innerHTML = t.byModule?.length
      ? t.byModule.map((m) => `<div style="display:flex;justify-content:space-between;"><span>${escapeHtml(m.module)}</span><span class="mono">${m.total}</span></div>`).join('')
      : '<div>今日尚无在线 LLM Token 消耗（离线引擎 0 消耗）。</div>';

    currentGrafanaBase = data.grafanaEmbedUrl || '/grafana';
  } catch (err) {
    toast(err.message);
  }
}

async function loadMonitoring() {
  updateGrafanaFrame();
  await Promise.all([loadAlerts(), loadTargetsAndProbes(), loadSilences()]);
}

async function loadTargetsAndProbes() {
  const [tData, pData] = await Promise.all([api('/api/monitoring/targets'), api('/api/monitoring/probes')]);
  document.getElementById('targetsMeta').textContent = `${tData.targets.length} 个目标`;
  document.getElementById('targetsBody').innerHTML = tData.targets.length
    ? tData.targets.map((t) =>
        `<tr><td class="mono">${escapeHtml(t.job)}</td><td class="mono">${escapeHtml(t.instance)}</td><td class="mono">${t.scrapeDurationMs}ms</td><td class="col-actions"><span class="badge ${t.health === 'up' ? 'badge-ok' : 'badge-err'}">${t.health}</span></td></tr>`
      ).join('')
    : '<tr><td colspan="4" style="text-align:center;color:var(--text-muted);">暂无采集目标</td></tr>';

  document.getElementById('probesMeta').textContent = `${pData.probes.length} 个探针`;
  document.getElementById('probesBody').innerHTML = pData.probes.length
    ? pData.probes.map((p) =>
        `<tr><td class="mono">${escapeHtml(p.instance)}</td><td class="mono">${p.durationMs}ms</td><td class="mono">${p.sslDays !== null ? p.sslDays + ' 天' : 'HTTP'}</td><td class="col-actions"><span class="badge ${p.success ? 'badge-ok' : 'badge-err'}">${p.success ? 'OK' : 'FAIL'}</span></td></tr>`
      ).join('')
    : '<tr><td colspan="4" style="text-align:center;color:var(--text-muted);">暂无拨测指标</td></tr>';
}

async function loadAlerts() {
  const data = await api('/api/monitoring/alerts');
  const tbody = document.getElementById('alertsBody');
  if (!data.alerts || data.alerts.length === 0) {
    tbody.innerHTML = `<tr><td colspan="4" style="text-align:center;color:var(--text-muted);padding:18px;">当前无活跃告警（数据源：${escapeHtml(data.source)}）</td></tr>`;
    return;
  }
  tbody.innerHTML = data.alerts.map((a) =>
    `<tr><td class="mono">${escapeHtml(a.name || a.labels?.alertname || '-')}</td><td>${escapeHtml(a.severity || a.labels?.severity || '-')}</td><td><span class="badge badge-warn">${escapeHtml(a.state || a.status?.state || 'active')}</span></td><td>${escapeHtml(a.summary || a.annotations?.summary || '-')}</td></tr>`
  ).join('');
}

async function loadSilences() {
  const data = await api('/api/monitoring/silences');
  const tbody = document.getElementById('silencesBody');
  if (!data.silences.length) {
    tbody.innerHTML = '<tr><td colspan="3" style="text-align:center;color:var(--text-muted);">暂无静默窗口</td></tr>';
    return;
  }
  tbody.innerHTML = data.silences.map((s) => {
    const matcher = (s.matchers || []).map((m) => `${m.name}=${m.value}`).join(', ');
    return `<tr><td class="mono">${escapeHtml(matcher)}</td><td class="mono">${escapeHtml((s.endsAt || '').slice(0, 19).replace('T', ' '))}</td><td class="col-actions"><button class="btn btn-sm" data-del-silence="${escapeHtml(s.id)}">移除</button></td></tr>`;
  }).join('');
  tbody.querySelectorAll('[data-del-silence]').forEach((btn) => {
    btn.onclick = async () => {
      try {
        await api(`/api/monitoring/silences/${btn.dataset.delSilence}`, { method: 'DELETE' });
        toast('静默窗口已移除');
        loadSilences();
      } catch (err) { toast(err.message); }
    };
  });
}

async function loadSessions() {
  const { sessions } = await api('/api/ai/sessions');
  const list = document.getElementById('sessionList');
  if (!sessions.length) {
    list.innerHTML = '<div class="card-meta">暂无会话，点击快捷问题或直接提问</div>';
    document.getElementById('chatMessages').innerHTML = '';
    return;
  }
  if (!currentSessionId || !sessions.some((s) => s.id === currentSessionId)) currentSessionId = sessions[0].id;
  list.innerHTML = sessions.map((s) =>
    `<div class="session-row"><button class="session-item ${s.id === currentSessionId ? 'active' : ''}" data-sid="${s.id}">${escapeHtml(s.title)}</button><button class="session-del" title="删除会话" data-del-sid="${s.id}">×</button></div>`
  ).join('');
  list.querySelectorAll('.session-item').forEach((btn) => {
    btn.onclick = () => { currentSessionId = btn.dataset.sid; loadSessions(); };
  });
  list.querySelectorAll('[data-del-sid]').forEach((btn) => {
    btn.onclick = async () => {
      await api(`/api/ai/sessions/${btn.dataset.delSid}`, { method: 'DELETE' });
      if (currentSessionId === btn.dataset.delSid) currentSessionId = null;
      loadSessions();
    };
  });
  const { messages } = await api(`/api/ai/sessions/${currentSessionId}/messages`);
  const box = document.getElementById('chatMessages');
  box.innerHTML = messages.map((m) => {
    if (m.role === 'user') return `<div class="msg msg-user">${escapeHtml(m.content)}</div>`;
    const ac = m.meta?.actionCard;
    const modeLabel = m.meta?.mode === 'online-llm' ? '在线 LLM' : '离线规则引擎';
    return `<div class="msg msg-ai">
      <div style="margin-bottom:6px;display:flex;gap:8px;align-items:center;"><span class="badge badge-info">${modeLabel}</span></div>
      <div class="md-scroll">${renderSafeMarkdown(m.content)}</div>
      ${ac ? `<div class="action-card"><div><strong>⚠ ${escapeHtml(ac.title)}</strong><div class="card-meta mono">${escapeHtml(ac.command)}</div></div><button class="btn btn-primary btn-sm" data-run-card="${escapeHtml(ac.playbook)}">去执行中心确认</button></div>` : ''}
    </div>`;
  }).join('');
  box.querySelectorAll('[data-run-card]').forEach((b) => {
    b.onclick = () => switchPage('assets', '资产与执行 / 清单 · Playbook · 模板');
  });
  box.scrollTop = box.scrollHeight;
}

async function sendChat(overridePrompt) {
  const input = document.getElementById('chatInput');
  const prompt = (overridePrompt ?? input.value).trim();
  if (!prompt) return;
  if (!overridePrompt) input.value = '';
  try {
    const res = await api('/api/ai/chat', {
      method: 'POST',
      body: JSON.stringify({ sessionId: currentSessionId, prompt }),
    });
    currentSessionId = res.sessionId;
    await loadSessions();
  } catch (err) { toast(err.message); }
}

async function loadLogs() {
  const q = document.getElementById('logQuery').value;
  const level = document.getElementById('logLevelFilter').value;
  const data = await api(`/api/logs?query=${encodeURIComponent(q)}`);
  const st = data.stats || { total: data.lines.length, errors: 0, warns: 0, httpAnomalies: 0, scannerHits: data.scanners.length };
  document.getElementById('logStatsGrid').innerHTML = `
    <div class="card"><div class="card-meta">检索日志数</div><div class="kpi-value">${st.total}</div><div class="card-meta">${escapeHtml(data.source)}</div></div>
    <div class="card"><div class="card-meta">ERROR / 严重异常</div><div class="kpi-value" style="color:var(--status-err);">${st.errors}</div></div>
    <div class="card"><div class="card-meta">WARN / HTTP 4xx-5xx</div><div class="kpi-value" style="color:var(--status-warn);">${st.warns} / ${st.httpAnomalies}</div></div>
    <div class="card"><div class="card-meta">扫描器特征命中</div><div class="kpi-value" style="color:var(--aura-cyan);">${st.scannerHits}</div></div>
  `;

  const scanOnly = document.getElementById('scanOnlyChk').checked;
  let lines = scanOnly ? data.scanners.map((s) => `[${s.pattern}] ${s.line}`) : data.lines;
  if (level !== 'all') {
    const re = level === 'error' ? /\b(error|err|fatal|critical|failed|panic)\b/i : level === 'warn' ? /\b(warn|warning)\b/i : /\binfo\b/i;
    lines = lines.filter((l) => re.test(l));
  }
  lastLogLines = lines.slice(0, 12);

  const box = document.getElementById('logOutput');
  box.innerHTML = lines.length
    ? lines.map((l) => {
        const cls = /\b(error|err|fatal|critical|failed)\b/i.test(l) ? 'log-line-err' : /\b(warn|warning)\b/i.test(l) ? 'log-line-warn' : 'log-line-info';
        return `<div class="${cls}">${escapeHtml(l)}</div>`;
      }).join('')
    : '<span class="card-meta">（当前筛选条件下无匹配日志）</span>';
}

async function loadAssets() {
  const data = await api('/api/assets');
  document.getElementById('playbookSelect').innerHTML = data.playbooks.map((p) => `<option value="${escapeHtml(p)}">${escapeHtml(p)}</option>`).join('');
  document.getElementById('inventoryPreview').textContent = data.inventoryPreview || '（未找到 inventory.yml）';
  document.getElementById('runsBody').innerHTML = data.runs.length
    ? data.runs.map((r) =>
        `<tr><td class="mono">${escapeHtml(r.created_at.slice(0, 19).replace('T', ' '))}</td><td class="mono">${escapeHtml(r.playbook)}</td><td class="mono">${escapeHtml(r.target_limit)}</td><td>${r.dry_run ? 'dry-run' : 'execute'}</td><td>${escapeHtml(r.actor)}</td><td class="col-actions"><span class="badge badge-info">${escapeHtml(r.status)}</span></td></tr>`
      ).join('')
    : '<tr><td colspan="6" style="text-align:center;color:var(--text-muted);">暂无执行记录</td></tr>';

  const grid = document.getElementById('templateGrid');
  grid.innerHTML = COMPOSE_TEMPLATES.map((tpl, idx) =>
    `<div class="template-card"><strong>${escapeHtml(tpl.name)}</strong><span class="card-meta">${escapeHtml(tpl.desc)}</span><button class="btn btn-sm" data-copy-tpl="${idx}">复制 Compose YAML</button></div>`
  ).join('');
  grid.querySelectorAll('[data-copy-tpl]').forEach((b) => {
    b.onclick = async () => {
      const yaml = COMPOSE_TEMPLATES[Number(b.dataset.copyTpl)].yaml;
      await navigator.clipboard.writeText(yaml).catch(() => {});
      toast('已复制模板 YAML 到剪贴板');
    };
  });
}

async function loadSettings() {
  const llm = await api('/api/settings/llm');
  document.getElementById('llmBaseUrl').value = llm.baseUrl;
  document.getElementById('llmModel').value = llm.model;
  document.getElementById('llmLimit').value = llm.dailyTokenLimit;
  document.getElementById('llmWebhook').value = llm.alertWebhookUrl;

  try {
    const keysData = await api('/api/settings/api-keys');
    const kb = document.getElementById('apiKeysBody');
    kb.innerHTML = keysData.apiKeys.length
      ? keysData.apiKeys.map((k) =>
          `<tr><td>${escapeHtml(k.name)}</td><td class="mono">${escapeHtml(k.key_prefix)}...</td><td>${escapeHtml(k.role)}</td><td class="col-actions">${k.revoked ? '<span class="badge badge-err">已吊销</span>' : `<button class="btn btn-sm" data-revoke-key="${escapeHtml(k.id)}">吊销</button>`}</td></tr>`
        ).join('')
      : '<tr><td colspan="4" style="text-align:center;color:var(--text-muted);">暂无 API Key</td></tr>';
    kb.querySelectorAll('[data-revoke-key]').forEach((btn) => {
      btn.onclick = async () => {
        try {
          await api(`/api/settings/api-keys/${btn.dataset.revokeKey}`, { method: 'DELETE' });
          toast('API Key 已吊销');
          loadSettings();
        } catch (err) { toast(err.message); }
      };
    });
  } catch { /* 非 admin/ops 忽略 */ }

  try {
    const usersData = await api('/api/settings/users');
    document.getElementById('usersBody').innerHTML = usersData.users.map((u) =>
      `<tr><td class="mono">${escapeHtml(u.username)}</td><td>${escapeHtml(u.display_name)}</td><td><span class="badge badge-info">${escapeHtml(u.role)}</span></td><td class="mono">${escapeHtml((u.created_at || '').slice(0, 10))}</td></tr>`
    ).join('');
  } catch {
    document.getElementById('usersBody').innerHTML = '<tr><td colspan="4" class="card-meta" style="text-align:center;">仅 admin 可查看用户列表</td></tr>';
  }

  const audit = await api('/api/audit?limit=30');
  document.getElementById('auditBody').innerHTML = audit.logs.map((l) =>
    `<tr><td class="mono">${escapeHtml(l.created_at.slice(11, 19))}</td><td>${escapeHtml(l.actor)}</td><td class="mono">${escapeHtml(l.action)}</td><td class="col-actions"><span class="badge badge-ok">${escapeHtml(l.status)}</span></td></tr>`
  ).join('');
}

function bindEvents() {
  document.getElementById('collapseBtn').onclick = () => document.getElementById('sidebar').classList.toggle('collapsed');
  document.getElementById('themeBtn').onclick = () => setTheme(document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark');
  document.getElementById('logoutBtn').onclick = async () => {
    await api('/api/auth/logout', { method: 'POST' });
    location.href = '/login.html';
  };
  document.querySelectorAll('[data-toggle-group]').forEach((b) => {
    b.onclick = () => b.parentElement.classList.toggle('open');
  });
  document.querySelectorAll('.nav-item').forEach((b) => {
    b.onclick = () => switchPage(b.dataset.page, b.dataset.crumb);
  });
  document.querySelectorAll('[data-jump]').forEach((b) => {
    b.onclick = () => switchPage(b.dataset.jump);
  });
  document.getElementById('heroAiBtn').onclick = () => {
    switchPage('ai', '智能运维 / AI 对话工作台');
    sendChat('请结合四大黄金信号与 USE 方法给出当前集群巡检建议');
  };
  document.getElementById('refreshOverviewBtn').onclick = loadOverview;
  document.querySelectorAll('[data-quick-prompt]').forEach((b) => {
    b.onclick = () => sendChat(b.dataset.quickPrompt);
  });
  document.getElementById('newSessionBtn').onclick = async () => {
    const { session } = await api('/api/ai/sessions', { method: 'POST', body: JSON.stringify({ title: '新排查会话' }) });
    currentSessionId = session.id;
    loadSessions();
  };
  document.getElementById('sendChatBtn').onclick = () => sendChat();
  document.getElementById('chatInput').onkeydown = (e) => { if (e.key === 'Enter') sendChat(); };
  document.getElementById('optRunBtn').onclick = async () => {
    try {
      const res = await api('/api/ai/prompt-optimize', {
        method: 'POST',
        body: JSON.stringify({ prompt: document.getElementById('optInput').value, scenario: document.getElementById('optScenario').value }),
      });
      document.getElementById('optOutput').innerHTML = renderSafeMarkdown(res.optimized);
    } catch (err) { toast(err.message); }
  };
  document.getElementById('refreshAlertsBtn').onclick = loadAlerts;
  document.getElementById('refreshGrafanaBtn').onclick = updateGrafanaFrame;
  document.getElementById('grafanaRange').onchange = updateGrafanaFrame;
  document.getElementById('createSilenceBtn').onclick = async () => {
    try {
      const alertname = document.getElementById('silenceAlertName').value.trim();
      if (!alertname) return toast('请输入 alertname');
      await api('/api/monitoring/silences', {
        method: 'POST',
        body: JSON.stringify({ alertname, hours: Number(document.getElementById('silenceHours').value) || 2 }),
      });
      document.getElementById('silenceAlertName').value = '';
      toast('静默窗口已创建');
      loadSilences();
    } catch (err) { toast(err.message); }
  };
  document.getElementById('queryLogsBtn').onclick = loadLogs;
  document.getElementById('logLevelFilter').onchange = loadLogs;
  document.getElementById('scanOnlyChk').onchange = loadLogs;
  document.getElementById('logAiBtn').onclick = () => {
    switchPage('ai', '智能运维 / AI 对话工作台');
    const snippet = lastLogLines.slice(0, 6).join('\n');
    sendChat(`请帮我分析以下真实日志中的异常：\n${snippet || '无日志片段'}`);
  };
  document.getElementById('runPlaybookBtn').onclick = async () => {
    try {
      const res = await api('/api/assets/run', {
        method: 'POST',
        body: JSON.stringify({
          playbook: document.getElementById('playbookSelect').value,
          targetLimit: document.getElementById('limitInput').value,
          dryRun: document.getElementById('dryRunChk').checked,
          confirmed: document.getElementById('confirmExecChk').checked,
        }),
      });
      document.getElementById('runOutputBox').textContent = res.run.output || '(无输出)';
      toast(`已执行：${res.run.status}`);
      loadAssets();
    } catch (err) { toast(err.message); }
  };
  document.getElementById('saveLlmBtn').onclick = async () => {
    try {
      await api('/api/settings/llm', {
        method: 'POST',
        body: JSON.stringify({
          baseUrl: document.getElementById('llmBaseUrl').value,
          model: document.getElementById('llmModel').value,
          apiKey: document.getElementById('llmApiKey').value,
          dailyTokenLimit: Number(document.getElementById('llmLimit').value),
          alertWebhookUrl: document.getElementById('llmWebhook').value,
        }),
      });
      document.getElementById('llmApiKey').value = '';
      toast('网关配置已保存');
    } catch (err) { toast(err.message); }
  };
  document.getElementById('createKeyBtn').onclick = async () => {
    try {
      const name = document.getElementById('newKeyName').value.trim();
      if (!name) return toast('请输入 Key 名称');
      const res = await api('/api/settings/api-keys', {
        method: 'POST',
        body: JSON.stringify({ name, role: document.getElementById('newKeyRole').value }),
      });
      document.getElementById('newKeyName').value = '';
      document.getElementById('secretOnceBox').innerHTML = `<div class="secret-banner">新 API Key（仅展示一次，请立即复制）：${escapeHtml(res.secretOnce)}</div>`;
      loadSettings();
    } catch (err) { toast(err.message); }
  };
  document.getElementById('createUserBtn').onclick = async () => {
    try {
      const username = document.getElementById('newUserName').value.trim();
      const password = document.getElementById('newUserPwd').value;
      if (!username || password.length < 8) return toast('请输入用户名与至少 8 位密码');
      await api('/api/settings/users', {
        method: 'POST',
        body: JSON.stringify({ username, password, role: document.getElementById('newUserRole').value }),
      });
      document.getElementById('newUserName').value = '';
      document.getElementById('newUserPwd').value = '';
      toast(`已添加用户 ${username}`);
      loadSettings();
    } catch (err) { toast(err.message); }
  };
  document.getElementById('backupBtn').onclick = async () => {
    const res = await api('/api/backup/trigger', { method: 'POST' });
    toast(res.message);
    loadSettings();
  };
}

async function init() {
  bindEvents();
  try {
    const { user } = await api('/api/auth/me');
    currentUser = user;
    document.getElementById('userBadge').textContent = `${user.username} (${user.role})`;
    await loadOverview();
  } catch {
    location.href = '/login.html';
  }
}

init();
