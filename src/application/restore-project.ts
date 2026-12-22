import { ProjectName } from '../domain/project-name.ts';
import { assertWritable } from '../domain/directory-policy.ts';
import { ARCHIVED_MISS_MESSAGE, nameConflictMessage } from '../domain/errors.ts';
import type { ProjectRepository, StoredProject } from '../domain/port/project-repository.ts';
import type { KbMetaRepository } from '../domain/port/kb-meta-repository.ts';
import { WriteQueue } from './write-queue.ts';
import type { LifecycleRejected } from './archive-project.ts';

export interface RestoreSuccess {
  ok: true;
  name: string;
  /** 活跃区新位置。 */
  location: string;
  project: StoredProject['project'];
}

export type RestoreResult = RestoreSuccess | LifecycleRejected;

/**
 * 恢复项目用例（PRD-2026-005 F-002，误归档纠错）：
 * 权限断言（90_Archive 移出 + 01_Projects 移入）→ 自举 → 归档区定位（未命中 E-07 归档口径）
 * → 活跃区重名校验（BR-G-017/EX-008：同名项目已在活跃区重建过则拒绝）→ 文件原样移回 → 成功。
 */
export class RestoreProjectUseCase {
  private readonly repo: ProjectRepository;
  private readonly meta: KbMetaRepository;
  private readonly queue: WriteQueue;

  constructor(repo: ProjectRepository, meta: KbMetaRepository, queue: WriteQueue) {
    this.repo = repo;
    this.meta = meta;
    this.queue = queue;
  }

  async execute(rawName: string): Promise<RestoreResult> {
    return this.queue.run(async () => {
      assertWritable('90_Archive', 'move-out');
      assertWritable('01_Projects', 'move-in');

      await this.meta.ensureReady();

      const name = ProjectName.trusted(rawName);
      const archived = await this.repo.findAllArchived();
      const hit: StoredProject | undefined = archived.find((s) => s.project.name.equals(name));
      if (!hit) {
        return {
          ok: false,
          code: 'PROJECT_NOT_FOUND',
          message: ARCHIVED_MISS_MESSAGE,
        } satisfies LifecycleRejected;
      }

      const active = await this.repo.findAll();
      if (active.some((s) => s.project.name.equals(name))) {
        return {
          ok: false,
          code: 'NAME_CONFLICT',
          message: nameConflictMessage('活跃区'),
        } satisfies LifecycleRejected;
      }

      const location = await this.repo.move(hit.location, '01_Projects');
      return {
        ok: true,
        name: hit.project.name.value,
        location,
        project: hit.project,
      } satisfies RestoreSuccess;
    });
  }
}
