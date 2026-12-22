import { ProjectName } from './project-name.ts';

/**
 * 任务名称值对象（PRD-2026-003 BR-012：任务域独立名称空间，与项目名称空间互不冲突）。
 * 校验与比较口径与 ProjectName 逐条一致（BR-003 trim 非空/≤100/无文件系统非法字符；
 * equals trim+英文不区分大小写），实现委托 ProjectName 校验——规则不二处维护。
 * 类型独立于 ProjectName：两名称空间在类型层不可混用（BR-012/G-017 边界的编译期保证）。
 */
export class TaskName {
  readonly value: string;

  /** 新建输入入口：严格校验（BR-003，委托 ProjectName 单一来源）。 */
  static create(raw: string): TaskName {
    const base = ProjectName.create(raw);
    return new TaskName(base.value);
  }

  /** 仓储读路径/查询入口（BR-005：手动文件宽容纳入，查询入参只 trim）。仅供 adapter 与查询用例使用。 */
  static trusted(value: string): TaskName {
    return new TaskName(value.trim());
  }

  private constructor(value: string) {
    this.value = value;
  }

  /** BR-012 口径：trim 后比较，英文不区分大小写（仅同类 TaskName 间比较，类型层隔离项目名称空间）。 */
  equals(other: TaskName): boolean {
    return this.value.toLowerCase() === other.value.toLowerCase();
  }
}
