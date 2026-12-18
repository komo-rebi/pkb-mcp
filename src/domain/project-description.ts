import { domainError } from './errors.ts';

/** 项目描述值对象：trim 后必填非空（domain-model 数据业务约束 / E-07 / AC-014）。 */
export class ProjectDescription {
  readonly value: string;

  static create(raw: string): ProjectDescription {
    const value = raw.trim();
    if (value === '') {
      throw domainError('DESC_EMPTY');
    }
    return new ProjectDescription(value);
  }

  /** 仓储读路径入口：手动文件正文可能为空，宽容纳入（BR-005）。仅供 adapter 使用。 */
  static trusted(value: string): ProjectDescription {
    return new ProjectDescription(value.trim());
  }

  private constructor(value: string) {
    this.value = value;
  }
}
