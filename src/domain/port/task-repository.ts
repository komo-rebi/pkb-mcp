import type { Task } from '../task.ts';

/** 落盘后的任务：聚合 + 存储位置引用（路径是存储概念，随仓储返回，不进聚合）。 */
export interface StoredTask {
  task: Task;
  location: string;
}

/**
 * 任务仓储端口（PRD-2026-003，领域定义需求，adapter 满足）。
 * findAll = 02_Tasks 全量扫描（手建文件宽容纳入，BR-005 口径）；save = tmp+rename 原子写。
 * 不设 move/remove/rename：任务无归档/删除/改名（PRD 5.2 非目标，流转到已取消即为终态）。
 * 唯一性由应用层写队列 + findAll 查重保证（BR-012）；端口只提供读写事实。
 */
export interface TaskRepository {
  findAll(): Promise<StoredTask[]>;
  save(task: Task): Promise<string>;
}
