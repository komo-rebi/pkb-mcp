import { domainError } from './errors.ts';
import type { SectionSpec, SectionType, TemplateDefinition } from './template.ts';

/** 段落内容：text 段为字符串；list 段为字符串数组（BR-007）。 */
export type SectionValue = string | readonly string[];

/** 结构化段落（domain-model「项目模板」的实例化内容）。 */
export class SectionContent {
  readonly name: string;
  readonly type: SectionType;
  readonly content: SectionValue;

  constructor(name: string, type: SectionType, content: SectionValue) {
    this.name = name;
    this.type = type;
    this.content = content;
  }

  /** 段落是否有有效内容（E-09 全空判定用；空段占位落盘不算有效）。 */
  hasValue(): boolean {
    if (this.type === 'list') {
      return (this.content as readonly string[]).length > 0;
    }
    return (this.content as string).trim() !== '';
  }

  /** 拼合为纯文本（关键词匹配 / 展示用）。 */
  asText(): string {
    if (this.type === 'list') {
      return (this.content as readonly string[]).join('\n');
    }
    return this.content as string;
  }
}

/**
 * BR-007 段落校验（F-001 处理规则②③）：
 * ① 段落名 trim 后与模板精确匹配，未知段落拒绝（E-08，文案含合法段落列表）
 * ② 值类型：list 段接受 string（转单元素数组）或 string[]；text 段仅接受 string，类型不符拒绝
 * ③ 字符串内容 trim；list 条目逐条 trim 并过滤空条目
 * 全空拒绝（E-09）由调用方对返回结果统一判定（本函数返回规范化段落，不做全空判定）。
 */
export function validateSections(
  template: TemplateDefinition,
  raw: Record<string, unknown>,
): SectionContent[] {
  const out: SectionContent[] = [];
  for (const [rawKey, rawValue] of Object.entries(raw)) {
    const spec: SectionSpec | undefined = template.specOf(rawKey);
    if (!spec) {
      throw domainError(
        'SECTION_UNKNOWN',
        `段落名不合法：${rawKey.trim()}；合法段落：${template.legalNames()}`,
      );
    }
    if (spec.type === 'text') {
      if (typeof rawValue !== 'string') {
        throw domainError(
          'SECTION_TYPE_MISMATCH',
          `段落「${spec.name}」为文本段，仅接受字符串内容`,
        );
      }
      out.push(new SectionContent(spec.name, 'text', rawValue.trim()));
    } else {
      const items =
        typeof rawValue === 'string'
          ? [rawValue] // 单字符串自动转单元素数组（BR-007 宽容口径）
          : Array.isArray(rawValue)
            ? rawValue
            : undefined;
      if (items === undefined || items.some((it) => typeof it !== 'string')) {
        throw domainError(
          'SECTION_TYPE_MISMATCH',
          `段落「${spec.name}」为列表段，接受字符串或字符串数组`,
        );
      }
      const cleaned = (items as string[]).map((it) => it.trim()).filter((it) => it !== '');
      out.push(new SectionContent(spec.name, 'list', cleaned));
    }
  }
  return out;
}

/** E-09：全部段落无有效内容时拒绝。 */
export function assertAnySectionValue(sections: readonly SectionContent[]): void {
  if (!sections.some((s) => s.hasValue())) {
    throw domainError('SECTIONS_ALL_EMPTY');
  }
}

/**
 * 按模板补齐缺失段为空占位（BR-008：未提供的可选项留空 / AC-003）。
 * 返回与模板段落顺序一致的完整段落集；已提供的段保留原内容，顺序按模板重排。
 */
export function fillByTemplate(
  template: TemplateDefinition,
  sections: readonly SectionContent[],
): SectionContent[] {
  const byName = new Map(sections.map((s) => [s.name, s]));
  return template.specs.map(
    (spec) => byName.get(spec.name) ?? new SectionContent(spec.name, spec.type, spec.type === 'list' ? [] : ''),
  );
}
