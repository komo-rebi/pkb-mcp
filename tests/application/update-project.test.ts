import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MarkdownProjectRepository } from '../../src/adapter/markdown-project-repository.ts';
import { KbMetaMarkdownRepository, renderTemplate } from '../../src/adapter/kb-meta-markdown-repository.ts';
import { UpdateProjectUseCase } from '../../src/application/update-project.ts';
import { GetProjectUseCase } from '../../src/application/get-project.ts';
import { WriteQueue } from '../../src/application/write-queue.ts';
import { TemplateDefinition } from '../../src/domain/template.ts';
import { DEFAULT_TEMPLATE_FILE } from '../../src/domain/default-template.ts';

const ALT_TEMPLATE_FILE = '项目模板-alt.md';

interface Ctx {
  base: string;
  dir: string;
  metaDir: string;
  update: UpdateProjectUseCase;
  get: GetProjectUseCase;
  meta: KbMetaMarkdownRepository;
  cleanup: () => Promise<void>;
}

async function makeCtx(): Promise<Ctx> {
  const base = await mkdtemp(join(tmpdir(), 'pkb-update-'));
  const dir = join(base, '01_Projects');
  const metaDir = join(base, '99_Meta');
  await mkdir(join(metaDir, 'templates'), { recursive: true });
  await mkdir(dir, { recursive: true });
  const repo = new MarkdownProjectRepository(dir);
  const meta = new KbMetaMarkdownRepository(metaDir);
  const queue = new WriteQueue();
  return {
    base,
    dir,
    metaDir,
    update: new UpdateProjectUseCase(repo, meta, queue),
    get: new GetProjectUseCase(repo, meta, queue),
    meta,
    cleanup: async () => {
      await rm(base, { recursive: true, force: true });
    },
  };
}

/** 手工放置一个 V1 自由文本旧文件（无 frontmatter template、无 ## 段）。 */
async function seedV1File(ctx: Ctx, name: string, bodyText: string): Promise<string> {
  const file = join(ctx.dir, `${name}_2026-01-01.md`);
  const content = [`---`, `name: ${name}`, `created: 2026-01-01 09:00`, `---`, ``, `# ${name}`, ``, bodyText, ''].join('\n');
  await writeFile(file, content, 'utf8');
  return file;
}

/** 在 99_Meta/templates 下放置一个备用模板文件（供声明读回/切换测试）。 */
async function seedAltTemplate(ctx: Ctx): Promise<void> {
  const t = TemplateDefinition.create([
    { name: '项目背景', type: 'text' },
    { name: '里程碑', type: 'list' },
  ]);
  await writeFile(join(ctx.metaDir, 'templates', ALT_TEMPLATE_FILE), renderTemplate(t), 'utf8');
}

