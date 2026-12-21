import { domainError } from './errors.ts';

/**
 * 目录权限模型（PRD-2026-004 F-002 / BR-G-013，domain-model「目录权限」值对象的代码化）。
 * 权限是架构决策：常量注册表写死于代码（用户拍板「代码中明确给出」），不提供运行时变更接口。
 * 删除能力在类型层不存在：仓储接口无 delete 方法，本模型亦无 DELETE 档位（BR-G-013）。
 */
export type DirectoryAccess = 'UPDATE_ALLOWED' | 'APPEND_ONLY' | 'READ_ONLY';

export type WriteOperation = 'create' | 'update';

/** 受管目录 → 操作档位。挂载即架构声明：新增目录须在此显式登记。 */
export const DIRECTORY_POLICIES: Readonly<Record<string, DirectoryAccess>> = {
  '01_Projects': 'UPDATE_ALLOWED',
  '99_Meta': 'READ_ONLY',
};

/** APPEND_ONLY 为预留档位（M4 工作日志/归档场景），本期无目录挂载。 */
const ACCESS_ALLOWS: Readonly<Record<DirectoryAccess, Readonly<Record<WriteOperation, boolean>>>> = {
  UPDATE_ALLOWED: { create: true, update: true },
  APPEND_ONLY: { create: true, update: false },
  READ_ONLY: { create: false, update: false },
};

/** 查询目录档位；未登记目录视为无权限（安全默认）。 */
export function accessOf(directory: string): DirectoryAccess | undefined {
  return DIRECTORY_POLICIES[directory];
}

/**
 * BR-G-013：写操作前的权限断言。
 * 未挂载目录 / 档位不允许该操作 → DIRECTORY_FORBIDDEN（应用层转业务结果，不向协议层抛异常）。
 */
export function assertWritable(directory: string, operation: WriteOperation): void {
  const access = DIRECTORY_POLICIES[directory];
  if (!access || !ACCESS_ALLOWS[access][operation]) {
    throw domainError('DIRECTORY_FORBIDDEN');
  }
}
