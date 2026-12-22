import { ProjectName } from '../domain/project-name.ts';
import { SectionContent } from '../domain/section-content.ts';
import type { SectionType } from '../domain/template.ts';
import { fillByTemplate } from '../domain/section-content.ts';
import type { StoredProject } from '../domain/port/project-repository.ts';
import type { KbMetaRepository } from '../domain/port/kb-meta-repository.ts';
import { WriteQueue } from './write-queue.ts';

export interface GetSection {
  name: string;
  type: SectionType;
  content: string | readonly string[];
}

export interface GetOk {
  ok: true;
  name: string;
  createdAt: string;
  location: string;
  sections: GetSection[];
  legacyText: string;
  /** F-003：本次补齐实际采用的模板文件名（BR-G-016 退回链解析结果）。 */
  template?: string;
  /** T-8 降级提示：声明与生效模板均缺失时按文件实际段落返回，附提示行。 */
  degraded?: string;
  /** F-005：命中自归档区时为 true（活跃区命中不出现本字段）。 */
  archived?: boolean;
}

export interface GetNotFound {
  ok: false;
  code: 'PROJECT_NOT_FOUND';
  message: string;
}

export type GetResult = GetOk | GetNotFound;

/** 推断段落类型（读路径宽容口径）：内容可全部解析为 "- " 行 → list，否则 text。 */
function inferType(section: SectionContent): SectionType {
  return section.type;
}

/**
 * 项目详情用例（F-003，新增）：按名称定位（BR-005 口径）→ 未命中 E-07 →
 * 命中则按当前生效模板补齐缺失段为空（BR-011）；
 * 生效模板缺失时按文件实际段落返回并附降级提示（T-8，读路径尽力而为）。
 */
export class GetProjectUseCase {
  private readonly repo: { findAll(): Promise<StoredProject[]>; findAllArchived(): Promise<StoredProject[]> };
  private readonly meta: KbMetaRepository;
  private readonly queue: WriteQueue;

  constructor(
    repo: { findAll(): Promise<StoredProject[]>; findAllArchived(): Promise<StoredProject[]> },
    meta: KbMetaRepository,
    queue: WriteQueue,
  ) {
    this.repo = repo;
    this.meta = meta;
    this.queue = queue;
  }

  async execute(rawName: string): Promise<GetResult> {
    const name = ProjectName.trusted(rawName); // 查询入参 trim；不做新建严格校验（查询口径）

    // 幂等自举经写队列（BR-009）；读路径本身不持锁
    await this.queue.run(() => this.meta.ensureReady());

    // F-005：活跃区优先；未命中查归档区，归档命中带标注（防调用方误判不存在而重建同名项目）
    const activeProjects = await this.repo.findAll();
    let hit = activeProjects.find((s) => s.project.name.equals(name));
    let archivedHit = false;
    if (!hit) {
      const archived = await this.repo.findAllArchived();
      hit = archived.find((s) => s.project.name.equals(name));
      archivedHit = hit !== undefined;
    }
    if (!hit) {
      return { ok: false, code: 'PROJECT_NOT_FOUND', message: '项目不存在' };
    }

    // F-003/BR-G-016 按声明读回退回链：
    // 文件声明模板 →（缺失/非法）当前生效模板 →（均缺失）按文件实际段落显示不补齐（T-8 宽容兑底）
    const declared = hit.project.templateRef
      ? await this.meta.readTemplateByName(hit.project.templateRef)
      : undefined;
    const active = await this.meta.readActiveTemplate();
    const resolved = declared ?? active;

    let sections: GetSection[];
    let degraded: string | undefined;
    if (resolved) {
      const filled = fillByTemplate(resolved.template, hit.project.sections);
      sections = filled.map((s) => ({ name: s.name, type: inferType(s), content: s.content }));
    } else {
      // T-8：声明与生效模板均缺失——按文件实际段落返回，附降级提示
      degraded = '模板声明与生效模板均缺失，以下为文件实际段落（无模板参照补齐）';
      sections = hit.project.sections.map((s) => ({ name: s.name, type: inferType(s), content: s.content }));
    }

    const result: GetOk = {
      ok: true,
      name: hit.project.name.value,
      createdAt: hit.project.createdAt.full(),
      location: hit.location,
      sections,
      legacyText: hit.project.legacyText,
      template: resolved?.file,
      degraded,
    };
    if (archivedHit) {
      result.archived = true;
    }
    return result;
  }
}
