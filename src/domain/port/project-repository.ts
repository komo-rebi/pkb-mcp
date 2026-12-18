import type { Project } from '../project.ts';

/** 落盘后的项目：聚合 + 存储位置引用（路径是存储概念，随仓储返回，不进聚合）。 */
export interface StoredProject {
  project: Project;
  location: string;
}

/**
 * 项目仓储端口（领域定义需求，adapter 满足）。
 * 唯一性由应用层写队列 + findByName 保证（BR-001）；端口只提供读写事实。
 */
export interface ProjectRepository {
  findAll(): Promise<StoredProject[]>;
  save(project: Project): Promise<string>;
}
