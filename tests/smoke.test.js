import test from 'node:test';
import assert from 'node:assert/strict';
import { hashPassword, verifyPassword, hasPermission, generateOpaqueToken, hashToken } from '../src/security.js';
import { diagnoseOffline, detectScannerPatterns } from '../src/ai/offline-engine.js';
import { optimizePrompt } from '../src/ai/prompt-optimizer.js';
import { SqliteRepository } from '../src/db/sqlite-repository.js';
import { TokenGuard } from '../src/ai/token-guard.js';
import { createApp } from '../src/server.js';
import { renderSafeMarkdown } from '../public/js/markdown.js';

test('scrypt 密码哈希与校验', () => {
  const hash = hashPassword('StrongPass#2026');
  assert.ok(hash.startsWith('scrypt$'));
  assert.equal(verifyPassword('StrongPass#2026', hash), true);
  assert.equal(verifyPassword('WrongPass', hash), false);
});

test('Token/API Key 哈希与 RBAC 权限矩阵', () => {
  const { raw, hash } = generateOpaqueToken('aok');
  assert.equal(hashToken(raw), hash);
  assert.equal(hasPermission('admin', 'users:manage'), true);
  assert.equal(hasPermission('ops', 'ops:execute'), true);
  assert.equal(hasPermission('ops', 'users:manage'), false);
  assert.equal(hasPermission('editor', 'ops:execute'), false);
  assert.equal(hasPermission('viewer', 'ai:chat'), false);
  assert.equal(hasPermission('viewer', 'read'), true);
});

test('离线规则引擎：HTTP 502 / Docker 137 / 扫描器识别', () => {
  const r = diagnoseOffline('vm-edge-03 出现 HTTP 502 且容器退出码 137');
  assert.equal(r.mode, 'offline-rule-engine');
  assert.match(r.content, /502/);
  assert.match(r.content, /137/);
  assert.equal(r.actionCard.requiresConfirmation, true);

  const hits = detectScannerPatterns(['GET /.env HTTP/1.1 403', 'GET /healthz 200']);
  assert.equal(hits.length, 1);
});

test('AI 提示词优化器支持四大场景', () => {
  const res = optimizePrompt('写一个磁盘巡检脚本', 'script');
  assert.equal(res.scenario, 'script');
  assert.match(res.optimized, /set -euo pipefail/);
});

test('TokenGuard 80% 预警与 100% 自动熔断', async () => {
  const repo = new SqliteRepository(':memory:');
  repo.init();
  const guard = new TokenGuard(repo, { llmDailyTokenLimit: 1000 });
  assert.equal(guard.canCallOnlineLlm(), true);
  const s80 = await guard.record({ module: 'ai_chat', model: 'test', totalTokens: 850 });
  assert.equal(s80.warning, true);
  assert.equal(s80.circuitOpen, false);
  const s100 = await guard.record({ module: 'ai_chat', model: 'test', totalTokens: 200 });
  assert.equal(s100.circuitOpen, true);
  assert.equal(guard.canCallOnlineLlm(), false);
  repo.close();
});

test('安全 Markdown 渲染转义恶意脚本', () => {
  const html = renderSafeMarkdown('<script>alert(1)</script> **安全**');
  assert.ok(!html.includes('<script>'));
  assert.ok(html.includes('&lt;script&gt;'));
  assert.ok(html.includes('<strong>安全</strong>'));
});

test('端到端 API 冒烟测试：登录、鉴权、AI 对话、Ansible 强制 confirmed:true', async () => {
  const repo = new SqliteRepository(':memory:');
  const app = createApp({
    repo,
    env: {
      AURA_INIT_ADMIN_USER: 'admin',
      AURA_INIT_ADMIN_PASSWORD: 'TestPassword#2026',
      ANSIBLE_PLAYBOOKS_DIR: './ansible/playbooks',
      ANSIBLE_INVENTORY_PATH: './ansible/inventory.example.yml',
    },
  });

  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const { port } = app.server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    // 1. Health
    const health = await fetch(`${base}/api/health`).then((r) => r.json());
    assert.equal(health.status, 'ok');
    assert.equal(health.initialized, true);

    // 2. 未登录访问受保护 API 应返回 401
    const unauth = await fetch(`${base}/api/overview`);
    assert.equal(unauth.status, 401);

    // 3. 登录获取 Cookie
    const loginRes = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'TestPassword#2026' }),
    });
    assert.equal(loginRes.status, 200);
    const cookie = loginRes.headers.get('set-cookie').split(';')[0];

    // 4. 登录后访问总览
    const overview = await fetch(`${base}/api/overview`, { headers: { Cookie: cookie } }).then((r) => r.json());
    assert.ok(overview.signals.latency.p50 > 0);
    assert.ok(overview.components.length >= 4);

    // 5. AI 对话（无 API Key 自动走离线规则引擎）
    const chat = await fetch(`${base}/api/ai/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ prompt: '分析 504 超时' }),
    }).then((r) => r.json());
    assert.equal(chat.result.mode, 'offline-rule-engine');

    // 6. 非干跑变更缺少 confirmed:true 必须拒绝（400）
    const blocked = await fetch(`${base}/api/assets/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ playbook: 'ping-check.yml', dryRun: false, confirmed: false }),
    });
    assert.equal(blocked.status, 400);

    // 7. 干跑检查允许通过
    const dry = await fetch(`${base}/api/assets/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ playbook: 'ping-check.yml', dryRun: true, confirmed: false }),
    });
    assert.equal(dry.status, 200);
  } finally {
    await new Promise((resolve) => app.server.close(resolve));
    repo.close();
  }
});
