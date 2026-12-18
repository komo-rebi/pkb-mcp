/**
 * 领域错误：message 即 PRD 模块 11 定义的用户提示文案（业务资产，归领域）。
 * 禁止在本文件之外拼接/改写业务文案。
 */
export type DomainErrorCode =
  | 'NAME_EMPTY'
  | 'NAME_ILLEGAL'
  | 'NAME_TOO_LONG'
  | 'DESC_EMPTY'
  | 'KEYWORD_EMPTY';

export class DomainError extends Error {
  readonly code: DomainErrorCode;

  constructor(code: DomainErrorCode, message: string) {
    super(message);
    this.name = 'DomainError';
    this.code = code;
  }
}

/** PRD 模块 11 异常文案（E-01/03/04/07 与 BR-003 对应） */
export const DOMAIN_MESSAGES: Readonly<Record<DomainErrorCode, string>> = {
  NAME_EMPTY: '项目名称不能为空',
  NAME_ILLEGAL: '项目名称含非法字符或超长',
  NAME_TOO_LONG: '项目名称含非法字符或超长',
  DESC_EMPTY: '项目描述不能为空',
  KEYWORD_EMPTY: '关键词不能为空',
};

export function domainError(code: DomainErrorCode): DomainError {
  return new DomainError(code, DOMAIN_MESSAGES[code]);
}
