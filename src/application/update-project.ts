import { Project } from '../domain/project.ts';
import { ProjectName } from '../domain/project-name.ts';
import { validateSections } from '../domain/section-content.ts';
import { assertWritable } from '../domain/directory-policy.ts';
import { DomainError } from '../domain/errors.ts';
import type { DomainErrorCode } from '../domain/errors.ts';
import type { ProjectRepository, StoredProject } from '../domain/port/project-repository.ts';
import type { KbMetaRepository } from '../domain/port/kb-meta-repository.ts';
import { WriteQueue } from './write-queue.ts';

/** 受管目录（PRD-2026-004 BR-G-013：项目数据 = 可更新档位）。 */
const PROJECTS_DIR = '01_Projects';

export interface UpdateSuccess {
  ok: true;
  name: string;
  location: string;
  /** 本次提交并落盘的段落名（按模板顺序）。 */
  updated: string[];
  /** 段落落盘情况（全部段落，含未动段），展示用。 */
  project: Project;
  /** 本次段落校验实际采用的模板文件名（BR-G-016 退回链解析结果）。 */
  resolvedTemplate: string;
}

export interface UpdateNotFound {
  ok: false;
  code: 'PROJECT_NOT_FOUND';
  message: string;
}

export interface UpdateRejected {
  ok: false;
  code: DomainErrorCode;
  message: string;
}

export type UpdateResult = UpdateSuccess | UpdateNotFound | UpdateRejected;

/**
 * 更新项目用例（PRD-2026-004 F-001，BR-G-014 部分更新语义）：
 * 权限断言（BR-G-013）→ 自举 → 定位项目（不存在 E-07）→ 按声明模板退回链定位校验模板
 * → 段落校验（未知段/类型不符；空映射拒绝）→ 聚合合并（提供段覆盖/未提及段不动/空值显式清空；
 * legacyText 保留；V1 首改补写模板声明）→ 原地覆盖落盘（写队列串行）。
 * 与 create 共用同一写队列：更新与创建并发时原子串行（AC-014）。
 */
export class UpdateProjectUseCase {
  private readonly repo: ProjectRepository;
  private readonly meta: KbMetaRepository;
  private readonly queue: WriteQueue;

  constructor(repo: ProjectRepository, meta: KbMetaRepository, queue: WriteQueue) {
    this.repo = repo;
    this.meta = meta;
    this.queue = queue;
  }

  async execute(rawName: string, rawSections: Record<string, unknown>): Promise<UpdateResult> {
    return this.queue.run(async () => {
      // BR-G-013：目录权限断言（F-002 权限模型的用例侧落地）
      assertWritable(PROJECTS_DIR, 'update');

      await this.meta.ensureReady();

      const name = ProjectName.trusted(rawName); // 查询口径：trim，不做新建严格校验
      const all = await this.repo.findAll();
      const hit: StoredProject | undefined = all.find((s) => s.project.name.equals(name));
      if (!hit) {
        return { ok: false, code: 'PROJECT_NOT_FOUND', message: '项目不存在' } satisfies UpdateNotFound;
      }

      // BR-G-016 退回链：文件声明模板 →（缺失/非法）当前生效模板 →（均缺失）写路径必须有模板参照，拒绝
      const declared = hit.project.templateRef
        ? await this.meta.readTemplateByName(hit.project.templateRef)
        : undefined;
      const active = await this.meta.readActiveTemplate();
      const resolved = declared ?? active;
      if (!resolved) {
        const path = await this.meta.expectedActivePath();
        return {
          ok: false,
          code: 'TEMPLATE_MISSING',
          message: `生效模板文件缺失：${path}`,
        } satisfies UpdateRejected;
      }

      // 显式清空语义：段落传空值 = 清空该段（AC-002），故不做 create 的 hasValue 全空判定；
      // 但空映射（{}）= 未提交任何段，无操作意义，拒绝（AC-006，E-09 同码）
      if (Object.keys(rawSections).length === 0) {
        return {
          ok: false,
          code: 'SECTIONS_ALL_EMPTY',
          message: '更新至少提交一个段落',
        } satisfies UpdateRejected;
      }

      // 段落校验（BR-G-007 同口径：未知段/类型不符拒绝，文案含合法段落列表）
      let updated;
      try {
        updated = validateSections(resolved.template, rawSections);
      } catch (e) {
        if (e instanceof DomainError) {
          return { ok: false, code: e.code, message: e.message } satisfies UpdateRejected;
        }
        throw e;
      }

      // 聚合合并：提供段覆盖、未提及段不动、legacyText 保留；V1 首改补写模板声明（AC-008）
      const project = hit.project.withUpdatedSections(updated, resolved.template, resolved.file);
      const location = await this.repo.save(project);
      return {
        ok: true,
        name: project.name.value,
        location,
        updated: updated.map((s) => s.name),
        project,
        resolvedTemplate: resolved.file,
      } satisfies UpdateSuccess;
    });
  }
}
