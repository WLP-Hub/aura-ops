import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

/**
 * Ansible 安全执行器
 * 约束：仅允许执行 playbooks 目录内的白名单 .yml 文件；非干跑变更强制 confirmed === true。
 */
export class AnsibleRunner {
  constructor(config) {
    this.config = config;
  }

  listPlaybooks() {
    try {
      if (!fs.existsSync(this.config.ansiblePlaybooksDir)) return [];
      return fs.readdirSync(this.config.ansiblePlaybooksDir)
        .filter((f) => f.endsWith('.yml') || f.endsWith('.yaml'))
        .sort();
    } catch {
      return [];
    }
  }

  readInventoryPreview() {
    try {
      if (!fs.existsSync(this.config.ansibleInventoryPath)) return '';
      return fs.readFileSync(this.config.ansibleInventoryPath, 'utf8');
    } catch {
      return '';
    }
  }

  async run({ playbook, targetLimit = 'all', dryRun = true, confirmed = false }) {
    const safeName = path.basename(String(playbook || ''));
    const allowed = this.listPlaybooks();
    if (!allowed.includes(safeName)) {
      throw new Error(`非法或未授权的 Playbook: ${safeName}`);
    }
    if (!dryRun && confirmed !== true) {
      throw new Error('非干跑变更操作强制要求 confirmed: true 二次确认');
    }

    const safeLimit = /^[a-zA-Z0-9._,-]+$/.test(targetLimit) ? targetLimit : 'all';
    const playbookPath = path.join(this.config.ansiblePlaybooksDir, safeName);
    const args = ['-i', this.config.ansibleInventoryPath, playbookPath, '--limit', safeLimit];
    if (dryRun) args.push('--check');

    try {
      const { stdout, stderr } = await execFileAsync('ansible-playbook', args, { timeout: 30000 });
      return {
        status: 'ok',
        dryRun,
        output: [stdout, stderr].filter(Boolean).join('\n').slice(0, 8000),
      };
    } catch (err) {
      if (err.code === 'ENOENT') {
        return {
          status: 'simulated',
          dryRun,
          output: `[AuraOps] 当前宿主未安装 ansible-playbook CLI，已记录预检命令：\nansible-playbook ${args.join(' ')}`,
        };
      }
      return {
        status: 'error',
        dryRun,
        output: String(err.stderr || err.message || err).slice(0, 4000),
      };
    }
  }
}