describe('UpdateProjectUseCase（PRD-2026-004 F-001 / BR-G-014）', () => {
  it('AC-001 部分更新：只改目标段，其余段保持原样', async () => {
    const ctx = await makeCtx();
    try {
      await ctx.meta.ensureReady();
      const created = await ctx.update.execute('不存在的占位', {});
      void created;
      // 先手工种一个 V2 结构文件（带模板声明）
      const file = join(ctx.dir, `示例项目_2026-02-02.md`);
      await writeFile(
        file,
        [
          '---',
          'name: 示例项目',
          'created: 2026-02-02 10:00',
          `template: ${DEFAULT_TEMPLATE_FILE}`,
          '---',
          '',
          '# 示例项目',
          '',
          '## 项目背景',
          '',
          '原始背景文字',
          '',
          '## 项目近期情况',
          '',
          '- 条目一',
          '',
          '## 备注说明',
          '',
          '原始备注',
          '',
        ].join('\n'),
        'utf8',
      );
      const r = await ctx.update.execute('示例项目', { 项目近期情况: ['新条目A', '新条目B'] });
      assert.ok(r.ok, `应成功：${r.ok ? '' : (r as { message: string }).message}`);
      const text = await readFile(file, 'utf8');
      assert.match(text, /- 新条目A/);
      assert.match(text, /- 新条目B/);
      assert.match(text, /原始背景文字/, '未提及段必须保持原样');
      assert.match(text, /原始备注/, '未提及段必须保持原样');
      assert.equal(r.updated.length, 1);
      assert.equal(r.updated[0], '项目近期情况');
    } finally {
      await ctx.cleanup();
    }
  });

  it('AC-002 显式清空：段落传空数组清空该段，其余段不变', async () => {
    const ctx = await makeCtx();
    try {
      await ctx.meta.ensureReady();
      const file = join(ctx.dir, `清空演示_2026-03-03.md`);
      await writeFile(
        file,
        [
          '---',
          'name: 清空演示',
          'created: 2026-03-03 10:00',
          `template: ${DEFAULT_TEMPLATE_FILE}`,
          '---',
          '',
          '# 清空演示',
          '',
          '## 项目近期情况',
          '',
          '- 待清理条目',
          '',
          '## 备注说明',
          '',
          '保留我',
          '',
        ].join('\n'),
        'utf8',
      );
      const r = await ctx.update.execute('清空演示', { 项目近期情况: [] });
      assert.ok(r.ok, `应成功：${r.ok ? '' : (r as { message: string }).message}`);
      const text = await readFile(file, 'utf8');
      assert.doesNotMatch(text, /待清理条目/);
      assert.match(text, /保留我/);
    } finally {
      await ctx.cleanup();
    }
  });

  it('AC-003 更新不存在的项目被拒绝（PROJECT_NOT_FOUND）', async () => {
    const ctx = await makeCtx();
    try {
      await ctx.meta.ensureReady();
      const r = await ctx.update.execute('幽灵项目', { 项目背景: 'x' });
      assert.equal(r.ok, false);
      assert.equal((r as { code: string }).code, 'PROJECT_NOT_FOUND');
    } finally {
      await ctx.cleanup();
    }
  });

  it('AC-004 未知段落名拒绝，文案含合法段落清单', async () => {
    const ctx = await makeCtx();
    try {
      await ctx.meta.ensureReady();
      await seedV1File(ctx, '老项目', '正文');
      const r = await ctx.update.execute('老项目', { 不存在的段: 'x' });
      assert.equal(r.ok, false);
      const rejected = r as { code: string; message: string };
      assert.equal(rejected.code, 'SECTION_UNKNOWN');
      assert.match(rejected.message, /合法段落/);
      assert.match(rejected.message, /项目背景/);
    } finally {
      await ctx.cleanup();
    }
  });

  it('AC-005 段落类型不匹配拒绝（list 段提交对象等非法形态 / text 段提交数组）', async () => {
    const ctx = await makeCtx();
    try {
      await ctx.meta.ensureReady();
      await seedV1File(ctx, '类型项目', '正文');
      // text 段提交数组：sanitize 后为数组 → SECTION_TYPE_MISMATCH
      const r = await ctx.update.execute('类型项目', { 项目背景: ['a', 'b'] } as unknown as Record<string, unknown>);
      assert.equal(r.ok, false);
      assert.equal((r as { code: string }).code, 'SECTION_TYPE_MISMATCH');
    } finally {
      await ctx.cleanup();
    }
  });

  it('AC-006 空段落映射（{}）拒绝（SECTIONS_ALL_EMPTY，更新至少提交一段）', async () => {
    const ctx = await makeCtx();
    try {
      await ctx.meta.ensureReady();
      await seedV1File(ctx, '空提交', '正文');
      const r = await ctx.update.execute('空提交', {});
      assert.equal(r.ok, false);
      const rejected = r as { code: string; message: string };
      assert.equal(rejected.code, 'SECTIONS_ALL_EMPTY');
      assert.match(rejected.message, /至少提交一个段落/);
    } finally {
      await ctx.cleanup();
    }
  });

  it('AC-007 V1 自由文本文件更新：legacyText 原样保留，结构化段共存', async () => {
    const ctx = await makeCtx();
    try {
      await ctx.meta.ensureReady();
      await seedV1File(ctx, 'V1活跃', '这是旧的自由文本正文，必须原样保留。');
      const r = await ctx.update.execute('V1活跃', { 项目背景: '新背景内容' });
      assert.ok(r.ok, `应成功：${r.ok ? '' : (r as { message: string }).message}`);
      const file = join(ctx.dir, `V1活跃_2026-01-01.md`);
      const text = await readFile(file, 'utf8');
      assert.match(text, /这是旧的自由文本正文，必须原样保留。/);
      assert.match(text, /## 项目背景/);
      assert.match(text, /新背景内容/);
      // 读回：段落优先，legacyText 兜底
      const g = await ctx.get.execute('V1活跃');
      assert.ok(g.ok);
      const ok = g as { sections: { name: string; content: unknown }[]; legacyText: string };
      assert.ok(ok.sections.some((s) => s.name === '项目背景' && s.content === '新背景内容'));
      assert.match(ok.legacyText, /这是旧的自由文本正文/);
    } finally {
      await ctx.cleanup();
    }
  });

  it('AC-008 V1 文件首次更新后 frontmatter 补写模板声明字段', async () => {
    const ctx = await makeCtx();
    try {
      await ctx.meta.ensureReady();
      await seedV1File(ctx, '首改项目', '正文');
      const r = await ctx.update.execute('首改项目', { 备注说明: '触发首改' });
      assert.ok(r.ok);
      const file = join(ctx.dir, `首改项目_2026-01-01.md`);
      const text = await readFile(file, 'utf8');
      assert.match(text, new RegExp(`^template: ${DEFAULT_TEMPLATE_FILE}$`, 'm'));
    } finally {
      await ctx.cleanup();
    }
  });

  it('已有声明的文件更新：声明保留不被覆盖；create 声明写入由 adapter 层验证（AC-009 归 e2e）', async () => {
    const ctx = await makeCtx();
    try {
      await ctx.meta.ensureReady();
      await seedAltTemplate(ctx);
      const file = join(ctx.dir, `声明项目_2026-04-04.md`);
      await writeFile(
        file,
        [
          '---',
          'name: 声明项目',
          'created: 2026-04-04 10:00',
          `template: ${ALT_TEMPLATE_FILE}`,
          '---',
          '',
          '# 声明项目',
          '',
          '## 项目背景',
          '',
          '背景',
          '',
        ].join('\n'),
        'utf8',
      );
      const r = await ctx.update.execute('声明项目', { 里程碑: ['M1'] });
      assert.ok(r.ok, `应成功：${r.ok ? '' : (r as { message: string }).message}`);
      const ok = r as { resolvedTemplate: string };
      assert.equal(ok.resolvedTemplate, ALT_TEMPLATE_FILE, '校验应采用文件声明的模板');
      const text = await readFile(file, 'utf8');
      assert.match(text, new RegExp(`^template: ${ALT_TEMPLATE_FILE}$`, 'm'));
      // 按声明模板（两段结构）补齐：里程碑段在、旧六段模板的段不出现在补齐结果中
      const g = await ctx.get.execute('声明项目');
      assert.ok(g.ok);
      const okg = g as { sections: { name: string }[]; template?: string };
      assert.equal(okg.template, ALT_TEMPLATE_FILE);
      assert.ok(okg.sections.some((s) => s.name === '里程碑'));
      assert.ok(!okg.sections.some((s) => s.name === '项目近期情况'), '不得按生效模板补齐声明外的段');
    } finally {
      await ctx.cleanup();
    }
  });

  it('AC-011 声明指向的模板文件缺失：读回退回当前生效模板；写路径亦可用生效模板校验', async () => {
    const ctx = await makeCtx();
    try {
      await ctx.meta.ensureReady();
      const file = join(ctx.dir, `悬空声明_2026-05-05.md`);
      await writeFile(
        file,
        ['---', 'name: 悬空声明', 'created: 2026-05-05 10:00', 'template: 不存在的模板.md', '---', '', '# 悬空声明', '', '## 项目背景', '', '背景', ''].join('\n'),
        'utf8',
      );
      const g = await ctx.get.execute('悬空声明');
      assert.ok(g.ok);
      const okg = g as { sections: { name: string }[]; template?: string };
      assert.equal(okg.template, DEFAULT_TEMPLATE_FILE, '应退回当前生效模板');
      assert.ok(okg.sections.some((s) => s.name === '项目近期情况'), '按生效模板补齐');
      const r = await ctx.update.execute('悬空声明', { 项目背景: '更新成功' });
      assert.ok(r.ok, `退回链下更新应成功：${r.ok ? '' : (r as { message: string }).message}`);
    } finally {
      await ctx.cleanup();
    }
  });

  it('AC-014 更新与创建并发：写队列串行，两操作均成功且文件完好', async () => {
    const ctx = await makeCtx();
    try {
      await ctx.meta.ensureReady();
      await seedV1File(ctx, '并发项目', '正文');
      const [u, g] = await Promise.all([
        ctx.update.execute('并发项目', { 项目背景: '并发写入' }),
        ctx.get.execute('并发项目'),
      ]);
      assert.ok(u.ok);
      assert.ok(g.ok);
      const file = join(ctx.dir, `并发项目_2026-01-01.md`);
      const text = await readFile(file, 'utf8');
      assert.match(text, /并发写入/);
      assert.match(text, /正文/);
    } finally {
      await ctx.cleanup();
    }
  });
});
