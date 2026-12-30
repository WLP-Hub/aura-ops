import { renderSafeMarkdown } from './markdown.js';

let currentUser = null;
let currentSessionId = null;
let toastTimer = null;

function toast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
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

function setTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  document.getElementById('themeBtn').textContent = theme === 'dark' ? '☀ 浅色' : '☾ 深色';
  document.getElementById('sidebarParentLockup').src =
    theme === 'dark' ? '/brand/logo-lockup-dark.svg' : '/brand/logo-lockup-light.svg';
}

function switchPage(pageId, crumb) {
  document.querySelectorAll('.page').forEach((p) => p.classList.remove('active'));
  document.getElementById(`page-${pageId}`)?.classList.add('active');
  document.getElementById('breadcrumb').textContent = crumb || pageId;
  document.querySelectorAll('.nav-item').forEach((b) => {
    b.classList.toggle('active', b.dataset.page === pageId);
  });
  if (pageId === 'overview') loadOverview();
  if (pageId === 'ai') loadSessions();
  if (pageId === 'monitoring') loadAlerts();
  if (pageId === 'logs') loadLogs();
  if (pageId === 'assets') loadAssets();
  if (pageId === 'settings') loadSettings();
}

async function loadOverview() {
  try {
    const data = await api('/api/overview');
    const s = data.signals;
    document.getElementById('signalSourceNote').textContent = s.note || `数据源：${s.source}`;
    document.getElementById('kpiGrid').innerHTML = `
      <div class="card"><div class="card-meta">Latency 延迟</div><div class="kpi-value">${s.latency.p50} <span style="font-size:13px;">ms</span></div><div class="kpi-sub mono">p50:${s.latency.p50} p95:${s.latency.p95} p99:${s.latency.p99}</div></div>
      <div class="card"><div class="card-meta">Traffic 流量</div><div class="kpi-value">${s.traffic.rps} <span style="font-size:13px;">rps</span></div><div class="kpi-sub"><span class="badge badge-ok">${s.traffic.delta}</span></div></div>
      <div class="card"><div class="card-meta">Errors 错误率</div><div class="kpi-value">${s.errors.ratePercent}%</div><div class="kpi-sub"><span class="badge badge-warn">5xx: ${s.errors.count5xxPerMin}/min</span></div></div>
      <div class="card"><div class="card-meta">Saturation 饱和度</div><div class="kpi-value">${s.saturation.memPercent}%</div><div class="kpi-sub mono">CPU:${s.saturation.cpuPercent}% MEM:${s.saturation.memPercent}% DISK:${s.saturation.diskPercent}%</div></div>
    `;
    document.getElementById('componentsBody').innerHTML = data.components.map((c) => {
      const cls = c.status === 'healthy' || c.status === 'embedded' ? 'badge-ok' : 'badge-warn';
      return `<tr><td>${c.name}</td><td class="mono">${c.repo}</td><td>${c.license}</td><td><span class="badge ${cls}">${c.status}</span></td><td class="col-actions"><button class="btn btn-sm" onclick="window.open('${c.url}','_blank')">打开</button></td></tr>`;
    }).join('');
    const t = data.tokenStatus;
    document.getElementById('tokenSummaryVal').textContent = `${t.total} / ${t.limit}`;
    document.getElementById('tokenPctBadge').textContent = `${t.percent}%`;
    document.getElementById('tokenBar').style.width = `${t.percent}%`;
    document.getElementById('grafanaUrlLabel').textContent = data.grafanaEmbedUrl;
  } catch (err) {
    toast(err.message);
  }
}

async function loadSessions() {
  const { sessions } = await api('/api/ai/sessions');
  const list = document.getElementById('sessionList');
  if (!sessions.length) {
    list.innerHTML = '<div class="card-meta">暂无会话，点击上方新建或直接提问</div>';
    document.getElementById('chatMessages').innerHTML = '';
    return;
  }
  if (!currentSessionId) currentSessionId = sessions[0].id;
  list.innerHTML = sessions.map((s) =>
    `<button class="session-item ${s.id === currentSessionId ? 'active' : ''}" data-sid="${s.id}">${s.title}</button>`
  ).join('');
  list.querySelectorAll('.session-item').forEach((btn) => {
    btn.onclick = () => {
      currentSessionId = btn.dataset.sid;
      loadSessions();
    };
  });
  const { messages } = await api(`/api/ai/sessions/${currentSessionId}/messages`);
  const box = document.getElementById('chatMessages');
  box.innerHTML = messages.map((m) => {
    if (m.role === 'user') return `<div class="msg msg-user">${m.content.replace(/</g, '&lt;')}</div>`;
    const ac = m.meta?.actionCard;
    return `<div class="msg msg-ai">
      <div class="md-scroll">${renderSafeMarkdown(m.content)}</div>
      ${ac ? `<div class="action-card"><div><strong>⚠ ${ac.title}</strong><div class="card-meta mono">${ac.command}</div></div><button class="btn btn-primary btn-sm" data-run-card="${ac.playbook}">去执行中心确认</button></div>` : ''}
    </div>`;
  }).join('');
  box.querySelectorAll('[data-run-card]').forEach((b) => {
    b.onclick = () => switchPage('assets', '资产与执行 / Ansible 清单与编排');
  });
  box.scrollTop = box.scrollHeight;
}

