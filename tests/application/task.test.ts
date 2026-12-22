import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MarkdownProjectRepository } from '../../src/adapter/markdown-project-repository.ts';
import { MarkdownTaskRepository } from '../../src/adapter/markdown-task-repository.ts';
import { KbMetaMarkdownRepository } from '../../src/adapter/kb-meta-markdown-repository.ts';
import { CreateTaskUseCase } from '../../src/application/create-task.ts';
import { SearchTaskUseCase } from '../../src/application/search-task.ts';
import { GetTaskUseCase } from '../../src/application/get-task.ts';
import { UpdateTaskStatusUseCase } from '../../src/application/update-task-status.ts';
import { CreateProjectUseCase } from '../../src/application/create-project.ts';
import { WriteQueue } from '../../src/application/write-queue.ts';
import { DEFAULT_TASK_TEMPLATE_FILE } from '../../src/domain/default-task-template.ts';

interface Ctx {
  base: string;
  tasksDir: string;
  projectsDir: string;
  metaDir: string;
  createTask: CreateTaskUseCase;
  searchTask: SearchTaskUseCase;
  getTask: GetTaskUseCase;
  updateTaskStatus: UpdateTaskStatusUseCase;
  createProject: CreateProjectUseCase;
  cleanup: () => Promise<void>;
}

async function makeCtx(): Promise<Ctx> {
  const base = await mkdtemp(join(tmpdir(), 'pkb-task-app-'));
  const tasksDir = join(base, '02_Tasks');
  const projectsDir = join(base, '01_Projects');
  const archiveDir = join(base, '90_Archive');
  const metaDir = join(base, '99_Meta');
  await mkdir(metaDir, { recursive: true });
  const taskRepo = new MarkdownTaskRepository(tasksDir);
  const projectRepo = new MarkdownProjectRepository(projectsDir, archiveDir);
  const meta = new KbMetaMarkdownRepository(metaDir);
  const queue = new WriteQueue();
  return {
    base,
    tasksDir,
    projectsDir,
    metaDir,
    createTask: new CreateTaskUseCase(taskRepo, projectRepo, meta, queue),
    searchTask: new SearchTaskUseCase(taskRepo, meta, queue),
    getTask: new GetTaskUseCase(taskRepo, meta, queue),
    updateTaskStatus: new UpdateTaskStatusUseCase(taskRepo, queue),
    createProject: new CreateProjectUseCase(projectRepo, meta, queue),
    cleanup: async () => {
      await rm(base, { recursive: true, force: true });
    },
  };
}

/** 经 create 用例造一个活跃项目（走正道，供 BR-015 存在性校验）。 */
async function seedProject(ctx: Ctx, name: string): Promise<void> {
  const r = await ctx.createProject.execute(name, { 项目背景: `${name} 的背景` });
  if (!r.ok) {
    throw new Error(`seed 项目失败：${r.message}`);
  }
}

