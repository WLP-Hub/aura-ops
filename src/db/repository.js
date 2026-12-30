/**
 * AuraOps 数据层 Repository 抽象接口契约
 * 当前阶段使用 SqliteRepository（WAL 模式），后续可无缝替换为 PostgresRepository。
 */
export class BaseRepository {
  init() { throw new Error('Not implemented: init'); }
  close() {}

  // Users
  countUsers() { throw new Error('Not implemented: countUsers'); }
  getUserByUsername(_username) { throw new Error('Not implemented: getUserByUsername'); }
  getUserById(_id) { throw new Error('Not implemented: getUserById'); }
  listUsers() { throw new Error('Not implemented: listUsers'); }
  createUser(_user) { throw new Error('Not implemented: createUser'); }

  // Sessions
  createSession(_session) { throw new Error('Not implemented: createSession'); }
  getSessionByHash(_tokenHash) { throw new Error('Not implemented: getSessionByHash'); }
  deleteSessionByHash(_tokenHash) { throw new Error('Not implemented: deleteSessionByHash'); }
  deleteExpiredSessions() { throw new Error('Not implemented: deleteExpiredSessions'); }

  // API Keys
  listApiKeys() { throw new Error('Not implemented: listApiKeys'); }
  createApiKey(_record) { throw new Error('Not implemented: createApiKey'); }
  getApiKeyByHash(_keyHash) { throw new Error('Not implemented: getApiKeyByHash'); }
  revokeApiKey(_id) { throw new Error('Not implemented: revokeApiKey'); }

  // AI Sessions & Messages
  listAiSessions(_userId) { throw new Error('Not implemented: listAiSessions'); }
  createAiSession(_session) { throw new Error('Not implemented: createAiSession'); }
  listAiMessages(_sessionId) { throw new Error('Not implemented: listAiMessages'); }
  addAiMessage(_msg) { throw new Error('Not implemented: addAiMessage'); }

  // Token Usage
  recordTokenUsage(_entry) { throw new Error('Not implemented: recordTokenUsage'); }
  getDailyTokenSummary(_dateStr) { throw new Error('Not implemented: getDailyTokenSummary'); }

  // Audit Logs
  addAuditLog(_entry) { throw new Error('Not implemented: addAuditLog'); }
  listAuditLogs(_limit) { throw new Error('Not implemented: listAuditLogs'); }

  // Playbook Runs
  addPlaybookRun(_run) { throw new Error('Not implemented: addPlaybookRun'); }
  listPlaybookRuns(_limit) { throw new Error('Not implemented: listPlaybookRuns'); }

  // Settings
  getSetting(_key) { throw new Error('Not implemented: getSetting'); }
  setSetting(_key, _value) { throw new Error('Not implemented: setSetting'); }
}
