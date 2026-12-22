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
  | 'DIRECTORY_FORBIDDEN'
  | 'NAME_CONFLICT'
  | 'PROJECT_NOT_ACTIVE'
  | 'CONFIRM_REQUIRED'
  | 'NAME_UNCHANGED'
  | 'TASK_NOT_FOUND'
  | 'STATUS_INVALID'
  | 'TRANSITION_ILLEGAL';

export class DomainError extends Error {
  readonly code: DomainErrorCode;

  constructor(code: DomainErrorCode, message: string) {
    super(message);
    this.name = 'DomainError';
    this.code = code;
  }
}

/** PRD 模块 11 异常文案（E-01/03/04/07~13 与 BR-003/007 对应；动态文案由 domain 规则函数拼接） */export const DOMAIN_MESSAGES: Readonly<Record<DomainErrorCode, string>> = {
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
  NAME_CONFLICT: '已存在同名项目',
  PROJECT_NOT_ACTIVE: '项目不在活跃区',
  CONFIRM_REQUIRED: '删除需显式确认（confirm: true）',
  NAME_UNCHANGED: '新名称与当前名称相同',
  PROJECT_NOT_FOUND: '项目不存在',
  DIRECTORY_FORBIDDEN: '目标目录为只读，禁止此写入操作',
  TASK_NOT_FOUND: '任务不存在',
  STATUS_INVALID: '状态值应为：待办/进行中/已完成/已取消',
  TRANSITION_ILLEGAL: '状态迁移不合法',
};

/**
 * 构造领域错误。message 缺省取固定文案表；动态文案（E-08 带段落列表、E-10 带路径等）
 * 由 domain 规则函数显式传入完整文案。
 */
export function domainError(code: DomainErrorCode, message?: string): DomainError {
  return new DomainError(code, message ?? DOMAIN_MESSAGES[code]);
}

/* ===== 生命周期动态文案（PRD-2026-005 EX-008~012，业务文案归 domain，由规则函数拼接） ===== */

/** EX-008：重名冲突文案带冲突区标注。 */
export function nameConflictMessage(zone: '活跃区' | '归档区'): string {
  return `已存在同名项目（${zone}）`;
}

/** EX-010：删除活跃区项目文案。 */
export const DELETE_ACTIVE_MESSAGE = '活跃区项目不可直接删除，请先归档';

/** EX-012：改名目标在归档区文案。 */
export const RENAME_ARCHIVED_MESSAGE = '归档区项目不可改名';

/** 归档区未命中文案（restore/rename/delete 的定位失败，区别于活跃区口径的「项目不存在」）。 */
export const ARCHIVED_MISS_MESSAGE = '项目不存在（归档区未命中）';

/* ===== 任务实体动态文案（PRD-2026-003 E-14/E-17，业务文案归 domain，由规则函数拼接） ===== */

/** E-14：任务不存在文案（get_task/update_task_status 定位失败）。 */
export function taskNotFoundMessage(name: string): string {
  return `任务不存在：${name}`;
}

/** E-17：create_task 关联项目不存在文案（BR-015）。 */
export function projectMissingMessage(name: string): string {
  return `项目不存在：${name}，请先创建项目或去掉 project 参数`;
}
