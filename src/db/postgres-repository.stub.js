import { BaseRepository } from './repository.js';

/**
 * PostgreSQL 适配器骨架（用于后续 5~20+ 节点阶段平滑迁移）
 * 迁移时安装 pg，并在 src/config.js 设置 DB_DRIVER=postgres。
 */
export class PostgresRepository extends BaseRepository {
  constructor(connectionString) {
    super();
    this.connectionString = connectionString;
  }

  init() {
    throw new Error('PostgreSQL 驱动尚未启用；当前阶段请使用 DB_DRIVER=sqlite（WAL 模式）。');
  }
}
