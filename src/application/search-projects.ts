import { DateRange } from '../domain/date-range.ts';
import { DomainError } from '../domain/errors.ts';
import type { DomainErrorCode } from '../domain/errors.ts';
import type { StoredProject } from '../domain/port/project-repository.ts';
import type { KbMetaRepository } from '../domain/port/kb-meta-repository.ts';
import { matchesKeyword, withinRange } from '../domain/search.ts';
import { WriteQueue } from './write-queue.ts';

export interface SectionSummary {
  name: string;
  type: 'text' | 'list';
  content: string; // 摘要文本（T-7：text 截 60 字符；list 前 3 条每条 30 字符）
}

export interface SearchHit {
  name: string;
  createdAt: string;
  sections: SectionSummary[];
  legacyText: string;
  location: string;
  /** F-005：命中自归档区时为 true（默认检索仅活跃区，不出现本字段）。 */
  archived?: boolean;
}

export interface SearchOk {
  ok: true;
  hits: SearchHit[];
}

export interface SearchRejected {
  ok: false;
  code: DomainErrorCode;
  message: string;
}

export type SearchResult = SearchOk | SearchRejected;

/** 命中排序：创建时间降序，同时间按名称升序（V1 口径沿用）。 */
function byNewestFirst(a: StoredProject, b: StoredProject): number {
  const t = b.project.createdAt.at.getTime() - a.project.createdAt.at.getTime();
  if (t !== 0) {
    return t;
  }
  return a.project.name.value.localeCompare(b.project.name.value);
}

/** T-7 摘要口径：截断以 … 标注省略。 */
function truncate(text: string, max: number): string {
  const oneLine = text.replace(/\r?\n/g, ' ').trim();
  return oneLine.length > max ? `${oneLine.slice(0, max)}…` : oneLine;
}

function summarize(s: StoredProject): { sections: SectionSummary[]; legacyText: string } {
  const sections = s.project.sections.map((sec) => {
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
  return { sections, legacyText: truncate(s.project.legacyText, 60) };
}

/**
 * 检索项目用例（F-002，V2 增强时间过滤）：
 * 参数校验（BR-010：关键词与时间至少一项；E-11 格式；E-13 倒置）→
 * 自举（BR-009，幂等入队）→ 关键词匹配 ∩ 创建时间过滤 → 全量返回不分页。
 */
export class SearchProjectsUseCase {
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

  async execute(rawKeyword: string, rawFrom?: string, rawTo?: string, includeArchived?: boolean): Promise<SearchResult> {
    const keyword = rawKeyword.trim();
    const hasKeyword = keyword !== '';
    const hasTime = (rawFrom ?? '').trim() !== '' || (rawTo ?? '').trim() !== '';
    if (!hasKeyword && !hasTime) {
      return { ok: false, code: 'SEARCH_PARAM_EMPTY', message: '至少提供关键词或时间区间之一' };
    }
    let range: DateRange | undefined;
    try {
      range = hasTime ? DateRange.create(rawFrom, rawTo) : undefined;
    } catch (e) {
      if (e instanceof DomainError) {
        return { ok: false, code: e.code, message: e.message };
      }
      throw e;
    }

    // 幂等自举经写队列（BR-009）；读路径本身不持锁
    await this.queue.run(() => this.meta.ensureReady());

    // F-005：默认仅活跃区；includeArchived=true 时归档区并入，归档项标 archived（排序同规则混排）
    const active = await this.repo.findAll();
    const archived = includeArchived === true ? await this.repo.findAllArchived() : [];
    const all = [
      ...active.map((s) => ({ ...s, archived: false as const })),
      ...archived.map((s) => ({ ...s, archived: true as const })),
    ];
    const hits = all
      .filter((s) => (hasKeyword ? matchesKeyword(s.project, keyword) : true))
      .filter((s) => withinRange(s.project, range))
      .sort((a, b) => byNewestFirst(a, b))
      .map((s) => {
        const sum = summarize(s);
        const hit: SearchHit = {
          name: s.project.name.value,
          createdAt: s.project.createdAt.full(),
          sections: sum.sections,
          legacyText: sum.legacyText,
          location: s.location,
        };
        if (s.archived) {
          hit.archived = true;
        }
        return hit;
      });
    return { ok: true, hits };
  }
}
