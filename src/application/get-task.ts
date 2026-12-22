import { TaskName } from '../domain/task-name.ts';
import { taskNotFoundMessage } from '../domain/errors.ts';
import type { SectionType } from '../domain/template.ts';
import { fillByTemplate } from '../domain/section-content.ts';
import type { StoredTask } from '../domain/port/task-repository.ts';
import type { KbMetaRepository } from '../domain/port/kb-meta-repository.ts';
import { WriteQueue } from './write-queue.ts';

export interface GetTaskSection {
  name: string;
  type: SectionType;
  content: string | readonly string[];
}

export interface GetTaskOk {
  ok: true;
  name: string;
  status: string;
  /** 所属项目名称原文；独立任务为 undefined。 */
  project?: string;
  createdAt: string;
  location: string;
  sections: GetTaskSection[];
  legacyText: string;
  /** 本次补齐实际采用的模板文件名（BR-G-016 退回链解析结果）。 */
  template?: string;
  /** 降级提示：声明与生效任务模板均缺失时按文件实际段落返回。 */
  degraded?: string;
}

export interface GetTaskNotFound {
  ok: false;
  code: 'TASK_NOT_FOUND';
  message: string;
}

export type GetTaskResult = GetTaskOk | GetTaskNotFound;

/**
 * 任务详情用例（F-003，BR-018）：按名称定位（BR-005/013 口径）→ 未命中 E-14 →
 * 命中则按模板退回链补齐缺失段为空标注：文件声明任务模板 →（缺失/非法）当前生效任务模板
 * →（均缺失）按文件实际段落返回附降级提示（读路径尽力而为，同项目侧 T-8 口径）。
 * frontmatter status 已由仓储按 T-13 兜底（缺失/非法 → 待办）。
 */
export class GetTaskUseCase {
  private readonly repo: { findAll(): Promise<StoredTask[]> };
  private readonly meta: KbMetaRepository;
  private readonly queue: WriteQueue;

  constructor(repo: { findAll(): Promise<StoredTask[]> }, meta: KbMetaRepository, queue: WriteQueue) {
    this.repo = repo;
    this.meta = meta;
    this.queue = queue;
  }

  async execute(rawName: string): Promise<GetTaskResult> {
    const name = TaskName.trusted(rawName); // 查询入参 trim；不做新建严格校验（查询口径）

    // 幂等自举经写队列（BR-009/T-12）；读路径本身不持锁
    await this.queue.run(() => this.meta.ensureReady());

    const all = await this.repo.findAll();
    const hit = all.find((s) => s.task.name.equals(name));
    if (!hit) {
      return { ok: false, code: 'TASK_NOT_FOUND', message: taskNotFoundMessage(name.value) } satisfies GetTaskNotFound;
    }

    // BR-G-016 按声明读回退回链（任务模板与项目模板同存 99_Meta/templates/，readTemplateByName 复用）
    const declared = hit.task.templateRef ? await this.meta.readTemplateByName(hit.task.templateRef) : undefined;
    const active = await this.meta.readActiveTaskTemplate();
    const resolved = declared ?? active;

    let sections: GetTaskSection[];
    let degraded: string | undefined;
    if (resolved) {
      // BR-018：缺失段标注为空（fillByTemplate 补齐空占位）
      const filled = fillByTemplate(resolved.template, hit.task.sections);
      sections = filled.map((s) => ({ name: s.name, type: s.type, content: s.content }));
    } else {
      // 声明与生效任务模板均缺失——按文件实际段落返回，附降级提示
      degraded = '模板声明与生效任务模板均缺失，以下为文件实际段落（无模板参照补齐）';
      sections = hit.task.sections.map((s) => ({ name: s.name, type: s.type, content: s.content }));
    }

    const result: GetTaskOk = {
      ok: true,
      name: hit.task.name.value,
      status: hit.task.statusValue(),
      createdAt: hit.task.createdAt.full(),
      location: hit.location,
      sections,
      legacyText: hit.task.legacyText,
      template: resolved?.file,
      degraded,
    };
    if (hit.task.projectRef !== undefined) {
      result.project = hit.task.projectRef;
    }
    return result;
  }
}
