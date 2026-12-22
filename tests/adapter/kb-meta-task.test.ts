import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, rm, writeFile, mkdir } from 'node:fs/promises';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  KbMetaMarkdownRepository,
  parseActiveTaskTemplateName,
  parseActiveTemplateName,
  renderTemplate,
} from '../../src/adapter/kb-meta-markdown-repository.ts';
import { DEFAULT_TASK_TEMPLATE_FILE, defaultTaskTemplate } from '../../src/domain/default-task-template.ts';
import { DEFAULT_TEMPLATE_FILE } from '../../src/domain/default-template.ts';

interface Ctx {
  metaDir: string;
  meta: KbMetaMarkdownRepository;
  cleanup: () => Promise<void>;
}

async function makeCtx(): Promise<Ctx> {
  const base = await mkdtemp(join(tmpdir(), 'pkb-meta-task-'));
  const metaDir = join(base, '99_Meta');
  return {
    metaDir,
    meta: new KbMetaMarkdownRepository(metaDir),
    cleanup: async () => {
      await rm(base, { recursive: true, force: true });
    },
  };
}

describe('KbMetaMarkdownRepository 双指针（PRD-2026-003 T-11/T-12，AC-006/007/008）', () => {
  it('AC-007 全新部署自举：双指针配置 + 项目模板 + 任务模板（四段均 text）', async () => {
    const ctx = await makeCtx();
    try {
      await ctx.meta.ensureReady();
      const configText = await readFile(join(ctx.metaDir, 'kb-config.md'), 'utf8');
      assert.match(configText, /^当前生效模板：项目模板-v1\.md$/m, '项目指针行（V2 语义与位置不变）');
      assert.match(configText, /^当前生效任务模板：任务模板-v1\.md$/m, '任务指针行');
      const taskTpl = await readFile(join(ctx.metaDir, 'templates', DEFAULT_TASK_TEMPLATE_FILE), 'utf8');
      assert.match(taskTpl, /^## 目标$/m);
      assert.match(taskTpl, /^## 当前进展$/m);
      assert.match(taskTpl, /^## 下一步$/m);
      assert.match(taskTpl, /^## 备注$/m);
      assert.doesNotMatch(taskTpl, /type: list/, 'BR-016 任务模板四段均 text');
      const read = await ctx.meta.readActiveTaskTemplate();
      assert.ok(read);
      assert.equal(read?.file, DEFAULT_TASK_TEMPLATE_FILE);
      assert.deepEqual(read?.template.specs.map((s) => [s.name, s.type]), [
        ['目标', 'text'],
        ['当前进展', 'text'],
        ['下一步', 'text'],
        ['备注', 'text'],
      ]);
      // 项目模板指针不受影响
      const projectTpl = await ctx.meta.readActiveTemplate();
      assert.equal(projectTpl?.file, DEFAULT_TEMPLATE_FILE);
    } finally {
      await ctx.cleanup();
    }
  });

  it('T-12 V2 旧配置升级：任务指针行缺失 → 补写行 + 自举任务模板；项目指针行内容原样保留', async () => {
    const ctx = await makeCtx();
    try {
      await mkdir(join(ctx.metaDir, 'templates'), { recursive: true });
      const v2Config = ['# 知识库配置', '', `当前生效模板：${DEFAULT_TEMPLATE_FILE}`, ''].join('\n');
      await writeFile(join(ctx.metaDir, 'kb-config.md'), v2Config, 'utf8');
      await writeFile(join(ctx.metaDir, 'templates', DEFAULT_TEMPLATE_FILE), renderTemplate(defaultTaskTemplate()), 'utf8');

      await ctx.meta.ensureReady();

      const configText = await readFile(join(ctx.metaDir, 'kb-config.md'), 'utf8');
      assert.match(configText, /^当前生效模板：项目模板-v1\.md$/m, '原项目指针行原样');
      assert.match(configText, /^当前生效任务模板：任务模板-v1\.md$/m, '任务指针行已补写');
      const taskTpl = await readFile(join(ctx.metaDir, 'templates', DEFAULT_TASK_TEMPLATE_FILE), 'utf8');
      assert.match(taskTpl, /^## 目标$/m, '默认任务模板已自举');
    } finally {
      await ctx.cleanup();
    }
  });

  it('AC-007 幂等：重复 ensureReady 零副作用（配置字节级不变）', async () => {
    const ctx = await makeCtx();
    try {
      await ctx.meta.ensureReady();
      const configPath = join(ctx.metaDir, 'kb-config.md');
      const first = await readFile(configPath, 'utf8');
      const taskTplPath = join(ctx.metaDir, 'templates', DEFAULT_TASK_TEMPLATE_FILE);
      const taskTplFirst = await readFile(taskTplPath, 'utf8');
      await ctx.meta.ensureReady();
      assert.equal(await readFile(configPath, 'utf8'), first, '配置不变');
      assert.equal(await readFile(taskTplPath, 'utf8'), taskTplFirst, '任务模板不变');
    } finally {
      await ctx.cleanup();
    }
  });

  it('T-12 任务指针行存在但任务模板文件被删 → 不重建（readActiveTaskTemplate=undefined，AC-008/E-10 场景）', async () => {
    const ctx = await makeCtx();
    try {
      await ctx.meta.ensureReady();
      const { rm: rmFile } = await import('node:fs/promises');
      await rmFile(join(ctx.metaDir, 'templates', DEFAULT_TASK_TEMPLATE_FILE));
      await ctx.meta.ensureReady();
      await assert.rejects(
        readFile(join(ctx.metaDir, 'templates', DEFAULT_TASK_TEMPLATE_FILE), 'utf8'),
        '任务模板缺失不得被 ensureReady 重建',
      );
      assert.equal(await ctx.meta.readActiveTaskTemplate(), undefined);
      const path = await ctx.meta.expectedTaskActivePath();
      assert.match(path, /任务模板-v1\.md$/, 'expectedTaskActivePath 供 E-10 提示');
    } finally {
      await ctx.cleanup();
    }
  });

  it('AC-006 配置指向任务模板 v2 → readActiveTaskTemplate 返回 v2 段落结构', async () => {
    const ctx = await makeCtx();
    try {
      await ctx.meta.ensureReady();
      const v2 = '# 任务模板-v2\n\n## 目标\ntype: text\n\n## 里程碑\ntype: list\n';
      await writeFile(join(ctx.metaDir, 'templates', '任务模板-v2.md'), v2, 'utf8');
      await writeFile(
        join(ctx.metaDir, 'kb-config.md'),
        ['# 知识库配置', '', '当前生效模板：项目模板-v1.md', '当前生效任务模板：任务模板-v2.md', ''].join('\n'),
        'utf8',
      );
      const read = await ctx.meta.readActiveTaskTemplate();
      assert.ok(read);
      assert.equal(read?.file, '任务模板-v2.md');
      assert.deepEqual(read?.template.specs.map((s) => [s.name, s.type]), [
        ['目标', 'text'],
        ['里程碑', 'list'],
      ]);
    } finally {
      await ctx.cleanup();
    }
  });

  it('配置缺失：readActiveTaskTemplate → undefined；expectedTaskActivePath 返回默认路径', async () => {
    const ctx = await makeCtx();
    try {
      assert.equal(await ctx.meta.readActiveTaskTemplate(), undefined);
      assert.match(await ctx.meta.expectedTaskActivePath(), /任务模板-v1\.md$/);
    } finally {
      await ctx.cleanup();
    }
  });
});

describe('T-11 双指针解析互不命中（V2 回滚安全）', () => {
  it('parseActiveTaskTemplateName：中英文冒号与空白容错', () => {
    assert.equal(parseActiveTaskTemplateName('当前生效任务模板： 任务模板-v1.md '), '任务模板-v1.md');
    assert.equal(parseActiveTaskTemplateName('当前生效任务模板: 任务模板-v2.md'), '任务模板-v2.md');
    assert.equal(parseActiveTaskTemplateName('# 知识库配置\n\n当前生效模板：项目模板-v1.md\n'), undefined, '仅项目行时任务解析为 undefined');
  });

  it('T-11 V2 解析器安全：任务行不被 parseActiveTemplateName 命中（行首锚定不同）', () => {
    assert.equal(parseActiveTemplateName('当前生效任务模板：任务模板-v1.md\n'), undefined);
    assert.equal(
      parseActiveTemplateName('当前生效模板：项目模板-v1.md\n当前生效任务模板：任务模板-v1.md\n'),
      '项目模板-v1.md',
      '双行共存时项目指针仍解析为项目模板',
    );
  });
});
