import type { StoredProject } from '../domain/port/project-repository.ts';
import { matchesKeyword } from '../domain/search.ts';

export interface SearchHit {
  name: string;
  createdAt: string;
  description: string;
  location: string;
}

export interface SearchOk {
  ok: true;
  hits: SearchHit[];
}

export interface SearchRejected {
  ok: false;
  code: 'KEYWORD_EMPTY';
  message: string;
}

export type SearchResult = SearchOk | SearchRejected;

/** 命中排序：创建时间降序，同时间按名称升序（访谈第 9 题口径）。 */
function byNewestFirst(a: StoredProject, b: StoredProject): number {
  const t = b.project.createdAt.at.getTime() - a.project.createdAt.at.getTime();
  if (t !== 0) {
    return t;
  }
  return a.project.name.value.localeCompare(b.project.name.value);
}

/** 检索项目用例（F-002）：BR-004 口径匹配；空关键词拒绝（E-04）；全量返回不分页。 */
export class SearchProjectsUseCase {
  private readonly repo: { findAll(): Promise<StoredProject[]> };

  constructor(repo: { findAll(): Promise<StoredProject[]> }) {
    this.repo = repo;
  }

  async execute(rawKeyword: string): Promise<SearchResult> {
    const keyword = rawKeyword.trim();
    if (keyword === '') {
      return { ok: false, code: 'KEYWORD_EMPTY', message: '关键词不能为空' };
    }
    const all = await this.repo.findAll();
    const hits = all
      .filter((s) => matchesKeyword(s.project, keyword))
      .sort(byNewestFirst)
      .map((s) => ({
        name: s.project.name.value,
        createdAt: s.project.createdAt.full(),
        description: s.project.description.value,
        location: s.location,
      }));
    return { ok: true, hits };
  }
}
