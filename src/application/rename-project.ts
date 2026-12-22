import { ProjectName } from '../domain/project-name.ts';
import { assertWritable } from '../domain/directory-policy.ts';
import { DomainError, DOMAIN_MESSAGES, RENAME_ARCHIVED_MESSAGE } from '../domain/errors.ts';
import type { ProjectRepository, StoredProject } from '../domain/port/project-repository.ts';
import type { KbMetaRepository } from '../domain/port/kb-meta-repository.ts';
import { WriteQueue } from './write-queue.ts';
import type { LifecycleRejected } from './archive-project.ts';

/** F-004 成功消息固定附带引用提醒（PRD-2026-005 §F-004 ①：引用不自动更新）。 */
export const RENAME_REMINDER = '旧名在其他项目文档中的引用不会自动更新，需自行检查';

export interface RenameSuccess {
  ok: true;
  oldName: string;
  newName: string;
  location: string;
  /** 固定提醒：引用不自动更新。 */
  reminder: string;
  project: StoredProject['project'];
}

export type RenameResult = RenameSuccess | LifecycleRejected;

/**
 * 改名项目用例（PRD-2026-005 F-004，原子变更）：
 * 权限断言（仅 01_Projects 可改名，归档区 APPEND_ONLY 禁改）→ 自举 → 活跃区定位
 * （归档区命中 → EX-012 不可改名；否则 E-07）→ 新名严格校验（create 口径，NAME_* 系）
 * → 新旧相同拒绝（EX-012）→ 两区全局唯一校验（BR-G-017，排除自身）
 * → 聚合 withName + 仓储 rename（内容+文件名一次完成，失败保持原状）→ 成功 + 引用提醒。
 */
export class RenameProjectUseCase {
  private readonly repo: ProjectRepository;
  private readonly meta: KbMetaRepository;
  private readonly queue: WriteQueue;

  constructor(repo: ProjectRepository, meta: KbMetaRepository, queue: WriteQueue) {
    this.repo = repo;
    this.meta = meta;
    this.queue = queue;
  }

  async execute(rawName: string, rawNewName: string): Promise<RenameResult> {
    return this.queue.run(async () => {
      assertWritable('01_Projects', 'rename');

      await this.meta.ensureReady();

      const name = ProjectName.trusted(rawName);

      // 新名严格校验（create 口径）：空/非法/超长（NAME_* 系，AC-008 的 NAME_INVALID 落码）
      let newName: ProjectName;
      try {
        newName = ProjectName.create(rawNewName);
      } catch (e) {
        if (e instanceof DomainError) {
          return { ok: false, code: e.code, message: e.message } satisfies LifecycleRejected;
        }
        throw e;
      }

      const active = await this.repo.findAll();
      const hit: StoredProject | undefined = active.find((s) => s.project.name.equals(name));
      if (!hit) {
        const archived = await this.repo.findAllArchived();
        if (archived.some((s) => s.project.name.equals(name))) {
          return {
            ok: false,
            code: 'PROJECT_NOT_ACTIVE',
            message: RENAME_ARCHIVED_MESSAGE,
          } satisfies LifecycleRejected;
        }
        return { ok: false, code: 'PROJECT_NOT_FOUND', message: '项目不存在' } satisfies LifecycleRejected;
      }

      if (newName.equals(hit.project.name)) {
        return {
          ok: false,
          code: 'NAME_UNCHANGED',
          message: DOMAIN_MESSAGES.NAME_UNCHANGED,
        } satisfies LifecycleRejected;
      }

      // BR-G-017 两区唯一性（排除自身）
      const others = active.filter((s) => s !== hit).map((s) => s.project.name);
      const archivedNames = (await this.repo.findAllArchived()).map((s) => s.project.name);
      try {
        ProjectName.assertGloballyUnique(others, archivedNames, newName);
      } catch (e) {
        if (e instanceof DomainError) {
          return { ok: false, code: e.code, message: e.message } satisfies LifecycleRejected;
        }
        throw e;
      }

      const renamed = hit.project.withName(newName);
      const location = await this.repo.rename(hit.location, renamed);
      return {
        ok: true,
        oldName: hit.project.name.value,
        newName: renamed.name.value,
        location,
        reminder: RENAME_REMINDER,
        project: renamed,
      } satisfies RenameSuccess;
    });
  }
}
