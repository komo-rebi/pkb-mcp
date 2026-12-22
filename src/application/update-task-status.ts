import { TaskName } from '../domain/task-name.ts';
import { TaskStatus } from '../domain/task-status.ts';
import { assertWritable } from '../domain/directory-policy.ts';
import { DomainError } from '../domain/errors.ts';
import type { DomainErrorCode } from '../domain/errors.ts';
import { taskNotFoundMessage } from '../domain/errors.ts';
import type { TaskRepository, StoredTask } from '../domain/port/task-repository.ts';
import { WriteQueue } from './write-queue.ts';

/** 受管目录（PRD-2026-003 BR-G-013 挂载：任务数据 = 可更新档位）。 */
const TASKS_DIR = '02_Tasks';

export interface UpdateTaskStatusSuccess {
  ok: true;
  name: string;
  /** 流转后的新状态（四态之一）。 */
  status: string;
  location: string;
}

export interface UpdateTaskStatusRejected {
  ok: false;
  code: DomainErrorCode;
  message: string;
}

export type UpdateTaskStatusResult = UpdateTaskStatusSuccess | UpdateTaskStatusRejected;

/**
 * 任务状态流转用例（F-004）：
 * 权限断言（BR-G-013）→ 任务存在校验（E-14）→ status 值域校验（E-15，TaskStatus.create）
 * → 迁移合法性校验（E-16，BR-014 迁移表 TaskStatus.transitionTo）→ withStatus 不可变替换
 * → save 全量渲染重写（T-15：其余内容不动由聚合不可变性保证）。
 * 全程独占写队列（与项目写用例共用同一实例，跨实体写互斥）；非法迁移时文件不变更。
 */
export class UpdateTaskStatusUseCase {
  private readonly repo: TaskRepository;
  private readonly queue: WriteQueue;

  constructor(repo: TaskRepository, queue: WriteQueue) {
    this.repo = repo;
    this.queue = queue;
  }

  async execute(rawName: string, rawStatus: string): Promise<UpdateTaskStatusResult> {
    return this.queue.run(async () => {
      // BR-G-013：目录权限断言（用例入口，与项目侧同源）
      assertWritable(TASKS_DIR, 'update');

      // E-14：任务存在校验（BR-005/013 名称解析口径）
      const name = TaskName.trusted(rawName);
      const all: StoredTask[] = await this.repo.findAll();
      const hit = all.find((s) => s.task.name.equals(name));
      if (!hit) {
        return {
          ok: false,
          code: 'TASK_NOT_FOUND',
          message: taskNotFoundMessage(name.value),
        } satisfies UpdateTaskStatusRejected;
      }

      // E-15：status 值域校验（非法不触碰文件）
      let target: TaskStatus;
      try {
        target = TaskStatus.create(rawStatus);
      } catch (e) {
        if (e instanceof DomainError) {
          return { ok: false, code: e.code, message: e.message } satisfies UpdateTaskStatusRejected;
        }
        throw e;
      }

      // E-16：迁移合法性校验（BR-014 迁移表；非法流转拒绝，文件不变更）
      let next: TaskStatus;
      try {
        next = hit.task.status.transitionTo(target);
      } catch (e) {
        if (e instanceof DomainError) {
          return { ok: false, code: e.code, message: e.message } satisfies UpdateTaskStatusRejected;
        }
        throw e;
      }

      // T-15：聚合不可变替换 + save 全量渲染重写（sections/legacyText/createdAt/声明字段原样）
      const updated = hit.task.withStatus(next);
      const location = await this.repo.save(updated);
      return { ok: true, name: updated.name.value, status: next.value, location } satisfies UpdateTaskStatusSuccess;
    });
  }
}
