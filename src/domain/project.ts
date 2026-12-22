import { CreatedAt } from './created-at.ts';
import { assertAnySectionValue, fillByTemplate, SectionContent, validateSections } from './section-content.ts';
import { ProjectName } from './project-name.ts';
import type { TemplateDefinition } from './template.ts';

/**
 * 项目聚合根（domain-model.md「项目」实体的代码化）。
 * 身份 = 项目名称，全局唯一（BR-001）；本期无状态流转（仅创建，无更新/删除）。
 *
 * V2 演进（tech-design 评审版）：描述由单值 ProjectDescription 改为
 * sections（结构化段落，按当前生效模板）+ legacyText（V1 旧格式文件 H1 后非段落正文，
 * 新建文件恒为空串）。BR-011/AC-014：旧文件缺段按空处理，不迁移。
 */
export class Project {
  readonly name: ProjectName;
  readonly sections: readonly SectionContent[];
  readonly legacyText: string;
  readonly createdAt: CreatedAt;
  /** F-003 模板声明：frontmatter template 字段值（模板文件名）；undefined = 无声明（V1 旧文件/字段缺失，宽容）。 */
  readonly templateRef: string | undefined;

  private constructor(
    name: ProjectName,
    sections: readonly SectionContent[],
    legacyText: string,
    createdAt: CreatedAt,
    templateRef: string | undefined,
  ) {
    this.name = name;
    this.sections = sections;
    this.legacyText = legacyText;
    this.createdAt = createdAt;
    this.templateRef = templateRef;
  }

  /**
   * 新建输入入口（F-001）：名称校验（BR-003）+ 段落校验（BR-007/E-09）+ 按模板补齐空占位（BR-008）。
   * templateRef = 建立时生效模板文件名（F-003：create 写入模板声明，AC-009）。
   * 校验失败抛 DomainError，由应用层转业务结果。
   */
  static create(
    rawName: string,
    rawSections: Record<string, unknown>,
    template: TemplateDefinition,
    createdAt: CreatedAt,
    templateRef: string,
  ): Project {
    const name = ProjectName.create(rawName);
    const provided = validateSections(template, rawSections);
    assertAnySectionValue(provided);
    return new Project(name, fillByTemplate(template, provided), '', createdAt, templateRef);
  }

  /** 仓储读路径入口（BR-005：手动文件宽容纳入，不重放新建校验）。仅供 adapter 使用。 */
  static restore(
    name: ProjectName,
    sections: readonly SectionContent[],
    legacyText: string,
    createdAt: CreatedAt,
    templateRef: string | undefined,
  ): Project {
    return new Project(name, sections, legacyText, createdAt, templateRef);
  }

  /**
   * F-001 更新（PRD-2026-004 BR-G-014 部分更新语义）：
   * 提供段覆盖、未提及段保持原样、段落传空值 = 显式清空；
   * legacyText 原样保留（BR-G-015 V1 向前兼容）；名称/创建时间不变（文件名稳定，原地覆盖）。
   * 模板声明：已有声明保留；无声明（V1 首次被更新）补写为校验所用模板文件名（AC-008）。
   * 段落校验由调用方完成（validateSections + 显式清空语义，不用 create 的 E-09 全空判定）。
   */
  withUpdatedSections(
    updated: readonly SectionContent[],
    template: TemplateDefinition,
    resolvedTemplateFile: string,
  ): Project {
    const byName = new Map(this.sections.map((s) => [s.name, s]));
    for (const section of updated) {
      byName.set(section.name, section);
    }
    const merged = fillByTemplate(template, [...byName.values()]);
    const ref = this.templateRef ?? resolvedTemplateFile;
    return new Project(this.name, merged, this.legacyText, this.createdAt, ref);
  }

  /**
   * F-004 改名（PRD-2026-005）：不可变替换名称，段落/legacyText/createdAt/templateRef 全部原样保留
   * （BR-G-017：改名不是新项目，created 不变）。文件重命名由仓储执行。
   */
  withName(newName: ProjectName): Project {
    return new Project(newName, this.sections, this.legacyText, this.createdAt, this.templateRef);
  }

  /** 拼合描述文本（重名拒绝展示 / 检索摘要兜底）：legacyText 在前，段落内容按顺序拼合。 */
  displayDescription(): string {
    const parts: string[] = [];
    if (this.legacyText.trim() !== '') {
      parts.push(this.legacyText.trim());
    }
    for (const section of this.sections) {
      const text = section.asText().trim();
      if (text !== '') {
        parts.push(`【${section.name}】${text}`);
      }
    }
    return parts.join('\n');
  }
}
