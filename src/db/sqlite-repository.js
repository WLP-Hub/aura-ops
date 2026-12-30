import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { BaseRepository } from './repository.js';

export class SqliteRepository extends BaseRepository {
  constructor(dbPath) {
    super();
    this.dbPath = dbPath;
    this.db = null;
  }

  init() {
    if (this.dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(this.dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(this.dbPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        username TEXT UNIQUE NOT NULL,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL CHECK(role IN ('admin','ops','editor','viewer')),
        display_name TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sessions (
        token_hash TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS api_keys (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        key_hash TEXT UNIQUE NOT NULL,
        key_prefix TEXT NOT NULL,
        role TEXT NOT NULL CHECK(role IN ('admin','ops','editor','viewer')),
        created_by TEXT NOT NULL,
        revoked INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS ai_sessions (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        title TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS ai_messages (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        role TEXT NOT NULL CHECK(role IN ('user','assistant','system')),
        content TEXT NOT NULL,
        meta_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        FOREIGN KEY (session_id) REFERENCES ai_sessions(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS token_usage (
        id TEXT PRIMARY KEY,
        date_str TEXT NOT NULL,
        module TEXT NOT NULL,
        model TEXT NOT NULL,
        prompt_tokens INTEGER NOT NULL DEFAULT 0,
        completion_tokens INTEGER NOT NULL DEFAULT 0,
        total_tokens INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS audit_logs (
        id TEXT PRIMARY KEY,
        actor TEXT NOT NULL,
        role TEXT NOT NULL,
        action TEXT NOT NULL,
        target TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL,
        detail_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS playbook_runs (
        id TEXT PRIMARY KEY,
        playbook TEXT NOT NULL,
        target_limit TEXT NOT NULL DEFAULT 'all',
        dry_run INTEGER NOT NULL DEFAULT 1,
        confirmed INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL,
        output TEXT NOT NULL DEFAULT '',
        actor TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);
  }

  close() {
    if (this.db) {
      this.db.close();
      this.db = null;
    }
  }

  countUsers() {
    return this.db.prepare('SELECT COUNT(*) AS cnt FROM users').get().cnt;
  }

  getUserByUsername(username) {
    return this.db.prepare('SELECT * FROM users WHERE username = ?').get(username) || null;
  }

  getUserById(id) {
    return this.db.prepare('SELECT id, username, role, display_name, created_at FROM users WHERE id = ?').get(id) || null;
  }

  listUsers() {
    return this.db.prepare('SELECT id, username, role, display_name, created_at FROM users ORDER BY created_at ASC').all();
  }

  createUser({ id = crypto.randomUUID(), username, passwordHash, role, displayName = username }) {
    const now = new Date().toISOString();
    this.db.prepare(
      'INSERT INTO users (id, username, password_hash, role, display_name, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(id, username, passwordHash, role, displayName, now);
    return this.getUserById(id);
  }

  createSession({ tokenHash, userId, expiresAt }) {
    const now = new Date().toISOString();
    this.db.prepare(
      'INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)'
    ).run(tokenHash, userId, expiresAt, now);
  }

  getSessionByHash(tokenHash) {
    return this.db.prepare(`
      SELECT s.token_hash, s.expires_at, u.id AS user_id, u.username, u.role, u.display_name
      FROM sessions s
      JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ?
    `).get(tokenHash) || null;
  }

  deleteSessionByHash(tokenHash) {
    this.db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
  }

  deleteExpiredSessions() {
    this.db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(new Date().toISOString());
  }

  listApiKeys() {
    return this.db.prepare(
      'SELECT id, name, key_prefix, role, created_by, revoked, created_at FROM api_keys ORDER BY created_at DESC'
    ).all();
  }

  createApiKey({ id = crypto.randomUUID(), name, keyHash, keyPrefix, role, createdBy }) {
    const now = new Date().toISOString();
    this.db.prepare(
      'INSERT INTO api_keys (id, name, key_hash, key_prefix, role, created_by, revoked, created_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?)'
    ).run(id, name, keyHash, keyPrefix, role, createdBy, now);
    return { id, name, key_prefix: keyPrefix, role, created_by: createdBy, revoked: 0, created_at: now };
  }

  getApiKeyByHash(keyHash) {
    return this.db.prepare('SELECT * FROM api_keys WHERE key_hash = ? AND revoked = 0').get(keyHash) || null;
  }

  revokeApiKey(id) {
    this.db.prepare('UPDATE api_keys SET revoked = 1 WHERE id = ?').run(id);
  }

  listAiSessions(userId) {
    return this.db.prepare(
      'SELECT id, title, created_at, updated_at FROM ai_sessions WHERE user_id = ? ORDER BY updated_at DESC'
    ).all(userId);
  }

  deleteAiSession(id, userId) {
    this.db.prepare('DELETE FROM ai_sessions WHERE id = ? AND user_id = ?').run(id, userId);
  }

  createAiSession({ id = crypto.randomUUID(), userId, title }) {
    const now = new Date().toISOString();
    this.db.prepare(
      'INSERT INTO ai_sessions (id, user_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)'
    ).run(id, userId, title, now, now);
    return { id, user_id: userId, title, created_at: now, updated_at: now };
  }

  listAiMessages(sessionId) {
    return this.db.prepare(
      'SELECT id, session_id, role, content, meta_json, created_at FROM ai_messages WHERE session_id = ? ORDER BY created_at ASC'
    ).all(sessionId).map((row) => ({ ...row, meta: JSON.parse(row.meta_json || '{}') }));
  }

  addAiMessage({ id = crypto.randomUUID(), sessionId, role, content, meta = {} }) {
    const now = new Date().toISOString();
    this.db.prepare(
      'INSERT INTO ai_messages (id, session_id, role, content, meta_json, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(id, sessionId, role, content, JSON.stringify(meta), now);
    this.db.prepare('UPDATE ai_sessions SET updated_at = ? WHERE id = ?').run(now, sessionId);
    return { id, session_id: sessionId, role, content, meta, created_at: now };
  }

  recordTokenUsage({ dateStr, module, model, promptTokens = 0, completionTokens = 0, totalTokens = 0 }) {
    const now = new Date().toISOString();
    const id = crypto.randomUUID();
    this.db.prepare(
      'INSERT INTO token_usage (id, date_str, module, model, prompt_tokens, completion_tokens, total_tokens, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(id, dateStr, module, model, promptTokens, completionTokens, totalTokens, now);
    return { id, dateStr, module, model, promptTokens, completionTokens, totalTokens };
  }

  getDailyTokenSummary(dateStr) {
    const totalRow = this.db.prepare(
      'SELECT COALESCE(SUM(total_tokens), 0) AS total, COALESCE(SUM(prompt_tokens), 0) AS prompt, COALESCE(SUM(completion_tokens), 0) AS completion FROM token_usage WHERE date_str = ?'
    ).get(dateStr);
    const byModule = this.db.prepare(
      'SELECT module, SUM(total_tokens) AS total FROM token_usage WHERE date_str = ? GROUP BY module ORDER BY total DESC'
    ).all(dateStr);
    return {
      date: dateStr,
      total: Number(totalRow.total || 0),
      prompt: Number(totalRow.prompt || 0),
      completion: Number(totalRow.completion || 0),
      byModule,
    };
  }

  addAuditLog({ actor, role, action, target = '', status = 'ok', detail = {} }) {
    const now = new Date().toISOString();
    const id = crypto.randomUUID();
    this.db.prepare(
      'INSERT INTO audit_logs (id, actor, role, action, target, status, detail_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(id, actor, role, action, target, status, JSON.stringify(detail), now);
    return { id, actor, role, action, target, status, detail, created_at: now };
  }

  listAuditLogs(limit = 50) {
    const safeLimit = Math.min(Math.max(1, Number(limit) || 50), 200);
    return this.db.prepare(
      'SELECT id, actor, role, action, target, status, detail_json, created_at FROM audit_logs ORDER BY created_at DESC LIMIT ?'
    ).all(safeLimit).map((r) => ({ ...r, detail: JSON.parse(r.detail_json || '{}') }));
  }

  addPlaybookRun({ playbook, targetLimit = 'all', dryRun = true, confirmed = false, status, output = '', actor }) {
    const now = new Date().toISOString();
    const id = crypto.randomUUID();
    this.db.prepare(
      'INSERT INTO playbook_runs (id, playbook, target_limit, dry_run, confirmed, status, output, actor, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(id, playbook, targetLimit, dryRun ? 1 : 0, confirmed ? 1 : 0, status, output, actor, now);
    return { id, playbook, target_limit: targetLimit, dry_run: dryRun ? 1 : 0, confirmed: confirmed ? 1 : 0, status, output, actor, created_at: now };
  }

  listPlaybookRuns(limit = 30) {
    const safeLimit = Math.min(Math.max(1, Number(limit) || 30), 100);
    return this.db.prepare('SELECT * FROM playbook_runs ORDER BY created_at DESC LIMIT ?').all(safeLimit);
  }

  getSetting(key) {
    const row = this.db.prepare('SELECT value_json FROM settings WHERE key = ?').get(key);
    return row ? JSON.parse(row.value_json) : null;
  }

  setSetting(key, value) {
    const now = new Date().toISOString();
    this.db.prepare(
      'INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at'
    ).run(key, JSON.stringify(value), now);
    return value;
  }
}
