/**
 * 模板定义值对象（domain-model「项目模板」的代码化，BR-006）：
 * 段落结构 = 有序段落规格数组；多版本文件并存，同一时刻仅一个生效。
 * 段落名匹配口径（T-6）：trim 后精确匹配（模板段落名为中文，不做大小写折叠）。
 */
export type SectionType = 'text' | 'list';

export interface SectionSpec {
  readonly name: string;
  readonly type: SectionType;
}

export class TemplateDefinition {
  readonly specs: readonly SectionSpec[];

  static create(specs: readonly SectionSpec[]): TemplateDefinition {
    if (specs.length === 0) {
      throw new Error('模板至少定义一个段落');
    }
    const seen = new Set<string>();
    for (const spec of specs) {
      const name = spec.name.trim();
      if (name === '') {
        throw new Error('模板段落名不能为空');
      }
      const key = name;
      if (seen.has(key)) {
        throw new Error(`模板段落名重复：${name}`);
      }
      seen.add(key);
      if (spec.type !== 'text' && spec.type !== 'list') {
        throw new Error(`模板段落类型非法：${name}（应为 text 或 list）`);
      }
    }
    return new TemplateDefinition(specs);
  }

  private constructor(specs: readonly SectionSpec[]) {
    this.specs = specs;
  }

  /** BR-007：sections 键 trim 后与模板段落名精确匹配。 */
  specOf(rawName: string): SectionSpec | undefined {
    const key = rawName.trim();
    return this.specs.find((s) => s.name === key);
  }

  /** 合法段落名列表（E-08 提示用）。 */
  legalNames(): string {
    return this.specs.map((s) => s.name).join('、');
  }
}
