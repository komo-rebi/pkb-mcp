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

  private constructor(
    name: ProjectName,
    sections: readonly SectionContent[],
    legacyText: string,
    createdAt: CreatedAt,
  ) {
    this.name = name;
    this.sections = sections;
    this.legacyText = legacyText;
    this.createdAt = createdAt;
  }

  /**
   * 新建输入入口（F-001）：名称校验（BR-003）+ 段落校验（BR-007/E-09）+ 按模板补齐空占位（BR-008）。
   * 校验失败抛 DomainError，由应用层转业务结果。
   */
  static create(
    rawName: string,
    rawSections: Record<string, unknown>,
    template: TemplateDefinition,
    createdAt: CreatedAt,
  ): Project {
    const name = ProjectName.create(rawName);
    const provided = validateSections(template, rawSections);
    assertAnySectionValue(provided);
    return new Project(name, fillByTemplate(template, provided), '', createdAt);
  }

  /** 仓储读路径入口（BR-005：手动文件宽容纳入，不重放新建校验）。仅供 adapter 使用。 */
  static restore(
    name: ProjectName,
    sections: readonly SectionContent[],
    legacyText: string,
    createdAt: CreatedAt,
  ): Project {
    return new Project(name, sections, legacyText, createdAt);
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
