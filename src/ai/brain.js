import { diagnoseOffline } from './offline-engine.js';

const READONLY_TOOLS = [
  {
    type: 'function',
    function: {
      name: 'query_golden_signals',
      description: '查询集群 Google SRE 四大黄金信号（只读）',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
    },
  },
  {
    type: 'function',
    function: {
      name: 'query_alerts',
      description: '查询 Alertmanager 当前活跃告警列表（只读）',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
    },
  },
  {
    type: 'function',
    function: {
      name: 'query_logs',
      description: '查询 Loki 最近异常日志（只读）',
      parameters: {
        type: 'object',
        properties: { query: { type: 'string', description: 'LogQL 过滤表达式' } },
      },
    },
  },
];

/**
 * AI 运维大脑：
 * 1. 若未配置 API Key 或 Token 触发 100% 熔断，自动无缝切换零依赖离线规则引擎；
 * 2. 若在线 LLM 可用，执行 OpenAI 兼容多轮 Function Calling（只读直查，变更返回 Action Card）。
 */
export class AiBrain {
  constructor({ config, repo, tokenGuard, observability }) {
    this.config = config;
    this.repo = repo;
    this.tokenGuard = tokenGuard;
    this.observability = observability;
  }

  getRuntimeLlmConfig() {
    const saved = this.repo.getSetting('llm_config') || {};
    return {
      provider: saved.provider || this.config.llmProvider,
      baseUrl: (saved.baseUrl || this.config.llmBaseUrl).replace(/\/+$/, ''),
      apiKey: saved.apiKey || this.config.llmApiKey,
      model: saved.model || this.config.llmModel,
    };
  }

  async _executeReadonlyTool(name, args) {
    if (name === 'query_golden_signals') return this.observability.getGoldenSignals();
    if (name === 'query_alerts') return this.observability.getAlerts();
    if (name === 'query_logs') return this.observability.queryLogs(args?.query || '{job="nginx"}');
    return { error: `Unknown tool: ${name}` };
  }

  async diagnose(userPrompt, { module = 'ai_chat' } = {}) {
    const llmCfg = this.getRuntimeLlmConfig();
    if (!llmCfg.apiKey || !this.tokenGuard.canCallOnlineLlm()) {
      const logs = await this.observability.queryLogs('').catch(() => ({ lines: [] }));
      const result = diagnoseOffline(userPrompt, { logLines: logs.lines || [] });
      if (!this.tokenGuard.canCallOnlineLlm()) {
        result.content = `> ⚠️ **每日 Token 已达 100% 熔断阈值**，已自动降级为离线规则引擎。\n\n${result.content}`;
      }
      return result;
    }

    const messages = [
      {
        role: 'system',
        content: '你是光环智维 AuraOps 的资深 SRE/AIOps 助手。你可以调用只读工具获取指标、告警与日志。绝不要在没有用户确认的情况下声称已经执行了变更操作；如需执行变更，请给出建议的命令。回答请使用简体中文 Markdown。',
      },
      { role: 'user', content: userPrompt },
    ];

    const toolTrace = [];
    let totalPrompt = 0;
    let totalCompletion = 0;

    try {
      for (let round = 0; round < 3; round++) {
        const res = await fetch(`${llmCfg.baseUrl}/chat/completions`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${llmCfg.apiKey}`,
          },
          body: JSON.stringify({
            model: llmCfg.model,
            messages,
            tools: READONLY_TOOLS,
            tool_choice: 'auto',
            temperature: 0.2,
          }),
          signal: AbortSignal.timeout(15000),
        });

        if (!res.ok) {
          throw new Error(`LLM HTTP ${res.status}`);
        }
        const data = await res.json();
        totalPrompt += Number(data.usage?.prompt_tokens || 0);
        totalCompletion += Number(data.usage?.completion_tokens || 0);

        const choice = data.choices?.[0]?.message;
        if (!choice) throw new Error('Empty LLM response');

        if (Array.isArray(choice.tool_calls) && choice.tool_calls.length > 0) {
          messages.push(choice);
          for (const tc of choice.tool_calls) {
            let parsedArgs = {};
            try { parsedArgs = JSON.parse(tc.function?.arguments || '{}'); } catch { parsedArgs = {}; }
            const toolResult = await this._executeReadonlyTool(tc.function?.name, parsedArgs);
            toolTrace.push({ name: tc.function?.name, args: parsedArgs, summary: 'readonly ok' });
            messages.push({
              role: 'tool',
              tool_call_id: tc.id,
              content: JSON.stringify(toolResult),
            });
          }
          continue;
        }

        await this.tokenGuard.record({
          module,
          model: llmCfg.model,
          promptTokens: totalPrompt,
          completionTokens: totalCompletion,
        });

        return {
          mode: 'online-llm',
          model: llmCfg.model,
          content: choice.content || '（无内容）',
          toolCalls: toolTrace,
          actionCard: {
            title: '干跑验证主机连通性（需人工确认）',
            command: 'ansible-playbook ping-check.yml -i inventory.yml --check',
            playbook: 'ping-check.yml',
            dryRun: true,
            requiresConfirmation: true,
          },
          usage: {
            promptTokens: totalPrompt,
            completionTokens: totalCompletion,
            totalTokens: totalPrompt + totalCompletion,
          },
        };
      }
      throw new Error('Tool calling exceeded max rounds');
    } catch (err) {
      const fallback = diagnoseOffline(userPrompt);
      fallback.content = `> ⚠️ 在线模型调用失败（${err.message}），已自动回退离线规则引擎。\n\n${fallback.content}`;
      return fallback;
    }
  }
}