describe('create_task 用例（PRD-2026-003 F-001）', () => {
  it('AC-001 仅名称提交成功：初始待办 + 四段空占位落盘', async () => {
    const ctx = await makeCtx();
    try {
      const r = await ctx.createTask.execute('写验收报告', {});
      assert.equal(r.ok, true);
      if (!r.ok) return;
      assert.equal(r.task.statusValue(), '待办');
      assert.ok(r.location.includes('02_Tasks'));
      assert.equal(r.task.sections.length, 4);
      assert.equal(r.task.sections.every((s) => !s.hasValue()), true);
    } finally {
      await ctx.cleanup();
    }
  });

  it('AC-002 带 project（项目存在）成功：projectRef 原文落盘，get 详情所属项目正确', async () => {
    const ctx = await makeCtx();
    try {
      await seedProject(ctx, '网关项目');
      const r = await ctx.createTask.execute('补充鉴权用例', { 目标: '补齐 401 场景' }, '网关项目');
      assert.equal(r.ok, true);
      if (!r.ok) return;
      assert.equal(r.task.projectRef, '网关项目');
      const g = await ctx.getTask.execute('补充鉴权用例');
      assert.equal(g.ok, true);
      if (g.ok) assert.equal(g.project, '网关项目');
    } finally {
      await ctx.cleanup();
    }
  });

  it('AC-003/E-17 project 不存在拒绝：动态文案「项目不存在：<名称>，请先创建项目或去掉 project 参数」', async () => {
    const ctx = await makeCtx();
    try {
      const r = await ctx.createTask.execute('孤儿任务', {}, '不存在的项目');
      assert.equal(r.ok, false);
      if (!r.ok) {
        assert.equal(r.code, 'PROJECT_NOT_FOUND');
        assert.equal(r.message, '项目不存在：不存在的项目，请先创建项目或去掉 project 参数');
      }
    } finally {
      await ctx.cleanup();
    }
  });

  it('AC-004/BR-012 重名拒绝（trim/大小写变体）：文案「已存在同名任务」', async () => {
    const ctx = await makeCtx();
    try {
      const first = await ctx.createTask.execute('Review PR', { 目标: 'x' });
      assert.equal(first.ok, true);
      for (const variant of ['review pr', '  REVIEW PR  ', 'Review  PR'.replace('  ', ' ')]) {
        const dup = await ctx.createTask.execute(variant, {});
        assert.equal(dup.ok, false, `变体 ${JSON.stringify(variant)} 应拒绝`);
        if (!dup.ok) {
          assert.equal(dup.code, 'DUPLICATE_NAME');
          assert.equal(dup.message, '已存在同名任务');
          if ('existing' in dup) {
            assert.equal(dup.existing.name, 'Review PR');
            assert.equal(dup.existing.status, '待办');
          }
        }
      }
    } finally {
      await ctx.cleanup();
    }
  });

  it('AC-004/BR-012 名称空间独立：任务与项目同名允许', async () => {
    const ctx = await makeCtx();
    try {
      await seedProject(ctx, '同名实验');
      const r = await ctx.createTask.execute('同名实验', {});
      assert.equal(r.ok, true, '任务域与项目名称空间互不冲突');
    } finally {
      await ctx.cleanup();
    }
  });

  it('AC-005 sections 含模板不含段落拒绝：文案含合法段落列表', async () => {
    const ctx = await makeCtx();
    try {
      const r = await ctx.createTask.execute('X', { 不存在的段落: '内容' });
      assert.equal(r.ok, false);
      if (!r.ok) {
        assert.equal(r.code, 'SECTION_UNKNOWN');
        assert.match(r.message, /合法段落：目标、当前进展、下一步、备注/);
      }
    } finally {
      await ctx.cleanup();
    }
  });

  it('AC-006 配置指向任务模板 v2 → 按 v2 段落落盘（BR-016）', async () => {
    const ctx = await makeCtx();
    try {
      // 首调触发自举
      assert.equal((await ctx.createTask.execute('预热', {})).ok, true);
      await writeFile(
        join(ctx.metaDir, 'templates', '任务模板-v2.md'),
        '# 任务模板-v2\n\n## 目标\ntype: text\n\n## 验收点\ntype: list\n',
        'utf8',
      );
      await writeFile(
        join(ctx.metaDir, 'kb-config.md'),
        '# 知识库配置\n\n当前生效模板：项目模板-v1.md\n当前生效任务模板：任务模板-v2.md\n',
        'utf8',
      );
      const r = await ctx.createTask.execute('V2结构任务', { 验收点: ['用例一'] });
      assert.equal(r.ok, true);
      if (!r.ok) return;
      assert.equal(r.task.templateRef, '任务模板-v2.md');
      assert.deepEqual(r.task.sections.map((s) => [s.name, s.type]), [
        ['目标', 'text'],
        ['验收点', 'list'],
      ]);
    } finally {
      await ctx.cleanup();
    }
  });

  it('AC-008 任务指针行在但模板文件被删 → 拒绝（E-10 文案带预期路径）', async () => {
    const ctx = await makeCtx();
    try {
      assert.equal((await ctx.createTask.execute('预热', {})).ok, true);
      const { rm: rmFile } = await import('node:fs/promises');
      await rmFile(join(ctx.metaDir, 'templates', DEFAULT_TASK_TEMPLATE_FILE));
      const r = await ctx.createTask.execute('缺失模板任务', {});
      assert.equal(r.ok, false);
      if (!r.ok) {
        assert.equal(r.code, 'TEMPLATE_MISSING');
        assert.match(r.message, /生效模板文件缺失/);
        assert.match(r.message, /任务模板-v1\.md$/);
      }
    } finally {
      await ctx.cleanup();
    }
  });

  it('AC-007 V2 旧配置（无任务行）→ 首调 create_task 自举任务指针与模板文件', async () => {
    const ctx = await makeCtx();
    try {
      // 先建项目触发 V2 式配置（项目模板指针），此时无任务行
      await seedProject(ctx, '升级宿主');
      const before = await ctx.searchTask.execute('x');
      void before;
      // 手工移除任务指针行与任务模板，模拟 V2 旧配置升级
      const configPath = join(ctx.metaDir, 'kb-config.md');
      const raw = await import('node:fs/promises');
      const text = await raw.readFile(configPath, 'utf8');
      await raw.writeFile(
        configPath,
        text.split('\n').filter((l) => !l.startsWith('当前生效任务模板')).join('\n'),
        'utf8',
      );
      await raw.rm(join(ctx.metaDir, 'templates', DEFAULT_TASK_TEMPLATE_FILE), { force: true });

      const r = await ctx.createTask.execute('升级后任务', { 目标: 'x' });
      assert.equal(r.ok, true, `V2 旧配置应自举后成功：${r.ok ? '' : r.message}`);
      const configText = await raw.readFile(configPath, 'utf8');
      assert.match(configText, /^当前生效任务模板：任务模板-v1\.md$/m);
    } finally {
      await ctx.cleanup();
    }
  });
});

