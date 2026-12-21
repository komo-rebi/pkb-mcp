import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { KbMetaMarkdownRepository, parseActiveTemplateName, parseTemplateFile, renderTemplate } from '../../src/adapter/kb-meta-markdown-repository.ts';
import { defaultTemplate, DEFAULT_TEMPLATE_FILE } from '../../src/domain/default-template.ts';

interface Ctx {
  metaDir: string;
  meta: KbMetaMarkdownRepository;
  cleanup: () => Promise<void>;
}

async function makeCtx(): Promise<Ctx> {
  const base = await mkdtemp(join(tmpdir(), 'pkb-meta-'));
  const metaDir = join(base, '99_Meta');
  return {
    metaDir,
    meta: new KbMetaMarkdownRepository(metaDir),
    cleanup: async () => {
      await rm(base, { recursive: true, force: true });
    },
  };
}

describe('KbMetaMarkdownRepository（BR-009 / AC-001 / E-12 / AC-007 / AC-006）', () => {
  it('AC-001/E-12 全新部署自举：99_Meta 全缺 → 配置+默认模板自动创建', async () => {
    const ctx = await makeCtx();
    try {
      const meta = ctx.meta;
      await meta.ensureReady();
      const configText = await readFile(join(ctx.metaDir, 'kb-config.md'), 'utf8');
      assert.match(configText, /当前生效模板[:：]\s*项目模板-v1\.md/);
      const templateText = await readFile(join(ctx.metaDir, 'templates', DEFAULT_TEMPLATE_FILE), 'utf8');
      assert.match(templateText, /## 项目近期情况/);
      assert.match(templateText, /type: list/);
    } finally {
      await ctx.cleanup();
    }
  });

  it('E-12 幂等：重复 ensureReady 不改写已存在文件', async () => {
    const ctx = await makeCtx();
    try {
      await ctx.meta.ensureReady();
      const configPath = join(ctx.metaDir, 'kb-config.md');
      const first = await readFile(configPath, 'utf8');
      await ctx.meta.ensureReady();
      const second = await readFile(configPath, 'utf8');
      assert.equal(first, second);
    } finally {
      await ctx.cleanup();
    }
  });

  it('BR-009：配置指向非默认模板且文件被删时，自举不得擅自重建', async () => {
    const ctx = await makeCtx();
    try {
      await ctx.meta.ensureReady();
      await writeFile(join(ctx.metaDir, 'kb-config.md'), '# 知识库配置\n\n当前生效模板：项目模板-v9.md\n', 'utf8');
      await ctx.meta.ensureReady();
      await assert.rejects(
        readFile(join(ctx.metaDir, 'templates', '项目模板-v9.md'), 'utf8'),
        '自定义模板缺失不应被自举重建',
      );
    } finally {
      await ctx.cleanup();
    }
  });

  it('AC-007/E-10 配置在但模板被删 → readActiveTemplate 返回 undefined（create 拒绝）', async () => {
    const ctx = await makeCtx();
    try {
      await ctx.meta.ensureReady();
      const { rm: rmFile } = await import('node:fs/promises');
      await rmFile(join(ctx.metaDir, 'templates', DEFAULT_TEMPLATE_FILE));
      const active = await ctx.meta.readActiveTemplate();
      assert.equal(active, undefined);
      const path = await ctx.meta.expectedActivePath();
      assert.match(path, /项目模板-v1\.md$/);
    } finally {
      await ctx.cleanup();
    }
  });

  it('AC-006 模板 v2 切换：改配置指针 → readActiveTemplate 返回 v2 段落结构', async () => {
    const ctx = await makeCtx();
    try {
      await ctx.meta.ensureReady();
      const v2 = '# 项目模板-v2\n\n## 项目背景\ntype: text\n\n## 验收标准\ntype: list\n';
      await writeFile(join(ctx.metaDir, 'templates', '项目模板-v2.md'), v2, 'utf8');
      await writeFile(join(ctx.metaDir, 'kb-config.md'), '# 知识库配置\n\n当前生效模板：项目模板-v2.md\n', 'utf8');
      const active = await ctx.meta.readActiveTemplate();
      assert.ok(active);
      assert.equal(active?.file, '项目模板-v2.md');
      assert.deepEqual(
        active?.template.specs.map((s) => [s.name, s.type]),
        [['项目背景', 'text'], ['验收标准', 'list']],
      );
    } finally {
      await ctx.cleanup();
    }
  });
});

describe('模板/配置文件格式解析（T-3/T-4）', () => {
  it('parseTemplateFile：type 行缺省 text；中英文冒号容错', () => {
    const tpl = parseTemplateFile('# 任意模板\n\n## A 段\ntype: list\n\n## B 段\n正文无关行\n\n## C 段\ntype：list\n');
    assert.deepEqual(
      tpl.specs.map((s) => [s.name, s.type]),
      [['A 段', 'list'], ['B 段', 'text'], ['C 段', 'list']],
    );
  });

  it('parseActiveTemplateName：中英文冒号与空白容错；无指针行返回 undefined', () => {
    assert.equal(parseActiveTemplateName('当前生效模板： v2.md '), 'v2.md');
    assert.equal(parseActiveTemplateName('当前生效模板: v2.md'), 'v2.md');
    assert.equal(parseActiveTemplateName('# 知识库配置\n\n无指针行'), undefined);
  });

  it('renderTemplate：默认模板渲染含六段与 type 标注（与 parse 往返一致）', () => {
    const text = renderTemplate(defaultTemplate());
    const parsed = parseTemplateFile(text);
    assert.deepEqual(parsed.specs, defaultTemplate().specs);
  });

  it('元数据目录手动创建的库（99_Meta 已存在但为空目录）自举不误伤', async () => {
    const base = await mkdtemp(join(tmpdir(), 'pkb-meta2-'));
    try {
      const metaDir = join(base, '99_Meta');
      await mkdir(metaDir, { recursive: true });
      const meta = new KbMetaMarkdownRepository(metaDir);
      await meta.ensureReady();
      const text = await readFile(join(metaDir, 'kb-config.md'), 'utf8');
      assert.match(text, /当前生效模板/);
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  });
});
