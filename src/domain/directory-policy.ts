import { domainError } from './errors.ts';

/**
 * 目录权限模型（PRD-2026-004 F-002 / BR-G-013，domain-model「目录权限」值对象的代码化）。
 * 权限是架构决策：常量注册表写死于代码（用户拍板「代码中明确给出」），不提供运行时变更接口。
 * 删除能力在类型层不存在：仓储接口无 delete 方法，本模型亦无 DELETE 档位（BR-G-013）。
 */
export type DirectoryAccess = 'UPDATE_ALLOWED' | 'APPEND_ONLY' | 'READ_ONLY';

export type WriteOperation = 'create' | 'update' | 'move-in' | 'move-out' | 'delete' | 'rename';

/** 受管目录 → 操作档位。挂载即架构声明：新增目录须在此显式登记。 */
export const DIRECTORY_POLICIES: Readonly<Record<string, DirectoryAccess>> = {
  '01_Projects': 'UPDATE_ALLOWED',
  '02_Tasks': 'UPDATE_ALLOWED', // PRD-2026-003 任务实体挂载（BR-G-013 回填：全局资产已确认，代码落位）
  '90_Archive': 'APPEND_ONLY',
  '99_Meta': 'READ_ONLY',
};

/**
 * 操作矩阵（PRD-2026-005 BR-G-019：APPEND_ONLY 落地语义 = 移入移出允许、区内禁改禁新建落位）。
 * create = 在区内新建落位（仅 UPDATE_ALLOWED）；move-in = 既有文件移入（append + 生命周期流转）。
 * APPEND_ONLY 允许 delete（两步制第二步，BR-G-018），禁止 update/rename（区内不可改）。
 */
const ACCESS_ALLOWS: Readonly<Record<DirectoryAccess, Readonly<Record<WriteOperation, boolean>>>> = {
  UPDATE_ALLOWED: { create: true, update: true, 'move-in': true, 'move-out': true, delete: false, rename: true },
  APPEND_ONLY: { create: false, update: false, 'move-in': true, 'move-out': true, delete: true, rename: false },
  READ_ONLY: { create: false, update: false, 'move-in': false, 'move-out': false, delete: false, rename: false },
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
