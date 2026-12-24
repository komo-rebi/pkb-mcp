import { join, dirname } from 'node:path';
import { CreateProjectUseCase } from './application/create-project.ts';
import { SearchProjectsUseCase } from './application/search-projects.ts';
import { GetProjectUseCase } from './application/get-project.ts';
import { UpdateProjectUseCase } from './application/update-project.ts';
import { ArchiveProjectUseCase } from './application/archive-project.ts';
import { RestoreProjectUseCase } from './application/restore-project.ts';
import { DeleteProjectUseCase } from './application/delete-project.ts';
import { RenameProjectUseCase } from './application/rename-project.ts';
import { CreateTaskUseCase } from './application/create-task.ts';
import { UpdateTaskUseCase } from './application/update-task.ts';
import { SearchTaskUseCase } from './application/search-task.ts';
import { GetTaskUseCase } from './application/get-task.ts';
import { UpdateTaskStatusUseCase } from './application/update-task-status.ts';
import { WriteQueue } from './application/write-queue.ts';
import { MarkdownProjectRepository } from './adapter/markdown-project-repository.ts';
import { MarkdownTaskRepository } from './adapter/markdown-task-repository.ts';
import { KbMetaMarkdownRepository } from './adapter/kb-meta-markdown-repository.ts';
import { loadConfig } from './infra/config.ts';
import { log } from './infra/logger.ts';
import { createApp } from './interfaces/mcp/server.ts';

const config = loadConfig('config.json');
// 归档目录 = 项目目录同级 90_Archive（PRD-2026-005：目录名与位置为固定业务规则，不做配置项）
const archiveDir = join(dirname(config.projectsDir), '90_Archive');
// 任务目录 = 项目目录同级 02_Tasks（PRD-2026-003 T-12：固定业务规则，不做配置项）
const tasksDir = join(dirname(config.projectsDir), '02_Tasks');
const repo = new MarkdownProjectRepository(config.projectsDir, archiveDir);
const taskRepo = new MarkdownTaskRepository(tasksDir);
const meta = new KbMetaMarkdownRepository(config.metaDir);
// 同一 WriteQueue 实例：项目侧与任务侧写用例共用（跨实体写也互斥，tech-design 实现口径）
const queue = new WriteQueue();
const app = createApp({
  create: new CreateProjectUseCase(repo, meta, queue),
  search: new SearchProjectsUseCase(repo, meta, queue),
  get: new GetProjectUseCase(repo, meta, queue),
  update: new UpdateProjectUseCase(repo, meta, queue),
  archive: new ArchiveProjectUseCase(repo, meta, queue),
  restore: new RestoreProjectUseCase(repo, meta, queue),
  del: new DeleteProjectUseCase(repo, meta, queue),
  rename: new RenameProjectUseCase(repo, meta, queue),
  createTask: new CreateTaskUseCase(taskRepo, repo, meta, queue),
  updateTask: new UpdateTaskUseCase(taskRepo, meta, queue),
  searchTask: new SearchTaskUseCase(taskRepo, meta, queue),
  getTask: new GetTaskUseCase(taskRepo, meta, queue),
  updateTaskStatus: new UpdateTaskStatusUseCase(taskRepo, queue),
  token: config.token,
});

app.listen(config.port, '127.0.0.1', () => {
  log(`pkb-mcp 服务已启动：http://127.0.0.1:${config.port}/mcp（仅本机回环，Bearer token 鉴权）`);
  log(`项目目录：${config.projectsDir}（不存在时将自动创建）`);
  log(`任务目录：${tasksDir}（02_Tasks，UPDATE_ALLOWED 档位，BR-G-013）`);
  log(`归档目录：${archiveDir}（90_Archive，APPEND_ONLY 档位，BR-G-019）`);
  log(`元数据目录：${config.metaDir}（kb-config/模板缺失时自动自举，BR-009）`);
});
