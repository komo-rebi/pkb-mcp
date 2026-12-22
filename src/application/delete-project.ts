import { ProjectName } from '../domain/project-name.ts';
import { assertWritable } from '../domain/directory-policy.ts';
import { ARCHIVED_MISS_MESSAGE, DELETE_ACTIVE_MESSAGE, DOMAIN_MESSAGES } from '../domain/errors.ts';
import type { ProjectRepository, StoredProject } from '../domain/port/project-repository.ts';
import type { KbMetaRepository } from '../domain/port/kb-meta-repository.ts';
import { WriteQueue } from './write-queue.ts';
import type { LifecycleRejected } from './archive-project.ts';

export interface DeleteSuccess {
  ok: true;
  name: string;
  /** 被删文件的归档区位置（审计留痕用）。 */
  removedFrom: string;
}

export type DeleteResult = DeleteSuccess | LifecycleRejected;

/**
 * 删除项目用例（PRD-2026-005 F-003，两步制 BR-G-018）：
 * 权限断言（仅 90_Archive 可删）→ 自举 → confirm 显式校验（EX-009，缺失/非 true 拒绝）
 * → 归档区定位（未命中：活跃区有 → EX-010 提示先归档；否则 E-07）
 * → 彻底删除文件（不可逆）→ 成功。
 * 活跃区项目结构性删不掉（两步制防线）；调用方（AI）须先获得用户确认（工具描述强制，AC-012）。
 */
export class DeleteProjectUseCase {
  private readonly repo: ProjectRepository;
  private readonly meta: KbMetaRepository;
  private readonly queue: WriteQueue;

  constructor(repo: ProjectRepository, meta: KbMetaRepository, queue: WriteQueue) {
    this.repo = repo;
    this.meta = meta;
    this.queue = queue;
  }

  async execute(rawName: string, confirm: boolean): Promise<DeleteResult> {
    return this.queue.run(async () => {
      assertWritable('90_Archive', 'delete');

      await this.meta.ensureReady();

      if (confirm !== true) {
        return {
          ok: false,
          code: 'CONFIRM_REQUIRED',
          message: DOMAIN_MESSAGES.CONFIRM_REQUIRED,
        } satisfies LifecycleRejected;
      }

      const name = ProjectName.trusted(rawName);
      const archived = await this.repo.findAllArchived();
      const hit: StoredProject | undefined = archived.find((s) => s.project.name.equals(name));
      if (!hit) {
        // 两步制定位：归档区没有 → 若活跃区有，按 EX-010 提示先归档；否则常规不存在
        const active = await this.repo.findAll();
        if (active.some((s) => s.project.name.equals(name))) {
          return {
            ok: false,
            code: 'PROJECT_NOT_ACTIVE',
            message: DELETE_ACTIVE_MESSAGE,
          } satisfies LifecycleRejected;
        }
        return {
          ok: false,
          code: 'PROJECT_NOT_FOUND',
          message: ARCHIVED_MISS_MESSAGE,
        } satisfies LifecycleRejected;
      }

      await this.repo.remove(hit.location);
      return {
        ok: true,
        name: hit.project.name.value,
        removedFrom: hit.location,
      } satisfies DeleteSuccess;
    });
  }
}