describe('update_task_status 用例（PRD-2026-003 F-004）', () => {
  async function seedTask(ctx: Ctx, name: string): Promise<void> {
    const r = await ctx.createTask.execute(name, { 目标: `${name} 的目标` });
    if (!r.ok) {
      throw new Error(`seed 任务失败：${r.message}`);
    }
  }

  it('AC-009 待办→进行中：返回新状态', async () => {
    const ctx = await makeCtx();
    try {
      await seedTask(ctx, '流转任务');
      const r = await ctx.updateTaskStatus.execute('流转任务', '进行中');
      assert.equal(r.ok, true);
      if (r.ok) {
        assert.equal(r.status, '进行中');
        assert.ok(r.location.includes('02_Tasks'));
      }
    } finally {
      await ctx.cleanup();
    }
  });

  it('AC-010 待办→已完成直跳允许（BR-014）', async () => {
    const ctx = await makeCtx();
    try {
      await seedTask(ctx, '直跳任务');
      const r = await ctx.updateTaskStatus.execute('直跳任务', '已完成');
      assert.equal(r.ok, true);
      if (r.ok) assert.equal(r.status, '已完成');
    } finally {
      await ctx.cleanup();
    }
  });

  it('AC-011/E-16 已完成→进行中拒绝：动态文案，文件内容零变化', async () => {
    const ctx = await makeCtx();
    try {
      await seedTask(ctx, '终态任务');
      assert.equal((await ctx.updateTaskStatus.execute('终态任务', '已完成')).ok, true);
      const before = await import('node:fs/promises').then((m) =>
        m.readFile(join(ctx.tasksDir, `终态任务_${new Date().toISOString().slice(0, 10)}.md`), 'utf8'),
      );
      const r = await ctx.updateTaskStatus.execute('终态任务', '进行中');
      assert.equal(r.ok, false);
      if (!r.ok) {
        assert.equal(r.code, 'TRANSITION_ILLEGAL');
        assert.equal(r.message, '当前状态为『已完成』，不允许流转到『进行中』');
      }
      const after = await import('node:fs/promises').then((m) =>
        m.readFile(join(ctx.tasksDir, `终态任务_${new Date().toISOString().slice(0, 10)}.md`), 'utf8'),
      );
      assert.equal(after, before, '非法迁移文件零变化');
    } finally {
      await ctx.cleanup();
    }
  });

  it('AC-012/E-15 status=挂起 → 参数错误：文案列全四态，不触碰文件', async () => {
    const ctx = await makeCtx();
    try {
      await seedTask(ctx, '值域任务');
      const r = await ctx.updateTaskStatus.execute('值域任务', '挂起');
      assert.equal(r.ok, false);
      if (!r.ok) {
        assert.equal(r.code, 'STATUS_INVALID');
        assert.equal(r.message, '状态值应为：待办/进行中/已完成/已取消');
      }
    } finally {
      await ctx.cleanup();
    }
  });

  it('AC-013/E-14 不存在任务 → 「任务不存在：<名称>」', async () => {
    const ctx = await makeCtx();
    try {
      const r = await ctx.updateTaskStatus.execute('幽灵任务', '进行中');
      assert.equal(r.ok, false);
      if (!r.ok) {
        assert.equal(r.code, 'TASK_NOT_FOUND');
        assert.equal(r.message, '任务不存在：幽灵任务');
      }
    } finally {
      await ctx.cleanup();
    }
  });
});

