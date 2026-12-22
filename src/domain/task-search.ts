import type { DateRange } from './date-range.ts';
import type { Task } from './task.ts';

/**
 * 任务检索匹配规则（PRD-2026-003 BR-017，沿用 BR-004/BR-010 口径）：
 * 匹配范围 = 任务名称 + 各段落内容（含列表段条目）+ 手建自由文本 legacyText；
 * 子串包含、英文不区分大小写；关键词先 trim（通用输入规范）。
 * 创建时间不参与关键词匹配，仅参与 DateRange 过滤（withinTaskRange）。
 */
export function matchesTaskKeyword(task: Task, rawKeyword: string): boolean {
  const keyword = rawKeyword.trim().toLowerCase();
  if (keyword === '') {
    return false; // 空关键词由应用层先拒（E-04 口径），此处防御性返回不命中
  }
  if (task.name.value.toLowerCase().includes(keyword)) {
    return true;
  }
  if (task.legacyText.toLowerCase().includes(keyword)) {
    return true;
  }
  return task.sections.some((s) => s.asText().toLowerCase().includes(keyword));
}

/** 创建时间日期部分落在区间内（闭区间含边界，T-9 口径沿用）。无区间时恒真。 */
export function withinTaskRange(task: Task, range: DateRange | undefined): boolean {
  if (!range) {
    return true;
  }
  return range.contains(task.createdAt.datePart());
}
