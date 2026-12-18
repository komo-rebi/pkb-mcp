import { CreateProjectUseCase } from './application/create-project.ts';
import { SearchProjectsUseCase } from './application/search-projects.ts';
import { WriteQueue } from './application/write-queue.ts';
import { MarkdownProjectRepository } from './adapter/markdown-project-repository.ts';
import { loadConfig } from './infra/config.ts';
import { log } from './infra/logger.ts';
import { createApp } from './interfaces/mcp/server.ts';

const config = loadConfig('config.json');
const repo = new MarkdownProjectRepository(config.projectsDir);
const queue = new WriteQueue();
const app = createApp({
  create: new CreateProjectUseCase(repo, queue),
  search: new SearchProjectsUseCase(repo),
  token: config.token,
});

app.listen(config.port, '127.0.0.1', () => {
  log(`pkb-mcp 服务已启动：http://127.0.0.1:${config.port}/mcp（仅本机回环，Bearer token 鉴权）`);
  log(`项目目录：${config.projectsDir}（不存在时将自动创建）`);
});
