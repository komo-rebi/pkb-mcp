import { TemplateDefinition } from './template.ts';

/**
 * 内置默认任务模板 v1（PRD-2026-003 BR-016/T-12 自举的领域资产）：四段结构，
 * 均为 text 段（BR-016：任务模板四段均为文本段）。仅段落结构归 domain；文件渲染格式归 adapter。
 * 与项目模板同存 99_Meta/templates/，文件名即身份，多版本并存。
 */
export const DEFAULT_TASK_TEMPLATE_FILE = '任务模板-v1.md';

export function defaultTaskTemplate(): TemplateDefinition {
  return TemplateDefinition.create([
    { name: '目标', type: 'text' },
    { name: '当前进展', type: 'text' },
    { name: '下一步', type: 'text' },
    { name: '备注', type: 'text' },
  ]);
}
