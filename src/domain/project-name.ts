import { domainError, nameConflictMessage } from './errors.ts';

/**
 * 项目名称值对象。
 * 校验收敛在构造（BR-003）：trim 后非空、长度 ≤100、不含文件系统非法字符。
 * 唯一性比较口径（BR-001，V1.0.3）：trim 后比较，英文不区分大小写。
 */
const ILLEGAL_CHARS = '\\/:*?"<>|';
const MAX_LENGTH = 100;

export class ProjectName {
  readonly value: string;

  /** 新建输入入口：严格校验（E-01/E-03/AC-004/AC-013）。 */
  static create(raw: string): ProjectName {
    const value = raw.trim();
    if (value === '') {
      throw domainError('NAME_EMPTY');
    }
    for (const ch of ILLEGAL_CHARS) {
      if (value.includes(ch)) {
        throw domainError('NAME_ILLEGAL');
      }
    }
    if (value.length > MAX_LENGTH) {
      throw domainError('NAME_TOO_LONG');
    }
    return new ProjectName(value);
  }

  /** 仓储读路径入口（BR-005：手动创建文件宽容纳入，不重放新建校验）。仅供 adapter 使用。 */
  static trusted(value: string): ProjectName {
    return new ProjectName(value.trim());
  }

  private constructor(value: string) {
    this.value = value;
  }

  /** BR-001 口径：trim 后比较，英文不区分大小写。 */
  equals(other: ProjectName): boolean {
    return this.value.toLowerCase() === other.value.toLowerCase();
  }

  /**
   * BR-G-017 名称全局唯一：活跃区 + 归档区合并视为唯一名称空间。
   * 冲突 → NAME_CONFLICT，文案标注冲突区（EX-008）。
   * 自身命中不算冲突（调用方排除自身，rename 场景）。
   */
  static assertGloballyUnique(
    active: readonly ProjectName[],
    archived: readonly ProjectName[],
    candidate: ProjectName,
  ): void {
    if (active.some((n) => n.equals(candidate))) {
      throw domainError('NAME_CONFLICT', nameConflictMessage('活跃区'));
    }
    if (archived.some((n) => n.equals(candidate))) {
      throw domainError('NAME_CONFLICT', nameConflictMessage('归档区'));
    }
  }
}
