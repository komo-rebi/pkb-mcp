import type { Project } from './project.ts';

/**
 * 检索口径规则（BR-004）：项目名称+项目描述做子串包含匹配，
 * 英文不区分大小写；创建时间不参与匹配。关键词先 trim（模块 07 通用输入规范）。
 */
export function matchesKeyword(project: Project, rawKeyword: string): boolean {
  const keyword = rawKeyword.trim().toLowerCase();
  if (keyword === '') {
    return false; // 空关键词由接口层先拒（E-04），此处防御性返回不命中
  }
  return (
    project.name.value.toLowerCase().includes(keyword) ||
    project.description.value.toLowerCase().includes(keyword)
  );
}
