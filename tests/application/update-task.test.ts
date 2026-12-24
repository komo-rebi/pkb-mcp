import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MarkdownTaskRepository } from '../../src/adapter/markdown-task-repository.ts';
import { KbMetaMarkdownRepository, renderTemplate } from '../../src/adapter/kb-meta-markdown-repository.ts';
import { UpdateTaskUseCase } from '../../src/application/update-task.ts';
import { UpdateTaskStatusUseCase } from '../../src/application/update-task-status.ts';
import { WriteQueue } from '../../src/application/write-queue.ts';
import { TemplateDefinition } from '../../src/domain/template.ts';
import { DEFAULT_TASK_TEMPLATE_FILE } from '../../src/domain/default-task-template.ts';

const ALT_TASK_TEMPLATE_FILE = '任务模板-alt.md';

interface Ctx {
  base: string;
  tasksDir: string;
  metaDir: string;
  update: UpdateTaskUseCase;
  status: UpdateTaskStatusUseCase;
  meta: KbMetaMarkdownRepository;
  queue: WriteQueue;
  cleanup: () => Promise<void>;
}

async function makeCtx(): Promise<Ctx> {
  const base = await mkdtemp(join(tmpdir(), 'pkb-update-task-'));
  const tasksDir = join(base, '02_Tasks');
  const metaDir = join(base, '99_Meta');
  await mkdir(join(metaDir, 'templates'), { recursive: true });
  await mkdir(tasksDir, { recursive: true });
  const taskRepo = new MarkdownTaskRepository(tasksDir);
  const meta = new KbMetaMarkdownRepository(metaDir);
  const queue = new WriteQueue();
  return {
    base,
    tasksDir,
    metaDir,
    update: new UpdateTaskUseCase(taskRepo, meta, queue),
    status: new UpdateTaskStatusUseCase(taskRepo, queue),
    meta,
    queue,
    cleanup: async () => {
      await rm(base, { recursive: true, force: true });
    },
  };
}

/** 手工种一个带声明的 V2 结构任务文件（status=进行中，验证段落更新不动状态）。 */
async function seedV2Task(ctx: Ctx, name: string, status: string): Promise<string> {
  const file = join(ctx.tasksDir, `${name}_2026-02-02.md`);
  const content = [
    '---',
    `name: ${name}`,
    'created: 2026-02-02 10:00',
    `status: ${status}`,
    `template: ${DEFAULT_TASK_TEMPLATE_FILE}`,
    '---',
    '',
    `# ${name}`,
    '',
    '## 目标',
    '',
    '原目标内容。',
    '',
    '## 当前进展',
    '',
    '原进展内容。',
    '',
    '## 下一步',
    '',
    '原下一步内容。',
    '',
    '## 备注',
    '',
    '',
  ].join('\n');
  await writeFile(file, content, 'utf8');
  return file;
}

/** 手工种一个 V1 风格手建任务文件（无 template 声明、自由文本正文）。 */
async function seedV1Task(ctx: Ctx, name: string): Promise<string> {
  const file = join(ctx.tasksDir, `${name}_2026-01-01.md`);
  const content = [
    '---',
    `name: ${name}`,
    'created: 2026-01-01 09:00',
    'status: 待办',
    '---',
    '',
    `# ${name}`,
    '',
    '手工记录的自由文本正文。',
    '',
  ].join('\n');
  await writeFile(file, content, 'utf8');
  return file;
}

/** 放一个备用任务模板（四段，供声明读回测试）。 */
async function seedAltTaskTemplate(ctx: Ctx): Promise<void> {
  const t = TemplateDefinition.create([
    { name: '事项', type: 'text' },
    { name: '进展', type: 'text' },
  ]);
  await writeFile(join(ctx.metaDir, 'templates', ALT_TASK_TEMPLATE_FILE), renderTemplate(t), 'utf8');
}