async function sendChat() {
  const input = document.getElementById('chatInput');
  const prompt = input.value.trim();
  if (!prompt) return;
  input.value = '';
  try {
    const res = await api('/api/ai/chat', {
      method: 'POST',
      body: JSON.stringify({ sessionId: currentSessionId, prompt }),
    });
    currentSessionId = res.sessionId;
    await loadSessions();
  } catch (err) {
    toast(err.message);
  }
}

async function loadAlerts() {
  const data = await api('/api/monitoring/alerts');
  document.getElementById('alertsBody').innerHTML = data.alerts.map((a) =>
    `<tr><td class="mono">${a.name || a.labels?.alertname || '-'}</td><td>${a.severity || a.labels?.severity || '-'}</td><td><span class="badge badge-warn">${a.state || a.status?.state || 'active'}</span></td><td class="mono">${a.target || '-'}</td><td>${a.summary || a.annotations?.summary || '-'}</td></tr>`
  ).join('');
}

async function loadLogs() {
  const q = document.getElementById('logQuery').value;
  const data = await api(`/api/logs?query=${encodeURIComponent(q)}`);
  const scanOnly = document.getElementById('scanOnlyChk').checked;
  const lines = scanOnly ? data.scanners.map((s) => `[${s.pattern}] ${s.line}`) : data.lines;
  document.getElementById('logOutput').textContent = lines.length ? lines.join('\n') : '（无匹配日志）';
}

async function loadAssets() {
  const data = await api('/api/assets');
  document.getElementById('playbookSelect').innerHTML = data.playbooks.map((p) => `<option value="${p}">${p}</option>`).join('');
  document.getElementById('inventoryPreview').textContent = data.inventoryPreview || '（未找到 inventory.yml）';
  document.getElementById('runsBody').innerHTML = data.runs.map((r) =>
    `<tr><td class="mono">${r.created_at.slice(0, 19).replace('T', ' ')}</td><td class="mono">${r.playbook}</td><td class="mono">${r.target_limit}</td><td>${r.dry_run ? 'dry-run' : 'execute'}</td><td>${r.actor}</td><td><span class="badge badge-info">${r.status}</span></td></tr>`
  ).join('');
}

async function loadSettings() {
  const llm = await api('/api/settings/llm');
  document.getElementById('llmBaseUrl').value = llm.baseUrl;
  document.getElementById('llmModel').value = llm.model;
  document.getElementById('llmLimit').value = llm.dailyTokenLimit;
  document.getElementById('llmWebhook').value = llm.alertWebhookUrl;
  const audit = await api('/api/audit?limit=30');
  document.getElementById('auditBody').innerHTML = audit.logs.map((l) =>
    `<tr><td class="mono">${l.created_at.slice(11, 19)}</td><td>${l.actor}</td><td class="mono">${l.action}</td><td><span class="badge badge-ok">${l.status}</span></td></tr>`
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
  document.getElementById('newSessionBtn').onclick = async () => {
    const { session } = await api('/api/ai/sessions', { method: 'POST', body: JSON.stringify({ title: '新排查会话' }) });
    currentSessionId = session.id;
    loadSessions();
  };
  document.getElementById('sendChatBtn').onclick = sendChat;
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
  document.getElementById('queryLogsBtn').onclick = loadLogs;
  document.getElementById('scanOnlyChk').onchange = loadLogs;
  document.getElementById('logAiBtn').onclick = () => {
    switchPage('ai', '智能运维 / AI 对话工作台');
    document.getElementById('chatInput').value = '请分析当前 Nginx 日志中的 502 与扫描器异常';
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
