/**
 * 每日 Token 统计、80% Webhook 预警与 100% 自动熔断降级
 */
export class TokenGuard {
  constructor(repo, config) {
    this.repo = repo;
    this.config = config;
    this.warnedDates = new Set();
  }

  getToday() {
    return new Date().toISOString().slice(0, 10);
  }

  getLimit() {
    const saved = this.repo.getSetting('llm_config');
    return Math.max(1000, Number(saved?.dailyTokenLimit || this.config.llmDailyTokenLimit || 200000));
  }

  getStatus() {
    const today = this.getToday();
    const summary = this.repo.getDailyTokenSummary(today);
    const limit = this.getLimit();
    const ratio = limit > 0 ? summary.total / limit : 0;
    const circuitOpen = ratio >= 1;
    const warning = ratio >= 0.8 && ratio < 1;
    return {
      ...summary,
      limit,
      percent: Math.min(100, Number((ratio * 100).toFixed(1))),
      warning,
      circuitOpen,
    };
  }

  canCallOnlineLlm() {
    return !this.getStatus().circuitOpen;
  }

  async record({ module = 'ai_chat', model = 'unknown', promptTokens = 0, completionTokens = 0, totalTokens }) {
    const total = Number(totalTokens ?? (promptTokens + completionTokens));
    this.repo.recordTokenUsage({
      dateStr: this.getToday(),
      module,
      model,
      promptTokens: Number(promptTokens || 0),
      completionTokens: Number(completionTokens || 0),
      totalTokens: Math.max(0, total),
    });

    const status = this.getStatus();
    if ((status.warning || status.circuitOpen) && !this.warnedDates.has(`${status.date}:${status.circuitOpen ? '100' : '80'}`)) {
      const level = status.circuitOpen ? '100' : '80';
      this.warnedDates.add(`${status.date}:${level}`);
      await this._emitWebhook(status, level);
    }
    return status;
  }

  async _emitWebhook(status, level) {
    const saved = this.repo.getSetting('llm_config');
    const url = saved?.alertWebhookUrl || this.config.llmAlertWebhookUrl;
    if (!url) return;
    try {
      await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          source: 'aura-ops',
          event: level === '100' ? 'token_circuit_breaker' : 'token_quota_warning',
          message: level === '100'
            ? `[AuraOps] 今日 AI Token 已达 ${status.percent}%（${status.total}/${status.limit}），已自动熔断并降级至离线规则引擎。`
            : `[AuraOps] 今日 AI Token 已达 ${status.percent}%（${status.total}/${status.limit}），接近每日上限。`,
          status,
        }),
        signal: AbortSignal.timeout(4000),
      });
    } catch {
      // 通知失败不阻断主流程
    }
  }
}