describe('UpdateTaskUseCase（F-005，BR-G-014 部分更新语义对称沿用 update_project）', () => {
  it('部分更新：只改目标段，其余段与 status 保持原样', async () => {
    const ctx = await makeCtx();
    try {
      await ctx.meta.ensureReady();
      const file = await seedV2Task(ctx, '示例任务', '进行中');
      const result = await ctx.update.execute('示例任务', { 当前进展: '新进展内容' });
      assert.equal(result.ok, true);
      if (!result.ok) return;
      assert.deepEqual(result.updated, ['当前进展']);
      assert.equal(result.status, '进行中', '段落更新不动状态');
      assert.equal(result.resolvedTemplate, DEFAULT_TASK_TEMPLATE_FILE);
      const text = await readFile(file, 'utf8');
      assert.match(text, /新进展内容/);
      assert.match(text, /原目标内容。/, '未提及段保持原样');
      assert.match(text, /status: 进行中/, 'frontmatter status 不被改动');
    } finally {
      await ctx.cleanup();
    }
  });

  it('显式清空：段落传空字符串清空该段，其余段不变', async () => {
    const ctx = await makeCtx();
    try {
      await ctx.meta.ensureReady();
      const file = await seedV2Task(ctx, '清空测试', '待办');
      const result = await ctx.update.execute('清空测试', { 目标: '' });
      assert.equal(result.ok, true);
      if (!result.ok) return;
      assert.deepEqual(result.updated, ['目标']);
      const text = await readFile(file, 'utf8');
      assert.doesNotMatch(text, /原目标内容。/, '目标段被显式清空');
      assert.match(text, /原进展内容。/, '其余段不动');
    } finally {
      await ctx.cleanup();
    }
  });

  it('不存在的任务拒绝（TASK_NOT_FOUND）', async () => {
    const ctx = await makeCtx();
    try {
      await ctx.meta.ensureReady();
      const result = await ctx.update.execute('不存在的任务', { 目标: 'x' });
      assert.equal(result.ok, false);
      if (result.ok) return;
      assert.equal(result.code, 'TASK_NOT_FOUND');
    } finally {
      await ctx.cleanup();
    }
  });

  it('未知段落名拒绝，文案含合法段落清单', async () => {
    const ctx = await makeCtx();
    try {
      await ctx.meta.ensureReady();
      await seedV2Task(ctx, '未知段测试', '待办');
      const result = await ctx.update.execute('未知段测试', { 不存在的段落: 'x' });
      assert.equal(result.ok, false);
      if (result.ok) return;
      assert.match(result.message, /目标/);
      assert.match(result.message, /备注/);
    } finally {
      await ctx.cleanup();
    }
  });

  it('空段落映射（{}）拒绝（SECTIONS_ALL_EMPTY）', async () => {
    const ctx = await makeCtx();
    try {
      await ctx.meta.ensureReady();
      await seedV2Task(ctx, '空映射测试', '待办');
      const result = await ctx.update.execute('空映射测试', {});
      assert.equal(result.ok, false);
      if (result.ok) return;
      assert.equal(result.code, 'SECTIONS_ALL_EMPTY');
    } finally {
      await ctx.cleanup();
    }
  });

  it('手建无声明任务文件更新：legacyText 保留，frontmatter 补写任务模板声明', async () => {
    const ctx = await makeCtx();
    try {
      await ctx.meta.ensureReady();
      const file = await seedV1Task(ctx, '手建任务');
      const result = await ctx.update.execute('手建任务', { 备注: '工具补录的备注' });
      assert.equal(result.ok, true);
      if (!result.ok) return;
      assert.equal(result.resolvedTemplate, DEFAULT_TASK_TEMPLATE_FILE, '无声明退回当前生效任务模板');
      const text = await readFile(file, 'utf8');
      assert.match(text, /手工记录的自由文本正文。/, 'legacyText 原样保留');
      assert.match(text, new RegExp(`template: ${DEFAULT_TASK_TEMPLATE_FILE.replace(/\./g, '\\.')}`), '首改补写模板声明');
      assert.match(text, /工具补录的备注/);
    } finally {
      await ctx.cleanup();
    }
  });

  it('声明指向的任务模板文件缺失：读回退回当前生效任务模板校验', async () => {
    const ctx = await makeCtx();
    try {
      await ctx.meta.ensureReady();
      const file = await seedV2Task(ctx, '退回链测试', '待办');
      await seedAltTaskTemplate(ctx);
      // 把声明改成不存在的模板文件
      let text = await readFile(file, 'utf8');
      text = text.replace(`template: ${DEFAULT_TASK_TEMPLATE_FILE}`, `template: ${ALT_TASK_TEMPLATE_FILE}`);
      await writeFile(file, text, 'utf8');
      // 再删掉备用模板文件 → 退回链走当前生效任务模板
      await rm(join(ctx.metaDir, 'templates', ALT_TASK_TEMPLATE_FILE));
      const result = await ctx.update.execute('退回链测试', { 目标: '退回后写入' });
      assert.equal(result.ok, true);
      if (!result.ok) return;
      assert.equal(result.resolvedTemplate, DEFAULT_TASK_TEMPLATE_FILE);
    } finally {
      await ctx.cleanup();
    }
  });

  it('段落更新与状态流转并发：写队列串行，两操作均成功且互不覆盖', async () => {
    const ctx = await makeCtx();
    try {
      await ctx.meta.ensureReady();
      await seedV2Task(ctx, '并发测试', '待办');
      const [a, b] = await Promise.all([
        ctx.update.execute('并发测试', { 当前进展: '并发写入的进展' }),
        ctx.status.execute('并发测试', '进行中'),
      ]);
      assert.equal(a.ok, true);
      assert.equal(b.ok, true);
      const files = await readFile(join(ctx.tasksDir, '并发测试_2026-02-02.md'), 'utf8');
      assert.match(files, /并发写入的进展/, '段落更新落盘');
      assert.match(files, /status: 进行中/, '状态流转落盘');
    } finally {
      await ctx.cleanup();
    }
  });
});
