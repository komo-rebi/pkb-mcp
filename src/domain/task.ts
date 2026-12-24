import { CreatedAt } from './created-at.ts';
import { TaskName } from './task-name.ts';
import { TaskStatus } from './task-status.ts';
import type { TaskStatusValue } from './task-status.ts';
import { fillByTemplate, SectionContent, validateSections } from './section-content.ts';
import type { TemplateDefinition } from './template.ts';

/**
 * 任务聚合根（PRD-2026-003，globals/domain-model「任务聚合」的代码化）。
 * 身份 = 任务名称（TaskName，trim+英文不区分大小写，BR-012 任务域独立名称空间）。
 * 字段：status（四态，新建恒「待办」，BR-013）、sections（复用 V2 结构化段落）、
 * legacyText（手建自由文本兼容位，新建恒空串）、createdAt、templateRef（004 模板声明沿用）、
 * projectRef（所属项目名称原文，独立任务 undefined——跨聚合纯文本弱引用，不持对象引用，T-17）。
 *
 * 与 Project.create 的两点差异（tech-design T-16）：① sections 可选，全缺合法（AC-001 仅名称
 * 提交成功，不做 E-09 全空拒绝）；② 初始 status 恒为「待办」（BR-013）。
 */
export class Task {
  readonly name: TaskName;
  readonly status: TaskStatus;
  readonly sections: readonly SectionContent[];
  readonly legacyText: string;
  readonly createdAt: CreatedAt;
  /** F-003/004 模板声明：frontmatter template 字段值（模板文件名）；undefined = 无声明（宽容）。 */
  readonly templateRef: string | undefined;
  /** BR-013 project 字段原文；独立任务 undefined（字段省略）。 */
  readonly projectRef: string | undefined;

  private constructor(
    name: TaskName,
    status: TaskStatus,
    sections: readonly SectionContent[],
    legacyText: string,
    createdAt: CreatedAt,
    templateRef: string | undefined,
    projectRef: string | undefined,
  ) {
    this.name = name;
    this.status = status;
    this.sections = sections;
    this.legacyText = legacyText;
    this.createdAt = createdAt;
    this.templateRef = templateRef;
    this.projectRef = projectRef;
  }

  /**
   * 新建输入入口（F-001）：名称校验（BR-003）+ 段落校验（BR-016 沿用 BR-007：未知段 E-08、
   * 类型不符拒绝；T-16 无全空拒绝）+ 按模板补齐空占位（BR-008 口径沿用）。
   * templateRef = 建立时生效任务模板文件名；projectRef = 所属项目名称原文（独立任务 undefined）。
   * 校验失败抛 DomainError，由应用层转业务结果。
   */
  static create(
    rawName: string,
    rawSections: Record<string, unknown>,
    template: TemplateDefinition,
    createdAt: CreatedAt,
    templateRef: string,
    projectRef: string | undefined,
  ): Task {
    const name = TaskName.create(rawName);
    const provided = validateSections(template, rawSections);
    return new Task(name, TaskStatus.todo(), fillByTemplate(template, provided), '', createdAt, templateRef, projectRef);
  }

  /** 仓储读路径入口（BR-005：手动文件宽容纳入，不重放新建校验；T-13 status 已由 adapter 兜底）。仅供 adapter 使用。 */
  static restore(
    name: TaskName,
    status: TaskStatus,
    sections: readonly SectionContent[],
    legacyText: string,
    createdAt: CreatedAt,
    templateRef: string | undefined,
    projectRef: string | undefined,
  ): Task {
    return new Task(name, status, sections, legacyText, createdAt, templateRef, projectRef);
  }

  /**
   * 状态流转（F-004/T-15）：不可变替换 status，其余字段（sections/legacyText/createdAt/
   * templateRef/projectRef）原样——「其余内容不动」（AC-009）的落码保证。
   * 迁移合法性由调用方先经 TaskStatus.transitionTo 校验（BR-014 规则归 TaskStatus）。
   * 名称/创建时间无变更入口（PRD 5.2 非目标）。
   */
  withStatus(next: TaskStatus): Task {
    return new Task(this.name, next, this.sections, this.legacyText, this.createdAt, this.templateRef, this.projectRef);
  }

  /**
   * F-005 任务段落更新（BR-G-014 部分更新语义对称沿用 update_project）：
   * 提供段覆盖、未提及段保持原样、段落传空值 = 显式清空；
   * legacyText 原样保留；status/projectRef/createdAt 原样——状态流转走 update_task_status
   * 专用工具，两个写入口不交叉（口径分离，段落更新不动状态）。
   * 名称不变（文件名稳定，原地覆盖）；模板声明：已有声明保留，无声明（手建/旧文件首次
   * 被更新）补写为校验所用任务模板文件名（AC-008 同口径）。段落校验由调用方完成
   * （validateSections + 显式清空语义，不用 create 的全空判定）。
   */
  withUpdatedSections(
    updated: readonly SectionContent[],
    template: TemplateDefinition,
    resolvedTemplateFile: string,
  ): Task {
    const byName = new Map(this.sections.map((s) => [s.name, s]));
    for (const section of updated) {
      byName.set(section.name, section);
    }
    const merged = fillByTemplate(template, [...byName.values()]);
    const ref = this.templateRef ?? resolvedTemplateFile;
    return new Task(this.name, this.status, merged, this.legacyText, this.createdAt, ref, this.projectRef);
  }

  /** 状态字面值（检索/详情展示用）。 */
  statusValue(): TaskStatusValue {
    return this.status.value;
  }

  /** 拼合描述文本（重名拒绝展示/检索摘要兜底）：legacyText 在前，段落内容按顺序拼合（口径同 Project）。 */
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
