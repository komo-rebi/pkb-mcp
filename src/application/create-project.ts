import { Project } from '../domain/project.ts';
import { CreatedAt } from '../domain/created-at.ts';
import { DomainError } from '../domain/errors.ts';
import type { DomainErrorCode } from '../domain/errors.ts';
import type { ProjectRepository } from '../domain/port/project-repository.ts';
import { WriteQueue } from './write-queue.ts';

export interface CreateSuccess {
  ok: true;
  location: string;
  project: Project;
}

export interface CreateDuplicate {
  ok: false;
  code: 'DUPLICATE_NAME';
  message: string;
  existing: { name: string; createdAt: string; description: string; location: string };
}

export interface CreateRejected {
  ok: false;
  code: DomainErrorCode;
  message: string;
}

export type CreateResult = CreateSuccess | CreateDuplicate | CreateRejected;

const DUPLICATE_MESSAGE = '已存在同名项目';

/** 新建项目用例（F-001）：校验（BR-003）→ 查重（BR-001，队列内原子）→ 落盘（BR-002）。 */
export class CreateProjectUseCase {
  private readonly repo: ProjectRepository;
  private readonly queue: WriteQueue;

  constructor(repo: ProjectRepository, queue: WriteQueue) {
    this.repo = repo;
    this.queue = queue;
  }

  async execute(rawName: string, rawDescription: string): Promise<CreateResult> {
    // 聚合构造即校验（BR-003 / E-01 / E-07），失败转业务结果，不向协议层抛异常
    let project: Project;
    try {
      project = Project.create(rawName, rawDescription, CreatedAt.now());
    } catch (e) {
      if (e instanceof DomainError) {
        return { ok: false, code: e.code, message: e.message };
      }
      throw e;
    }

    // 查重 + 落盘全程独占队列：多 agent 并发提交同名时恰好一个成功
    return this.queue.run(async () => {
      const all = await this.repo.findAll();
      const duplicate = all.find((s) => s.project.name.equals(project.name));
      if (duplicate) {
        return {
          ok: false,
          code: 'DUPLICATE_NAME',
          message: DUPLICATE_MESSAGE,
          existing: {
            name: duplicate.project.name.value,
            createdAt: duplicate.project.createdAt.full(),
            description: duplicate.project.description.value,
            location: duplicate.location,
          },
        } satisfies CreateDuplicate;
      }
      const location = await this.repo.save(project);
      return { ok: true, location, project };
    });
  }
}
