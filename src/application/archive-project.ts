import { ProjectName } from '../domain/project-name.ts';
import { assertWritable } from '../domain/directory-policy.ts';
import { nameConflictMessage } from '../domain/errors.ts';
import type { ProjectRepository, StoredProject } from '../domain/port/project-repository.ts';
import type { KbMetaRepository } from '../domain/port/kb-meta-repository.ts';
import { WriteQueue } from './write-queue.ts';

export interface ArchiveSuccess {
  ok: true;
  name: string;
  /** 归档区新位置。 */
  location: string;
  project: StoredProject['project'];
}

export interface LifecycleRejected {
  ok: false;
  code: string;
  message: string;
}
export type ArchiveResult = ArchiveSuccess | LifecycleRejected;

/**
 * 归档项目用例（PRD-2026-005 F-001）：
 * 权限断言（01_Projects 移出 + 90_Archive 移入，BR-G-019）→ 自举 → 活跃区定位（不存在 E-07）
 * → 归档区重名校验（BR-G-017/EX-008）→ 文件原样移动（BR-G-019 内容零修改）→ 成功。
 * 任何失败文件保持原位（原子性），写队列串行。
 */
export class ArchiveProjectUseCase {
  private readonly repo: ProjectRepository;
  private readonly meta: KbMetaRepository;
  private readonly queue: WriteQueue;

  constructor(repo: ProjectRepository, meta: KbMetaRepository, queue: WriteQueue) {
    this.repo = repo;
    this.meta = meta;
    this.queue = queue;
  }

  async execute(rawName: string): Promise<ArchiveResult> {
    return this.queue.run(async () => {
      assertWritable('01_Projects', 'move-out');
      assertWritable('90_Archive', 'move-in');

      await this.meta.ensureReady();

      const name = ProjectName.trusted(rawName);
      const active = await this.repo.findAll();
      const hit: StoredProject | undefined = active.find((s) => s.project.name.equals(name));
      if (!hit) {
        return { ok: false, code: 'PROJECT_NOT_FOUND', message: '项目不存在' } satisfies LifecycleRejected;
      }

      const archived = await this.repo.findAllArchived();
      if (archived.some((s) => s.project.name.equals(name))) {
        return {
          ok: false,
          code: 'NAME_CONFLICT',
          message: nameConflictMessage('归档区'),
        } satisfies LifecycleRejected;
      }

      const location = await this.repo.move(hit.location, '90_Archive');
      return {
        ok: true,
        name: hit.project.name.value,
        location,
        project: hit.project,
      } satisfies ArchiveSuccess;
    });
  }
}
