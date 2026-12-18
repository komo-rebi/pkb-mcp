import { CreatedAt } from './created-at.ts';
import { ProjectDescription } from './project-description.ts';
import { ProjectName } from './project-name.ts';

/**
 * 项目聚合根（domain-model.md「项目」实体的代码化）。
 * 身份 = 项目名称，全局唯一（BR-001）；本期无状态流转（仅创建，无更新/删除）。
 */
export class Project {
  readonly name: ProjectName;
  readonly description: ProjectDescription;
  readonly createdAt: CreatedAt;

  constructor(name: ProjectName, description: ProjectDescription, createdAt: CreatedAt) {
    this.name = name;
    this.description = description;
    this.createdAt = createdAt;
  }

  static create(rawName: string, rawDescription: string, createdAt: CreatedAt): Project {
    return new Project(
      ProjectName.create(rawName),
      ProjectDescription.create(rawDescription),
      createdAt,
    );
  }
}
