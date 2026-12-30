import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from './config.js';
import { SqliteRepository } from './db/sqlite-repository.js';
import {
  ROLES,
  hasPermission,
  hashPassword,
  verifyPassword,
  generateOpaqueToken,
  hashToken,
  maskSecret,
} from './security.js';
import { TokenGuard } from './ai/token-guard.js';
import { AiBrain } from './ai/brain.js';
import { optimizePrompt } from './ai/prompt-optimizer.js';
import { ObservabilityClient } from './integrations/observability.js';
import { AnsibleRunner } from './integrations/ansible-runner.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, '..', 'public');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function sendJson(res, status, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(body);
}

function parseCookies(header = '') {
  const map = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) {
      map[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return map;
}

async function readJsonBody(req, maxBytes = 1024 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) throw new Error('请求体过大');
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  return JSON.parse(raw);
}

export function createApp(overrides = {}) {
  const config = loadConfig(overrides.env || process.env);
  const repo = overrides.repo || new SqliteRepository(config.sqlitePath);
  repo.init();

  // 严禁硬编码明文默认密码：仅在显式提供 AURA_INIT_ADMIN_PASSWORD 且用户为空时初始化
  if (repo.countUsers() === 0 && config.initAdminPassword) {
    repo.createUser({
      username: config.initAdminUser,
      passwordHash: hashPassword(config.initAdminPassword),
      role: 'admin',
      displayName: '系统管理员',
    });
  }

  const observability = overrides.observability || new ObservabilityClient(config);
  const tokenGuard = new TokenGuard(repo, config);
  const brain = new AiBrain({ config, repo, tokenGuard, observability });
  const ansible = new AnsibleRunner(config);

  function authenticate(req) {
    const authHeader = req.headers.authorization || '';
    if (authHeader.startsWith('Bearer ')) {
      const rawKey = authHeader.slice(7).trim();
      if (rawKey) {
        const keyRecord = repo.getApiKeyByHash(hashToken(rawKey));
        if (keyRecord) {
          return {
            type: 'apikey',
            userId: `apikey:${keyRecord.id}`,
            username: `apikey:${keyRecord.name}`,
            role: keyRecord.role,
            displayName: keyRecord.name,
          };
        }
      }
    }

    const cookies = parseCookies(req.headers.cookie || '');
    if (cookies.ao_session) {
      const session = repo.getSessionByHash(hashToken(cookies.ao_session));
      if (session && session.expires_at > new Date().toISOString()) {
        return {
          type: 'session',
          tokenHash: session.token_hash,
          userId: session.user_id,
          username: session.username,
          role: session.role,
          displayName: session.display_name,
        };
      }
    }
    return null;
  }

  function requirePerm(res, user, perm) {
    if (!user) {
      sendJson(res, 401, { error: '未登录或会话已过期' });
      return false;
    }
    if (!hasPermission(user.role, perm)) {
      sendJson(res, 403, { error: `权限不足：当前角色 (${user.role}) 缺少 ${perm} 权限` });
      return false;
    }
    return true;
  }

  function serveStatic(req, res, pathname) {
    let targetRel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
    const resolved = path.resolve(PUBLIC_DIR, targetRel);
    if (!resolved.startsWith(PUBLIC_DIR)) {
      sendJson(res, 403, { error: 'Forbidden' });
      return;
    }
    if (!fs.existsSync(resolved) || fs.statSync(resolved).isDirectory()) {
      const fallback = path.join(PUBLIC_DIR, 'index.html');
      if (fs.existsSync(fallback)) {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        fs.createReadStream(fallback).pipe(res);
        return;
      }
      sendJson(res, 404, { error: 'Not Found' });
      return;
    }
    const ext = path.extname(resolved).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
    fs.createReadStream(resolved).pipe(res);
  }

  function proxyGrafana(req, res) {
    const upstream = new URL(config.grafanaUpstreamUrl);
    const proxyReq = http.request(
      {
        hostname: upstream.hostname,
        port: upstream.port || (upstream.protocol === 'https:' ? 443 : 80),
        path: req.url,
        method: req.method,
        headers: {
          ...req.headers,
          host: `${upstream.hostname}:${upstream.port || 80}`,
        },
        timeout: 15000,
      },
      (proxyRes) => {
        const headers = { ...proxyRes.headers };
        // 允许同源 iframe 嵌入
        delete headers['x-frame-options'];
        headers['x-frame-options'] = 'SAMEORIGIN';
        res.writeHead(proxyRes.statusCode || 502, headers);
        proxyRes.pipe(res);
      }
    );
    proxyReq.on('error', () => {
      if (!res.headersSent) {
        sendJson(res, 502, { error: 'Grafana 上游不可达，请确认 monitoring/docker-compose.monitoring.yml 已启动' });
      } else {
        res.end();
      }
    });
    req.pipe(proxyReq);
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const { pathname, searchParams } = url;
    const method = req.method || 'GET';

    try {
      // 安全响应头
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('X-Frame-Options', 'SAMEORIGIN');
      res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');

      if (pathname === '/grafana' || pathname.startsWith('/grafana/')) {
        if (pathname === '/grafana') {
          res.writeHead(302, { Location: '/grafana/' });
          res.end();
          return;
        }
        proxyGrafana(req, res);
        return;
      }

      if (!pathname.startsWith('/api/')) {
        serveStatic(req, res, pathname);
        return;
      }

      if (pathname === '/api/health' && method === 'GET') {
        sendJson(res, 200, {
          status: 'ok',
          product: 'AuraOps',
          brand: 'AURA NODE',
          dbDriver: config.dbDriver,
          initialized: repo.countUsers() > 0,
        });
        return;
      }

      // Auth
      if (pathname === '/api/auth/login' && method === 'POST') {
        const body = await readJsonBody(req);
        const username = String(body.username || '').trim();
        const password = String(body.password || '');
        const user = repo.getUserByUsername(username);
        if (!user || !verifyPassword(password, user.password_hash)) {
          repo.addAuditLog({ actor: username || 'anonymous', role: 'none', action: 'auth.login', status: 'denied' });
          sendJson(res, 401, { error: '用户名或密码错误' });
          return;
        }
        repo.deleteExpiredSessions();
        const { raw, hash } = generateOpaqueToken('sess');
        const expiresAt = new Date(Date.now() + config.sessionTtlHours * 3600 * 1000).toISOString();
        repo.createSession({ tokenHash: hash, userId: user.id, expiresAt });
        repo.addAuditLog({ actor: user.username, role: user.role, action: 'auth.login', status: 'ok' });
        sendJson(
          res,
          200,
          { user: { id: user.id, username: user.username, role: user.role, displayName: user.display_name } },
          { 'Set-Cookie': `ao_session=${encodeURIComponent(raw)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${config.sessionTtlHours * 3600}` }
        );
        return;
      }

      if (pathname === '/api/auth/logout' && method === 'POST') {
        const user = authenticate(req);
        if (user?.tokenHash) {
          repo.deleteSessionByHash(user.tokenHash);
          repo.addAuditLog({ actor: user.username, role: user.role, action: 'auth.logout', status: 'ok' });
        }
        sendJson(res, 200, { ok: true }, { 'Set-Cookie': 'ao_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0' });
        return;
      }

      const currentUser = authenticate(req);

      if (pathname === '/api/auth/me' && method === 'GET') {
        if (!currentUser) {
          sendJson(res, 401, { error: '未登录' });
          return;
        }
        sendJson(res, 200, { user: currentUser });
        return;
      }

      // Overview
      if (pathname === '/api/overview' && method === 'GET') {
        if (!requirePerm(res, currentUser, 'read')) return;
        const [signals, components, alertsData, targetsData, probesData] = await Promise.all([
          observability.getGoldenSignals(),
          observability.getComponentHealth(),
          observability.getAlerts(),
          observability.getTargets(),
          observability.getProbes(),
        ]);
        sendJson(res, 200, {
          signals,
          components,
          alertsCount: alertsData.alerts.length,
          targets: targetsData.targets,
          probes: probesData.probes,
          tokenStatus: tokenGuard.getStatus(),
          grafanaEmbedUrl: config.grafanaEmbedUrl,
        });
        return;
      }

      if (pathname === '/api/monitoring/targets' && method === 'GET') {
        if (!requirePerm(res, currentUser, 'read')) return;
        sendJson(res, 200, await observability.getTargets());
        return;
      }

      if (pathname === '/api/monitoring/probes' && method === 'GET') {
        if (!requirePerm(res, currentUser, 'read')) return;
        sendJson(res, 200, await observability.getProbes());
        return;
      }

      if (pathname === '/api/monitoring/silences' && method === 'GET') {
        if (!requirePerm(res, currentUser, 'read')) return;
        sendJson(res, 200, await observability.getSilences());
        return;
      }

      if (pathname === '/api/monitoring/silences' && method === 'POST') {
        if (!requirePerm(res, currentUser, 'ops:dryrun')) return;
        const body = await readJsonBody(req);
        const created = await observability.createSilence({
          alertname: body.alertname,
          hours: body.hours,
          comment: body.comment,
          createdBy: currentUser.username,
        });
        repo.addAuditLog({ actor: currentUser.username, role: currentUser.role, action: 'alert.silence.create', target: String(body.alertname || ''), status: 'ok' });
        sendJson(res, 201, { silence: created });
        return;
      }

      const silenceDelMatch = pathname.match(/^\/api\/monitoring\/silences\/([^/]+)$/);
      if (silenceDelMatch && method === 'DELETE') {
        if (!requirePerm(res, currentUser, 'ops:dryrun')) return;
        await observability.deleteSilence(silenceDelMatch[1]);
        repo.addAuditLog({ actor: currentUser.username, role: currentUser.role, action: 'alert.silence.delete', target: silenceDelMatch[1], status: 'ok' });
        sendJson(res, 200, { ok: true });
        return;
      }

      if (pathname === '/api/monitoring/alerts' && method === 'GET') {
        if (!requirePerm(res, currentUser, 'read')) return;
        sendJson(res, 200, await observability.getAlerts());
        return;
      }

      if (pathname === '/api/logs' && method === 'GET') {
        if (!requirePerm(res, currentUser, 'read')) return;
        const q = searchParams.get('query') || '';
        sendJson(res, 200, await observability.queryLogs(q));
        return;
      }

      // AI Sessions & Chat
      if (pathname === '/api/ai/sessions' && method === 'GET') {
        if (!requirePerm(res, currentUser, 'ai:chat')) return;
        sendJson(res, 200, { sessions: repo.listAiSessions(currentUser.userId) });
        return;
      }

      if (pathname === '/api/ai/sessions' && method === 'POST') {
        if (!requirePerm(res, currentUser, 'ai:chat')) return;
        const body = await readJsonBody(req);
        const session = repo.createAiSession({
          userId: currentUser.userId,
          title: String(body.title || '新排查会话').slice(0, 60),
        });
        sendJson(res, 201, { session });
        return;
      }

      const sessDelMatch = pathname.match(/^\/api\/ai\/sessions\/([^/]+)$/);
      if (sessDelMatch && method === 'DELETE') {
        if (!requirePerm(res, currentUser, 'ai:chat')) return;
        repo.deleteAiSession(sessDelMatch[1], currentUser.userId);
        sendJson(res, 200, { ok: true });
        return;
      }

      const msgMatch = pathname.match(/^\/api\/ai\/sessions\/([^/]+)\/messages$/);
      if (msgMatch && method === 'GET') {
        if (!requirePerm(res, currentUser, 'ai:chat')) return;
        sendJson(res, 200, { messages: repo.listAiMessages(msgMatch[1]) });
        return;
      }

      if (pathname === '/api/ai/chat' && method === 'POST') {
        if (!requirePerm(res, currentUser, 'ai:chat')) return;
        const body = await readJsonBody(req);
        const prompt = String(body.prompt || '').trim();
        if (!prompt) {
          sendJson(res, 400, { error: '请输入排查问题' });
          return;
        }
        let sessionId = body.sessionId;
        if (!sessionId) {
          const s = repo.createAiSession({ userId: currentUser.userId, title: prompt.slice(0, 28) });
          sessionId = s.id;
        }
        repo.addAiMessage({ sessionId, role: 'user', content: prompt });
        const result = await brain.diagnose(prompt, { module: 'ai_chat' });
        const assistantMsg = repo.addAiMessage({
          sessionId,
          role: 'assistant',
          content: result.content,
          meta: { mode: result.mode, toolCalls: result.toolCalls, actionCard: result.actionCard, usage: result.usage },
        });
        sendJson(res, 200, { sessionId, message: assistantMsg, result, tokenStatus: tokenGuard.getStatus() });
        return;
      }

      if (pathname === '/api/ai/prompt-optimize' && method === 'POST') {
        if (!requirePerm(res, currentUser, 'ai:prompt')) return;
        const body = await readJsonBody(req);
        const optimized = optimizePrompt(body.prompt, body.scenario);
        sendJson(res, 200, optimized);
        return;
      }

      // Assets & Ansible
      if (pathname === '/api/assets' && method === 'GET') {
        if (!requirePerm(res, currentUser, 'read')) return;
        sendJson(res, 200, {
          playbooks: ansible.listPlaybooks(),
          inventoryPreview: ansible.readInventoryPreview(),
          runs: repo.listPlaybookRuns(20),
        });
        return;
      }

      if (pathname === '/api/assets/run' && method === 'POST') {
        const body = await readJsonBody(req);
        const dryRun = body.dryRun !== false;
        const requiredPerm = dryRun ? 'ops:dryrun' : 'ops:execute';
        if (!requirePerm(res, currentUser, requiredPerm)) return;

        if (!dryRun && body.confirmed !== true) {
          sendJson(res, 400, { error: '变更操作强制要求 confirmed: true 二次确认' });
          return;
        }

        const runResult = await ansible.run({
          playbook: body.playbook,
          targetLimit: body.targetLimit || 'all',
          dryRun,
          confirmed: body.confirmed === true,
        });
        const record = repo.addPlaybookRun({
          playbook: body.playbook,
          targetLimit: body.targetLimit || 'all',
          dryRun,
          confirmed: body.confirmed === true,
          status: runResult.status,
          output: runResult.output,
          actor: currentUser.username,
        });
        repo.addAuditLog({
          actor: currentUser.username,
          role: currentUser.role,
          action: dryRun ? 'ansible.dryrun' : 'ansible.execute',
          target: `${body.playbook} (${body.targetLimit || 'all'})`,
          status: runResult.status,
          detail: { confirmed: body.confirmed === true },
        });
        sendJson(res, 200, { run: record });
        return;
      }

      // Settings: LLM
      if (pathname === '/api/settings/llm' && method === 'GET') {
        if (!requirePerm(res, currentUser, 'settings:read')) return;
        const saved = repo.getSetting('llm_config') || {};
        sendJson(res, 200, {
          provider: saved.provider || config.llmProvider,
          baseUrl: saved.baseUrl || config.llmBaseUrl,
          model: saved.model || config.llmModel,
          apiKeyMasked: maskSecret(saved.apiKey || config.llmApiKey),
          hasApiKey: Boolean(saved.apiKey || config.llmApiKey),
          dailyTokenLimit: Number(saved.dailyTokenLimit || config.llmDailyTokenLimit),
          alertWebhookUrl: saved.alertWebhookUrl || config.llmAlertWebhookUrl || '',
          tokenStatus: tokenGuard.getStatus(),
        });
        return;
      }

      if (pathname === '/api/settings/llm' && method === 'POST') {
        if (!requirePerm(res, currentUser, 'settings:write')) return;
        const body = await readJsonBody(req);
        const prev = repo.getSetting('llm_config') || {};
        const next = {
          provider: String(body.provider || prev.provider || config.llmProvider),
          baseUrl: String(body.baseUrl || prev.baseUrl || config.llmBaseUrl).replace(/\/+$/, ''),
          model: String(body.model || prev.model || config.llmModel),
          apiKey: body.apiKey !== undefined && body.apiKey !== '' ? String(body.apiKey) : (prev.apiKey || ''),
          dailyTokenLimit: Math.max(1000, Number(body.dailyTokenLimit || prev.dailyTokenLimit || config.llmDailyTokenLimit)),
          alertWebhookUrl: String(body.alertWebhookUrl ?? prev.alertWebhookUrl ?? ''),
        };
        repo.setSetting('llm_config', next);
        repo.addAuditLog({ actor: currentUser.username, role: currentUser.role, action: 'settings.llm.update', status: 'ok' });
        sendJson(res, 200, { ok: true, tokenStatus: tokenGuard.getStatus() });
        return;
      }

      // Settings: API Keys
      if (pathname === '/api/settings/api-keys' && method === 'GET') {
        if (!requirePerm(res, currentUser, 'settings:read')) return;
        sendJson(res, 200, { apiKeys: repo.listApiKeys() });
        return;
      }

      if (pathname === '/api/settings/api-keys' && method === 'POST') {
        if (!requirePerm(res, currentUser, 'users:manage')) return;
        const body = await readJsonBody(req);
        const role = ROLES.includes(body.role) ? body.role : 'viewer';
        const { raw, hash } = generateOpaqueToken('aok');
        const created = repo.createApiKey({
          name: String(body.name || 'default-key').slice(0, 48),
          keyHash: hash,
          keyPrefix: raw.slice(0, 10),
          role,
          createdBy: currentUser.username,
        });
        repo.addAuditLog({ actor: currentUser.username, role: currentUser.role, action: 'apikey.create', target: created.name, status: 'ok' });
        sendJson(res, 201, { apiKey: created, secretOnce: raw });
        return;
      }

      const keyDelMatch = pathname.match(/^\/api\/settings\/api-keys\/([^/]+)$/);
      if (keyDelMatch && method === 'DELETE') {
        if (!requirePerm(res, currentUser, 'users:manage')) return;
        repo.revokeApiKey(keyDelMatch[1]);
        repo.addAuditLog({ actor: currentUser.username, role: currentUser.role, action: 'apikey.revoke', target: keyDelMatch[1], status: 'ok' });
        sendJson(res, 200, { ok: true });
        return;
      }

      // Settings: Users
      if (pathname === '/api/settings/users' && method === 'GET') {
        if (!requirePerm(res, currentUser, 'users:manage')) return;
        sendJson(res, 200, { users: repo.listUsers() });
        return;
      }

      if (pathname === '/api/settings/users' && method === 'POST') {
        if (!requirePerm(res, currentUser, 'users:manage')) return;
        const body = await readJsonBody(req);
        const role = ROLES.includes(body.role) ? body.role : 'viewer';
        const user = repo.createUser({
          username: String(body.username || '').trim(),
          passwordHash: hashPassword(String(body.password || '')),
          role,
          displayName: String(body.displayName || body.username || ''),
        });
        repo.addAuditLog({ actor: currentUser.username, role: currentUser.role, action: 'user.create', target: user.username, status: 'ok', detail: { role } });
        sendJson(res, 201, { user });
        return;
      }

      // Audit
      if (pathname === '/api/audit' && method === 'GET') {
        if (!requirePerm(res, currentUser, 'audit:read')) return;
        sendJson(res, 200, { logs: repo.listAuditLogs(searchParams.get('limit') || 50) });
        return;
      }

      // Backup trigger
      if (pathname === '/api/backup/trigger' && method === 'POST') {
        if (!requirePerm(res, currentUser, 'backup:run')) return;
        repo.addAuditLog({
          actor: currentUser.username,
          role: currentUser.role,
          action: 'backup.trigger',
          target: config.s3Bucket || 'local-snapshot',
          status: config.s3Bucket ? 'queued' : 'local-ready',
        });
        sendJson(res, 200, {
          ok: true,
          mode: config.s3Bucket ? 's3-configured' : 'local-snapshot',
          message: config.s3Bucket
            ? `已登记备份任务，目标 S3 Bucket: ${config.s3Bucket}`
            : '当前未配置 S3 凭据，建议挂载 SQLite WAL 目录并定时使用 .backup 归档至对象存储。',
        });
        return;
      }

      sendJson(res, 404, { error: `API not found: ${method} ${pathname}` });
    } catch (err) {
      sendJson(res, 400, { error: err?.message || '请求处理失败' });
    }
  });

  return { server, config, repo, tokenGuard, brain, observability, ansible };
}
