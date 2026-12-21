/**
 * 领域错误：message 即 PRD 模块 11 定义的用户提示文案（业务资产，归领域）。
 * 禁止在本文件之外拼接/改写业务文案（domain 内部规则函数拼动态文案除外）。
 */
export type DomainErrorCode =
  | 'NAME_EMPTY'
  | 'NAME_ILLEGAL'
  | 'NAME_TOO_LONG'
  | 'SECTION_UNKNOWN'
  | 'SECTIONS_ALL_EMPTY'
  | 'SECTION_TYPE_MISMATCH'
  | 'TEMPLATE_MISSING'
  | 'DATE_INVALID'
  | 'DATE_REVERSED'
  | 'SEARCH_PARAM_EMPTY'
  | 'PROJECT_NOT_FOUND'
  | 'DIRECTORY_FORBIDDEN';

export class DomainError extends Error {
  readonly code: DomainErrorCode;

  constructor(code: DomainErrorCode, message: string) {
    super(message);
    this.name = 'DomainError';
    this.code = code;
  }
}

/** PRD 模块 11 异常文案（E-01/03/04/07~13 与 BR-003/007 对应；动态文案由 domain 规则函数拼接） */
export const DOMAIN_MESSAGES: Readonly<Record<DomainErrorCode, string>> = {
  NAME_EMPTY: '项目名称不能为空',
  NAME_ILLEGAL: '项目名称含非法字符或超长',
  NAME_TOO_LONG: '项目名称含非法字符或超长',
  SECTION_UNKNOWN: '段落名不合法',
  SECTIONS_ALL_EMPTY: '至少提供一个段落的描述内容',
  SECTION_TYPE_MISMATCH: '段落内容类型不合法',
  TEMPLATE_MISSING: '生效模板文件缺失',
  DATE_INVALID: '时间格式应为 YYYY-MM-DD',
  DATE_REVERSED: '起始时间晚于截止时间',
  SEARCH_PARAM_EMPTY: '至少提供关键词或时间区间之一',
  PROJECT_NOT_FOUND: '项目不存在',
  DIRECTORY_FORBIDDEN: '目标目录为只读，禁止此写入操作',
};

/**
 * 构造领域错误。message 缺省取固定文案表；动态文案（E-08 带段落列表、E-10 带路径等）
 * 由 domain 规则函数显式传入完整文案。
 */
export function domainError(code: DomainErrorCode, message?: string): DomainError {
  return new DomainError(code, message ?? DOMAIN_MESSAGES[code]);
}
