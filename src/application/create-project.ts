import { Project } from '../domain/project.ts';
import { CreatedAt } from '../domain/created-at.ts';
import { DomainError } from '../domain/errors.ts';
import type { DomainErrorCode } from '../domain/errors.ts';
import { assertWritable } from '../domain/directory-policy.ts';
import type { ProjectRepository } from '../domain/port/project-repository.ts';
import type { KbMetaRepository } from '../domain/port/kb-meta-repository.ts';
import { WriteQueue } from './write-queue.ts';

/** 受管目录（PRD-2026-004 BR-G-013：项目数据 = 可更新档位）。 */
const PROJECTS_DIR = '01_Projects';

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
  code: DomainErrorCode | 'DUPLICATE_NAME';
  message: string;
}

export type CreateResult = CreateSuccess | CreateDuplicate | CreateRejected;

const DUPLICATE_MESSAGE = '已存在同名项目';

/**
 * 新建项目用例（F-001，V2 按模板结构化落盘）：
 * 自举（BR-009）→ 读生效模板（BR-006）→ 聚合构造校验（BR-003/007）→
 * 查重（BR-001，队列内原子）→ 结构化落盘（BR-002/008）。
 * 全程独占写队列：自举、查重、落盘在并发多 agent 下原子完成。
 */
export class CreateProjectUseCase {
  private readonly repo: ProjectRepository;
  private readonly meta: KbMetaRepository;
  private readonly queue: WriteQueue;

  constructor(repo: ProjectRepository, meta: KbMetaRepository, queue: WriteQueue) {
    this.repo = repo;
    this.meta = meta;
    this.queue = queue;
  }

  async execute(rawName: string, rawSections: Record<string, unknown>): Promise<CreateResult> {
    return this.queue.run(async () => {
      // BR-G-013：目录权限断言（F-002 权限模型的用例侧落地，与 update 同源）
      assertWritable(PROJECTS_DIR, 'create');

      // BR-009/E-12：元数据幂等自举（缺配置/默认模板时自动创建）
      await this.meta.ensureReady();
      // BR-006：读当前生效模板；配置在但模板文件缺失 → E-10 拒绝
      const active = await this.meta.readActiveTemplate();
      if (!active) {
        const path = await this.meta.expectedActivePath();
        return {
          ok: false,
          code: 'TEMPLATE_MISSING',
          message: `生效模板文件缺失：${path}`,
        } satisfies CreateRejected;
      }

      // 聚合构造即校验（BR-003 / BR-007 / E-09），失败转业务结果，不向协议层抛异常
      let project: Project;
      try {
        project = Project.create(rawName, rawSections, active.template, CreatedAt.now(), active.file);
      } catch (e) {
        if (e instanceof DomainError) {
          return { ok: false, code: e.code, message: e.message };
        }
        throw e;
      }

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
            description: duplicate.project.displayDescription(),
            location: duplicate.location,
          },
        } satisfies CreateDuplicate;
      }
      const location = await this.repo.save(project);
      return { ok: true, location, project };
    });
  }
}