describe('search_task 用例（PRD-2026-003 F-002）', () => {
  it('AC-017 四参数全空 → SEARCH_PARAM_EMPTY（文案列全四维）', async () => {
    const ctx = await makeCtx();
    try {
      const r = await ctx.searchTask.execute('', undefined, undefined, '', '');
      assert.equal(r.ok, false);
      if (!r.ok) {
        assert.equal(r.code, 'SEARCH_PARAM_EMPTY');
        assert.equal(r.message, '至少提供关键词/时间区间/状态/项目之一');
      }
    } finally {
      await ctx.cleanup();
    }
  });

  it('AC-018 倒置区间/非法格式时间 → E-13/E-11 透传', async () => {
    const ctx = await makeCtx();
    try {
      const reversed = await ctx.searchTask.execute('', '2026-06-01', '2026-05-01');
      assert.equal(reversed.ok, false);
      if (!reversed.ok) assert.equal(reversed.code, 'DATE_REVERSED');
      const badFmt = await ctx.searchTask.execute('', '2026/01/01');
      assert.equal(badFmt.ok, false);
      if (!badFmt.ok) {
        assert.equal(badFmt.code, 'DATE_INVALID');
        assert.equal(badFmt.message, '时间格式应为 YYYY-MM-DD');
      }
    } finally {
      await ctx.cleanup();
    }
  });

  it('AC-015 project 过滤：仅返回该项目任务；不存在项目返回空列表（F-002 边界，无存在性校验）', async () => {
    const ctx = await makeCtx();
    try {
      await seedProject(ctx, '项目甲');
      await seedProject(ctx, '项目乙');
      assert.equal((await ctx.createTask.execute('甲任务', {}, '项目甲')).ok, true);
      assert.equal((await ctx.createTask.execute('乙任务', {}, '项目乙')).ok, true);
      assert.equal((await ctx.createTask.execute('独立任务', {})).ok, true);

      const byA = await ctx.searchTask.execute(undefined, undefined, undefined, undefined, '项目甲');
      assert.equal(byA.ok, true);
      if (byA.ok) {
        assert.equal(byA.hits.length, 1);
        assert.equal(byA.hits[0]?.name, '甲任务');
        assert.equal(byA.hits[0]?.project, '项目甲');
      }
      const missing = await ctx.searchTask.execute(undefined, undefined, undefined, undefined, '不存在的项目');
      assert.equal(missing.ok, true);
      if (missing.ok) assert.equal(missing.hits.length, 0, '不做存在性校验，正常空列表');
    } finally {
      await ctx.cleanup();
    }
  });
});

describe('get_task 用例（PRD-2026-003 F-003）', () => {
  it('AC-019 命中：元信息 + 按模板补齐缺失段为空', async () => {
    const ctx = await makeCtx();
    try {
      await seedProject(ctx, '宿主项目');
      assert.equal((await ctx.createTask.execute('详情任务', { 目标: '按期上线' }, '宿主项目')).ok, true);
      const r = await ctx.getTask.execute('详情任务');
      assert.equal(r.ok, true);
      if (!r.ok) return;
      assert.equal(r.name, '详情任务');
      assert.equal(r.status, '待办');
      assert.equal(r.project, '宿主项目');
      assert.equal(r.template, DEFAULT_TASK_TEMPLATE_FILE);
      assert.deepEqual(r.sections.map((s) => [s.name, s.content]), [
        ['目标', '按期上线'],
        ['当前进展', ''],
        ['下一步', ''],
        ['备注', ''],
      ]);
    } finally {
      await ctx.cleanup();
    }
  });

  it('AC-021/E-14 不存在 → 「任务不存在：<名称>」', async () => {
    const ctx = await makeCtx();
    try {
      const r = await ctx.getTask.execute('幽灵任务');
      assert.equal(r.ok, false);
      if (!r.ok) {
        assert.equal(r.code, 'TASK_NOT_FOUND');
        assert.equal(r.message, '任务不存在：幽灵任务');
      }
    } finally {
      await ctx.cleanup();
    }
  });

  it('AC-020 手建文件（无 frontmatter）→ get 正常、status 待办兜底', async () => {
    const ctx = await makeCtx();
    try {
      await mkdir(ctx.tasksDir, { recursive: true });
      await writeFile(join(ctx.tasksDir, '手建任务_2026-01-05.md'), '# 手建任务\n\n手写正文\n', 'utf8');
      const r = await ctx.getTask.execute('手建任务');
      assert.equal(r.ok, true);
      if (!r.ok) return;
      assert.equal(r.status, '待办');
      assert.equal(r.legacyText, '手写正文');
      // search 照常命中（关键词匹配 legacyText）
      const s = await ctx.searchTask.execute('手写正文');
      assert.equal(s.ok, true);
      if (s.ok) assert.equal(s.hits.length, 1);
    } finally {
      await ctx.cleanup();
    }
  });
});
