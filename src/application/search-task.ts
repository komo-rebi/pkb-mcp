import { DateRange } from '../domain/date-range.ts';
import { DomainError } from '../domain/errors.ts';
import type { DomainErrorCode } from '../domain/errors.ts';
import { TaskStatus } from '../domain/task-status.ts';
import type { StoredTask } from '../domain/port/task-repository.ts';
import type { KbMetaRepository } from '../domain/port/kb-meta-repository.ts';
import { matchesTaskKeyword, withinTaskRange } from '../domain/task-search.ts';
import { WriteQueue } from './write-queue.ts';

/** 段落摘要（T-7 口径沿用：text 截 60 字符；list 前 3 条每条 30 字符）。 */
export interface TaskSectionSummary {
  name: string;
  type: 'text' | 'list';
  content: string;
}

export interface TaskSearchHit {
  name: string;
  status: string;
  /** 所属项目名称原文；独立任务为 undefined。 */
  project?: string;
  createdAt: string;
  sections: TaskSectionSummary[];
  legacyText: string;
  location: string;
}

export interface TaskSearchOk {
  ok: true;
  hits: TaskSearchHit[];
}

export interface TaskSearchRejected {
  ok: false;
  code: DomainErrorCode;
  message: string;
}

export type TaskSearchResult = TaskSearchOk | TaskSearchRejected;

/** 命中排序：创建时间降序，同时间按名称升序（V1 口径沿用）。 */
function byNewestFirst(a: StoredTask, b: StoredTask): number {
  const t = b.task.createdAt.at.getTime() - a.task.createdAt.at.getTime();
  if (t !== 0) {
    return t;
  }
  return a.task.name.value.localeCompare(b.task.name.value);
}

/** T-7 摘要口径：截断以 … 标注省略。 */
function truncate(text: string, max: number): string {
  const oneLine = text.replace(/\r?\n/g, ' ').trim();
  return oneLine.length > max ? `${oneLine.slice(0, max)}…` : oneLine;
}

function summarize(s: StoredTask): { sections: TaskSectionSummary[]; legacyText: string } {
  const sections = s.task.sections.map((sec) => {
    if (sec.type === 'list') {
      const items = sec.content as readonly string[];
      const taken = items.slice(0, 3).map((it) => truncate(it, 30));
      if (items.length > 3) {
        taken.push('…');
      }
      return { name: sec.name, type: sec.type, content: taken.join('；') };
    }
    return { name: sec.name, type: sec.type, content: truncate(sec.content as string, 60) };
  });
  return { sections, legacyText: truncate(s.task.legacyText, 60) };
}

/**
 * 任务检索用例（F-002，BR-017 四维交集）：
 * 至少一项参数（E-04 口径）→ 时间格式与区间校验（E-11/E-13 沿用）→ status 值域校验（E-15）→
 * 自举（幂等经队列）→ 关键词 ∩ 时间 ∩ 状态 ∩ 项目四维交集 → 全量返回不分页。
 * project 参数不做存在性校验（F-002 边界拍板：不存在返回空列表，T-17）。
 */
export class SearchTaskUseCase {
  private readonly repo: { findAll(): Promise<StoredTask[]> };
  private readonly meta: KbMetaRepository;
  private readonly queue: WriteQueue;

  constructor(repo: { findAll(): Promise<StoredTask[]> }, meta: KbMetaRepository, queue: WriteQueue) {
    this.repo = repo;
    this.meta = meta;
    this.queue = queue;
  }

  async execute(
    rawKeyword?: string,
    rawFrom?: string,
    rawTo?: string,
    rawStatus?: string,
    rawProject?: string,
  ): Promise<TaskSearchResult> {
    const keyword = (rawKeyword ?? '').trim();
    const statusInput = (rawStatus ?? '').trim();
    const project = (rawProject ?? '').trim();
    const hasKeyword = keyword !== '';
    const hasStatus = statusInput !== '';
    const hasProject = project !== '';
    const hasTime = (rawFrom ?? '').trim() !== '' || (rawTo ?? '').trim() !== '';
    if (!hasKeyword && !hasTime && !hasStatus && !hasProject) {
      return { ok: false, code: 'SEARCH_PARAM_EMPTY', message: '至少提供关键词/时间区间/状态/项目之一' };
    }
    let range: DateRange | undefined;
    try {
      range = hasTime ? DateRange.create(rawFrom, rawTo) : undefined;
      if (hasStatus) {
        TaskStatus.create(statusInput); // E-15 值域校验
      }
    } catch (e) {
      if (e instanceof DomainError) {
        return { ok: false, code: e.code, message: e.message } satisfies TaskSearchRejected;
      }
      throw e;
    }

    // 幂等自举经写队列（BR-009）；读路径本身不持锁
    await this.queue.run(() => this.meta.ensureReady());

    // BR-017 四维交集；project 按 projectRef 字符串精确匹配（T-17，不做存在性校验）
    const all = await this.repo.findAll();
    const hits = all
      .filter((s) => (hasKeyword ? matchesTaskKeyword(s.task, keyword) : true))
      .filter((s) => withinTaskRange(s.task, range))
      .filter((s) => (hasStatus ? s.task.statusValue() === statusInput : true))
      .filter((s) => (hasProject ? s.task.projectRef === project : true))
      .sort((a, b) => byNewestFirst(a, b))
      .map((s) => {
        const sum = summarize(s);
        const hit: TaskSearchHit = {
          name: s.task.name.value,
          status: s.task.statusValue(),
          createdAt: s.task.createdAt.full(),
          sections: sum.sections,
          legacyText: sum.legacyText,
          location: s.location,
        };
        if (s.task.projectRef !== undefined) {
          hit.project = s.task.projectRef;
        }
        return hit;
      });
    return { ok: true, hits } satisfies TaskSearchOk;
  }
}
