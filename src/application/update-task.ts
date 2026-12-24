import { Task } from '../domain/task.ts';
import { TaskName } from '../domain/task-name.ts';
import { validateSections } from '../domain/section-content.ts';
import { assertWritable } from '../domain/directory-policy.ts';
import { DomainError } from '../domain/errors.ts';
import type { DomainErrorCode } from '../domain/errors.ts';
import { taskNotFoundMessage } from '../domain/errors.ts';
import type { TaskRepository, StoredTask } from '../domain/port/task-repository.ts';
import type { KbMetaRepository } from '../domain/port/kb-meta-repository.ts';
import { WriteQueue } from './write-queue.ts';

/** 受管目录（PRD-2026-003 BR-G-013 挂载：任务数据 = 可更新档位）。 */
const TASKS_DIR = '02_Tasks';

export interface UpdateTaskContentSuccess {
  ok: true;
  name: string;
  /** 当前状态（原样回显：段落更新不动状态，状态流转走 update_task_status）。 */
  status: string;
  location: string;
  /** 本次提交并落盘的段落名（按模板顺序）。 */
  updated: string[];
  /** 段落落盘情况（全部段落，含未动段），展示用。 */
  task: Task;
  /** 本次段落校验实际采用的模板文件名（BR-G-016 任务退回链解析结果）。 */
  resolvedTemplate: string;
}

export interface UpdateTaskContentNotFound {
  ok: false;
  code: 'TASK_NOT_FOUND';
  message: string;
}

export interface UpdateTaskContentRejected {
  ok: false;
  code: DomainErrorCode;
  message: string;
}

export type UpdateTaskContentResult =
  | UpdateTaskContentSuccess
  | UpdateTaskContentNotFound
  | UpdateTaskContentRejected;

/**
 * 任务段落更新用例（F-005，BR-G-014 部分更新语义对称沿用 update_project）：
 * 权限断言（BR-G-013）→ 自举 → 定位任务（不存在 E-14）→ 按声明任务模板退回链定位校验模板
 * → 段落校验（未知段/类型不符；空映射拒绝）→ 聚合合并（提供段覆盖/未提及段不动/空值显式清空；
 * legacyText/status/projectRef 保留；无声明首改补写任务模板声明）→ 原地覆盖落盘（写队列串行）。
 * 与 create/update_status 共用同一写队列：并发时原子串行。
 */
export class UpdateTaskUseCase {
  private readonly repo: TaskRepository;
  private readonly meta: KbMetaRepository;
  private readonly queue: WriteQueue;

  constructor(repo: TaskRepository, meta: KbMetaRepository, queue: WriteQueue) {
    this.repo = repo;
    this.meta = meta;
    this.queue = queue;
  }

  async execute(rawName: string, rawSections: Record<string, unknown>): Promise<UpdateTaskContentResult> {
    return this.queue.run(async () => {
      // BR-G-013：目录权限断言（F-002 权限模型的用例侧落地）
      assertWritable(TASKS_DIR, 'update');

      await this.meta.ensureReady();

      // E-14：任务存在校验（BR-005/013 名称解析口径）
      const name = TaskName.trusted(rawName);
      const all: StoredTask[] = await this.repo.findAll();
      const hit = all.find((s) => s.task.name.equals(name));
      if (!hit) {
        return {
          ok: false,
          code: 'TASK_NOT_FOUND',
          message: taskNotFoundMessage(name.value),
        } satisfies UpdateTaskContentNotFound;
      }

      // BR-G-016 任务退回链：文件声明任务模板 →（缺失/非法）当前生效任务模板 →（均缺失）写路径必须有模板参照，拒绝
      const declared = hit.task.templateRef
        ? await this.meta.readTemplateByName(hit.task.templateRef)
        : undefined;
      const active = await this.meta.readActiveTaskTemplate();
      const resolved = declared ?? active;
      if (!resolved) {
        const path = await this.meta.expectedTaskActivePath();
        return {
          ok: false,
          code: 'TEMPLATE_MISSING',
          message: `生效任务模板文件缺失：${path}`,
        } satisfies UpdateTaskContentRejected;
      }

      // 显式清空语义：段落传空值 = 清空该段，故不做 create 的全空判定；
      // 但空映射（{}）= 未提交任何段，无操作意义，拒绝（同 update_project E-09 口径）
      if (Object.keys(rawSections).length === 0) {
        return {
          ok: false,
          code: 'SECTIONS_ALL_EMPTY',
          message: '更新至少提交一个段落',
        } satisfies UpdateTaskContentRejected;
      }

      // 段落校验（BR-016 沿用 BR-G-007：未知段/类型不符拒绝，文案含合法段落列表）
      let updated;
      try {
        updated = validateSections(resolved.template, rawSections);
      } catch (e) {
        if (e instanceof DomainError) {
          return { ok: false, code: e.code, message: e.message } satisfies UpdateTaskContentRejected;
        }
        throw e;
      }

      // 聚合合并：提供段覆盖、未提及段不动、legacyText/status/projectRef 保留；无声明首改补写声明
      const task = hit.task.withUpdatedSections(updated, resolved.template, resolved.file);
      const location = await this.repo.save(task);
      return {
        ok: true,
        name: task.name.value,
        status: task.statusValue(),
        location,
        updated: updated.map((s) => s.name),
        task,
        resolvedTemplate: resolved.file,
      } satisfies UpdateTaskContentSuccess;
    });
  }
}
