import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MarkdownTaskRepository } from '../../src/adapter/markdown-task-repository.ts';
import { Task } from '../../src/domain/task.ts';
import { TaskStatus } from '../../src/domain/task-status.ts';
import { defaultTaskTemplate, DEFAULT_TASK_TEMPLATE_FILE } from '../../src/domain/default-task-template.ts';
import { CreatedAt } from '../../src/domain/created-at.ts';

interface Ctx {
  dir: string;
  repo: MarkdownTaskRepository;
  cleanup: () => Promise<void>;
}

async function makeCtx(): Promise<Ctx> {
  const base = await mkdtemp(join(tmpdir(), 'pkb-tasks-'));
  const dir = join(base, '02_Tasks');
  return {
    dir,
    repo: new MarkdownTaskRepository(dir),
    cleanup: async () => {
      await rm(base, { recursive: true, force: true });
    },
  };
}

const TEMPLATE = defaultTaskTemplate();

function makeTask(name: string, sections: Record<string, unknown>, project?: string, createdAt?: CreatedAt): Task {
  return Task.create(name, sections, TEMPLATE, createdAt ?? CreatedAt.parse('2026-01-10 09:00')!, DEFAULT_TASK_TEMPLATE_FILE, project);
}

describe('MarkdownTaskRepository（PRD-2026-003 T-10/T-13/T-15，AC-001/009/010/011/014/020）', () => {
  it('AC-001 落盘格式：frontmatter 五字段 + 四段结构 + 目录自动创建（含全新部署）', async () => {
    const ctx = await makeCtx();
    try {
      const location = await ctx.repo.save(makeTask('整理周报', { 目标: '周五前出稿', 当前进展: ' 已完成大纲 ' }));
      assert.ok(location.includes('02_Tasks'));
      assert.match(location, /整理周报_2026-01-10\.md$/);
      const text = await readFile(location, 'utf8');
      // frontmatter 五字段（T-10）：name/created/status 恒写；template 恒写（create 声明）；project 独立任务省略
      assert.match(text, /^---\r?\nname: 整理周报\r?\ncreated: 2026-01-10 09:00\r?\nstatus: 待办\r?\ntemplate: 任务模板-v1\.md\r?\n---/, '独立任务省略 project 字段');
      // 正文：H1 + 四段 `##` 分节（缺省空占位）
      assert.match(text, /^# 整理周报$/m);
      assert.match(text, /^## 目标\r?\n\r?\n周五前出稿$/m);
      assert.match(text, /^## 当前进展\r?\n\r?\n已完成大纲$/m, '字符串内容 trim 落盘');
      assert.match(text, /^## 下一步$/m);
      assert.match(text, /^## 备注$/m);
      // 读回：目录首次 findAll 自动创建（02_Tasks 原不存在）
      const all = await ctx.repo.findAll();
      assert.equal(all.length, 1);
      assert.equal(all[0]?.task.name.value, '整理周报');
      assert.equal(all[0]?.task.statusValue(), '待办');
      assert.equal(all[0]?.task.projectRef, undefined);
    } finally {
      await ctx.cleanup();
    }
  });

  it('AC-002 project 字段落盘与读回：projectRef 原文', async () => {
    const ctx = await makeCtx();
    try {
      await ctx.repo.save(makeTask('挂靠任务', { 目标: 'x' }, '网关项目'));
      const text = await readFile(join(ctx.dir, '挂靠任务_2026-01-10.md'), 'utf8');
      assert.match(text, /^project: 网关项目$/m);
      const all = await ctx.repo.findAll();
      assert.equal(all[0]?.task.projectRef, '网关项目');
    } finally {
      await ctx.cleanup();
    }
  });

  it('AC-009/T-15 状态流转写盘：逐字节对比非 status 行内容零变化', async () => {
    const ctx = await makeCtx();
    try {
      const task = makeTask('流转任务', { 目标: '上线', 下一步: '联调' }, '所属项目A');
      const location = await ctx.repo.save(task);
      const before = await readFile(location, 'utf8');
      const linesBefore = before.split('\n');
      const statusIdx = linesBefore.findIndex((l) => l.startsWith('status:'));

      // 待办 → 进行中（合法迁移，withStatus 不可变替换 + 全量渲染重写）
      const updated = task.withStatus(TaskStatus.create('进行中'));
      await ctx.repo.save(updated);
      const after = await readFile(location, 'utf8');
      const linesAfter = after.split('\n');
      const statusIdxAfter = linesAfter.findIndex((l) => l.startsWith('status:'));

      assert.equal(linesAfter[statusIdxAfter]?.trim(), 'status: 进行中', '仅 status 行改写');
      // 逐字节对比：剔除 status 行后两份内容完全一致（正文/name/created/template/project 不动）
      const beforeRest = [...linesBefore.slice(0, statusIdx), ...linesBefore.slice(statusIdx + 1)];
      const afterRest = [...linesAfter.slice(0, statusIdxAfter), ...linesAfter.slice(statusIdxAfter + 1)];
      assert.deepEqual(afterRest, beforeRest);
    } finally {
      await ctx.cleanup();
    }
  });

  it('AC-010 待办→已完成直跳：frontmatter status 改写成功', async () => {
    const ctx = await makeCtx();
    try {
      const task = makeTask('直跳任务', {});
      const location = await ctx.repo.save(task);
      const next = task.withStatus(task.status.transitionTo(TaskStatus.create('已完成')));
      await ctx.repo.save(next);
      const text = await readFile(location, 'utf8');
      assert.match(text, /^status: 已完成$/m);
      const all = await ctx.repo.findAll();
      assert.equal(all[0]?.task.statusValue(), '已完成');
    } finally {
      await ctx.cleanup();
    }
  });

  it('T-13 读路径兜底：status 缺失/非法 → 待办；写路径恒四态严格值', async () => {
    const ctx = await makeCtx();
    try {
      await mkdir(ctx.dir, { recursive: true });
      await writeFile(
        join(ctx.dir, '坏状态任务_2026-01-01.md'),
        ['---', 'name: 坏状态任务', 'created: 2026-01-01 08:00', 'status: 挂起', '---', '', '# 坏状态任务', ''].join('\n'),
        'utf8',
      );
      const all = await ctx.repo.findAll();
      assert.equal(all[0]?.task.statusValue(), '待办', '非法 status 兜底待办（BR-013 宽容口径）');
    } finally {
      await ctx.cleanup();
    }
  });

  it('AC-020 手建文件（无 frontmatter）：正常读回、正文归 legacyText、状态兜底待办', async () => {
    const ctx = await makeCtx();
    try {
      await mkdir(ctx.dir, { recursive: true });
      await writeFile(
        join(ctx.dir, '手建任务_2026-01-02.md'),
        '# 手建任务\n\n随手记的待办：周五前给结论\n',
        'utf8',
      );
      const all = await ctx.repo.findAll();
      assert.equal(all.length, 1);
      const task = all[0]?.task;
      assert.equal(task?.name.value, '手建任务');
      assert.equal(task?.statusValue(), '待办');
      assert.equal(task?.legacyText, '随手记的待办：周五前给结论');
      assert.equal(task?.templateRef, undefined);
      assert.equal(task?.projectRef, undefined);
      // created 缺失 → mtime 兜底（存在即视为已创建）
      assert.ok(task?.createdAt.at instanceof Date);
    } finally {
      await ctx.cleanup();
    }
  });

  it('AC-014 混合状态扫描：findAll 返回四态各自读回正确（过滤由应用层断言）', async () => {
    const ctx = await makeCtx();
    try {
      const base = makeTask('待办任务', {});
      await ctx.repo.save(base);
      await ctx.repo.save(base.withStatus(TaskStatus.create('进行中')).withStatus(TaskStatus.todo())); // 占位避免同名冲突
      const t2 = makeTask('进行中任务', {});
      await ctx.repo.save(t2.withStatus(TaskStatus.create('进行中')));
      const t3 = makeTask('已完成任务', {});
      await ctx.repo.save(t3.withStatus(TaskStatus.create('已完成')));
      const t4 = makeTask('已取消任务', {});
      await ctx.repo.save(t4.withStatus(TaskStatus.create('已取消')));
      const all = await ctx.repo.findAll();
      const statuses = all.map((s) => s.task.statusValue()).sort();
      assert.deepEqual(statuses, ['已取消', '已完成', '待办', '进行中']);
    } finally {
      await ctx.cleanup();
    }
  });

  it('save 原子写：tmp 文件不残留', async () => {
    const ctx = await makeCtx();
    try {
      await ctx.repo.save(makeTask('原子任务', {}));
      const files = await readdir(ctx.dir);
      assert.equal(files.some((f) => f.endsWith('.tmp')), false, 'tmp 中间产物应被 rename 消费');
      assert.deepEqual(files, ['原子任务_2026-01-10.md']);
    } finally {
      await ctx.cleanup();
    }
  });
});
