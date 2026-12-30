import { createApp } from './server.js';

const { server, config, repo } = createApp();

server.listen(config.port, config.host, () => {
  console.log(`[AuraOps] 光环智维控制面已启动: http://${config.host}:${config.port}`);
  if (repo.countUsers() === 0) {
    console.warn('[AuraOps] 注意：当前用户表为空。请通过环境变量 AURA_INIT_ADMIN_PASSWORD 启动以创建初始管理员（禁止硬编码默认密码）。');
  }
});

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    server.close(() => {
      repo.close();
      process.exit(0);
    });
  });
}
