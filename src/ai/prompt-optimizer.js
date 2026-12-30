const SCENARIO_TEMPLATES = {
  troubleshoot: {
    label: '运维排查',
    build(raw) {
      return `角色：资深 SRE 故障排查专家（精通 Linux / Docker / Prometheus / Loki / Nginx）。
目标：针对以下问题给出可执行、按优先级排序的根因排查与处置方案：
> ${raw}

输出要求：
1. 按 Google SRE 四大黄金信号（Latency / Traffic / Errors / Saturation）定位影响面；
2. 列出只读安全的排查命令（PromQL / LogQL / Shell）；
3. 明确区分「只读观察」与「变更操作」，所有变更必须给出回滚方案；
4. 禁止编造未经验证的监控数值或日志行。`;
    },
  },
  script: {
    label: '脚本生成',
    build(raw) {
      return `角色：高级自动化运维工程师（Bash / Ansible / Python）。
目标：编写幂等、生产安全的自动化脚本满足以下需求：
> ${raw}

约束条件：
1. Shell 脚本必须包含 \`set -euo pipefail\` 与清晰的退出码说明；
2. 涉及文件修改或服务重启前必须支持 \`--dry-run\` / \`--check\` 模式；
3. 敏感信息通过环境变量注入，禁止硬编码明文密码或密钥；
4. 提供最小化验证命令与回滚步骤。`;
    },
  },
  postmortem: {
    label: '故障复盘',
    build(raw) {
      return `角色：SRE 团队负责人（践行无指责复盘 Blameless Postmortem）。
目标：基于以下事件信息撰写结构化故障复盘报告：
> ${raw}

报告结构：
1. **事件摘要**（影响范围、持续时间、严重级别）；
2. **时间线（UTC+8）**（检测 → 响应 → 止血 → 恢复）；
3. **根因分析（5 Whys）**；
4. **做得好的地方 / 待改进项**；
5. **可执行整改清单**（责任人、截止时间、监控告警补充项）。`;
    },
  },
  writing: {
    label: '技术写作',
    build(raw) {
      return `角色：资深云原生技术架构师与技术作者。
目标：将以下主题整理为结构清晰、通俗易懂的技术文档：
> ${raw}

写作要求：
1. 结论先行，核心架构用简洁的文字或 Mermaid 图表达；
2. 区分小规模（2~3 台 VM / Docker Compose）与大规模（K3s / Kubernetes）适用边界；
3. 术语首次出现时附简明解释，避免空话与冗余修饰。`;
    },
  },
};

export function optimizePrompt(rawPrompt, scenario = 'troubleshoot') {
  const cleaned = String(rawPrompt || '').trim();
  if (!cleaned) {
    throw new Error('请输入原始提示词内容');
  }
  const tpl = SCENARIO_TEMPLATES[scenario] || SCENARIO_TEMPLATES.troubleshoot;
  return {
    scenario: SCENARIO_TEMPLATES[scenario] ? scenario : 'troubleshoot',
    label: tpl.label,
    original: cleaned,
    optimized: tpl.build(cleaned),
  };
}
