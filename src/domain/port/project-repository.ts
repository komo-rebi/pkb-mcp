import type { Project } from '../project.ts';

/** 受管目录逻辑名（生命周期操作的移动目标；物理路径由 adapter 挂载解析）。 */
export type ManagedDir = '01_Projects' | '90_Archive';

/** 落盘后的项目：聚合 + 存储位置引用（路径是存储概念，随仓储返回，不进聚合）。 */
export interface StoredProject {
  project: Project;
  location: string;
}

/**
 * 项目仓储端口（领域定义需求，adapter 满足）。
 * 唯一性由应用层写队列 + findByName 保证（BR-001）；端口只提供读写事实。
 *
 * 生命周期事实（PRD-2026-005 tech-design）：move（原样移动）/ remove（删文件）/
 * rename（内容+文件名一次完成，失败回退）；原子性边界 = 单文件操作要么完成要么保持原状。
 */
export interface ProjectRepository {
  findAll(): Promise<StoredProject[]>;
  /** 归档区扫描（90_Archive，BR-G-019）。 */
  findAllArchived(): Promise<StoredProject[]>;
  /** 文件原样移动到目标受管目录（BR-G-019：内容零修改）。返回新位置。 */
  move(location: string, targetDir: ManagedDir): Promise<string>;
  /** 删除文件（仅用于归档区项目，BR-G-018；断言在应用层）。 */
  remove(location: string): Promise<void>;
  /** 内容更新 + 按新名重命名一次完成（F-004；失败回退保持原状）。返回新位置。 */
  rename(location: string, project: Project): Promise<string>;
  save(project: Project): Promise<string>;
}
