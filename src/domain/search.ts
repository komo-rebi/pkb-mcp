import type { DateRange } from './date-range.ts';
import type { Project } from './project.ts';

/**
 * 检索口径规则（BR-004 / BR-010）：
 * 匹配范围 = 项目名称 + 各段落内容（含列表段条目，AC-016）+ 旧文件自由文本 legacyText；
 * 子串包含、英文不区分大小写；关键词先 trim（模块 07 通用输入规范）。
 * 创建时间不参与关键词匹配，仅参与 DateRange 过滤（withinRange）。
 */
export function matchesKeyword(project: Project, rawKeyword: string): boolean {
  const keyword = rawKeyword.trim().toLowerCase();
  if (keyword === '') {
    return false; // 空关键词由应用层先拒（E-04/BR-010），此处防御性返回不命中
  }
  if (project.name.value.toLowerCase().includes(keyword)) {
    return true;
  }
  if (project.legacyText.toLowerCase().includes(keyword)) {
    return true;
  }
  return project.sections.some((s) => s.asText().toLowerCase().includes(keyword));
}

/** BR-010/T-9：创建时间日期部分落在区间内（闭区间含边界）。无区间时恒真。 */
export function withinRange(project: Project, range: DateRange | undefined): boolean {
  if (!range) {
    return true;
  }
  return range.contains(project.createdAt.datePart());
}
