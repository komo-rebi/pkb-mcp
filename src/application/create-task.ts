import { Task } from '../domain/task.ts';
import { CreatedAt } from '../domain/created-at.ts';
import { DomainError } from '../domain/errors.ts';
import type { DomainErrorCode } from '../domain/errors.ts';
import { projectMissingMessage } from '../domain/errors.ts';
import { assertWritable } from '../domain/directory-policy.ts';
import { ProjectName } from '../domain/project-name.ts';
import type { ProjectRepository, StoredProject } from '../domain/port/project-repository.ts';
import type { TaskRepository, StoredTask } from '../domain/port/task-repository.ts';
import type { KbMetaRepository } from '../domain/port/kb-meta-repository.ts';
import { WriteQueue } from './write-queue.ts';

/** 受管目录（PRD-2026-003 BR-G-013 挂载：任务数据 = 可更新档位）。 */
const TASKS_DIR = '02_Tasks';

export interface CreateTaskSuccess {
  ok: true;
  location: string;
  task: Task;
}

export interface CreateTaskDuplicate {
  ok: false;
  code: 'DUPLICATE_NAME';
  message: string;
  existing: { name: string; createdAt: string; status: string; location: string };
}

export interface CreateTaskRejected {
  ok: false;
  code: DomainErrorCode | 'DUPLICATE_NAME';
  message: string;
}

export type CreateTaskResult = CreateTaskSuccess | CreateTaskDuplicate | CreateTaskRejected;

const DUPLICATE_MESSAGE = '已存在同名任务';

/**
 * 新建任务用例（F-001）：
 * 权限断言（BR-G-013）→ 自举（BR-009/T-12）→ 任务模板定位（BR-016）→
 * BR-015 项目存在性校验（跨聚合编排，活跃区可定位为准，T-17）→ 聚合构造校验
 * （BR-003/012 名称、BR-016 沿用 BR-007 段落；T-16 无全空拒绝）→
 * BR-012 查重（trim+英文不分大小写，任务域独立名称空间）→ 落盘（BR-013/T-10）。
 * 全程独占写队列（与项目写用例共用同一实例，跨实体写互斥）。
 */
export class CreateTaskUseCase {
  private readonly repo: TaskRepository;
  private readonly projects: { findAll(): Promise<StoredProject[]> };
  private readonly meta: KbMetaRepository;
  private readonly queue: WriteQueue;

  constructor(
    repo: TaskRepository,
    projects: { findAll(): Promise<StoredProject[]> },
    meta: KbMetaRepository,
    queue: WriteQueue,
  ) {
    this.repo = repo;
    this.projects = projects;
    this.meta = meta;
    this.queue = queue;
  }

  async execute(
    rawName: string,
    rawSections: Record<string, unknown>,
    rawProject?: string,
  ): Promise<CreateTaskResult> {
    return this.queue.run(async () => {
      // BR-G-013：目录权限断言（用例入口，与项目侧同源）
      assertWritable(TASKS_DIR, 'create');

      // BR-009/T-12：元数据幂等自举（含任务指针行与默认任务模板）
      await this.meta.ensureReady();
      // BR-016：读当前生效任务模板；任务行缺失或文件缺失 → E-10 拒绝（AC-008）
      const active = await this.meta.readActiveTaskTemplate();
      if (!active) {
        const path = await this.meta.expectedTaskActivePath();
        return {
          ok: false,
          code: 'TEMPLATE_MISSING',
          message: `生效模板文件缺失：${path}`,
        } satisfies CreateTaskRejected;
      }

      // BR-015：带 project 时项目必须已存在（活跃区 01_Projects 可定位为准，归档不算，T-17）
      const projectRef = (rawProject ?? '').trim();
      if (projectRef !== '') {
        const candidate = ProjectName.trusted(projectRef);
        const projects = await this.projects.findAll();
        const found = projects.some((s) => s.project.name.equals(candidate));
        if (!found) {
          return {
            ok: false,
            code: 'PROJECT_NOT_FOUND',
            message: projectMissingMessage(projectRef),
          } satisfies CreateTaskRejected;
        }
      }

      // 聚合构造即校验（BR-003 / BR-016 沿用 BR-007；T-16 无全空拒绝），失败转业务结果
      let task: Task;
      try {
        task = Task.create(rawName, rawSections, active.template, CreatedAt.now(), active.file, projectRef || undefined);
      } catch (e) {
        if (e instanceof DomainError) {
          return { ok: false, code: e.code, message: e.message } satisfies CreateTaskRejected;
        }
        throw e;
      }

      // BR-012 查重：任务域唯一（trim+英文不区分大小写），与项目名称空间互不冲突
      const all: StoredTask[] = await this.repo.findAll();
      const duplicate = all.find((s) => s.task.name.equals(task.name));
      if (duplicate) {
        return {
          ok: false,
          code: 'DUPLICATE_NAME',
          message: DUPLICATE_MESSAGE,
          existing: {
            name: duplicate.task.name.value,
            createdAt: duplicate.task.createdAt.full(),
            status: duplicate.task.statusValue(),
            location: duplicate.location,
          },
        } satisfies CreateTaskDuplicate;
      }
      const location = await this.repo.save(task);
      return { ok: true, location, task } satisfies CreateTaskSuccess;
    });
  }
}
