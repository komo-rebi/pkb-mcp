import { TemplateDefinition } from './template.ts';

/**
 * 内置默认模板 v1（BR-009 自举的领域资产）：六段结构，PRD 模块 05 定义。
 * 仅段落结构归 domain；文件渲染格式归 adapter。
 */
export const DEFAULT_TEMPLATE_FILE = '项目模板-v1.md';

export function defaultTemplate(): TemplateDefinition {
  return TemplateDefinition.create([
    { name: '项目背景', type: 'text' },
    { name: '项目长期目标', type: 'text' },
    { name: '项目近期情况', type: 'list' },
    { name: '备注说明', type: 'text' },
    { name: '工作目录', type: 'text' },
    { name: '关联项目文档', type: 'text' },
  ]);
}
