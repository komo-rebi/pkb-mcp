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
  /** T-8 降级提示：生效模板缺失时按文件实际段落返回，附提示行。 */
  degraded?: string;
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
  private readonly repo: { findAll(): Promise<StoredProject[]> };
  private readonly meta: KbMetaRepository;
  private readonly queue: WriteQueue;

  constructor(repo: { findAll(): Promise<StoredProject[]> }, meta: KbMetaRepository, queue: WriteQueue) {
    this.repo = repo;
    this.meta = meta;
    this.queue = queue;
  }

  async execute(rawName: string): Promise<GetResult> {
    const name = ProjectName.trusted(rawName); // 查询入参 trim；不做新建严格校验（查询口径）

    // 幂等自举经写队列（BR-009）；读路径本身不持锁
    await this.queue.run(() => this.meta.ensureReady());
    const active = await this.meta.readActiveTemplate();

    const all = await this.repo.findAll();
    const hit = all.find((s) => s.project.name.equals(name));
    if (!hit) {
      return { ok: false, code: 'PROJECT_NOT_FOUND', message: '项目不存在' };
    }

    let sections: GetSection[];
    let degraded: string | undefined;
    if (active) {
      const filled = fillByTemplate(
        active.template,
        hit.project.sections,
      );
      sections = filled.map((s) => ({ name: s.name, type: inferType(s), content: s.content }));
    } else {
      // T-8：配置存在但模板文件被删——按文件实际段落返回，附降级提示
      degraded = '生效模板文件缺失，以下为文件实际段落（无模板参照补齐）';
      sections = hit.project.sections.map((s) => ({ name: s.name, type: inferType(s), content: s.content }));
    }

    return {
      ok: true,
      name: hit.project.name.value,
      createdAt: hit.project.createdAt.full(),
      location: hit.location,
      sections,
      legacyText: hit.project.legacyText,
      degraded,
    };
  }
}
