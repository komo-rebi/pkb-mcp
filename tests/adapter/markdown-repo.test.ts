import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MarkdownProjectRepository } from '../../src/adapter/markdown-project-repository.ts';
import { KbMetaMarkdownRepository } from '../../src/adapter/kb-meta-markdown-repository.ts';
import { CreateProjectUseCase } from '../../src/application/create-project.ts';
import { WriteQueue } from '../../src/application/write-queue.ts';

interface Ctx {
  dir: string;
  repo: MarkdownProjectRepository;
  create: CreateProjectUseCase;
  cleanup: () => Promise<void>;
}

async function makeCtx(): Promise<Ctx> {
  const base = await mkdtemp(join(tmpdir(), 'pkb-repo-'));
  const dir = join(base, '01_Projects');
  const repo = new MarkdownProjectRepository(dir);
  const meta = new KbMetaMarkdownRepository(join(base, '99_Meta'));
  return {
    dir,
    repo,
    create: new CreateProjectUseCase(repo, meta, new WriteQueue()),
    cleanup: async () => {
      await rm(base, { recursive: true, force: true });
    },
  };
}

describe('MarkdownProjectRepository V2 结构化落盘/解析（T-1 / T-2 / BR-008）', () => {
  it('AC-002 全段落落盘：六段标题齐全、列表段渲染为 - 行、frontmatter 不变', async () => {
    const ctx = await makeCtx();
    try {
      const r = await ctx.create.execute('全段项目', {
        项目背景: '背景文字',
        项目长期目标: '长期目标文字',
        项目近期情况: ['完成设计', '联调通过'],
        备注说明: '备注文字',
        工作目录: 'D:/workspace/demo',
        关联项目文档: '无',
      });
      assert.ok(r.ok, `应成功：${r.ok ? '' : (r as { message: string }).message}`);
      const text = await readFile(r.location, 'utf8');
      assert.match(text, /^---\r?\nname: 全段项目\r?\ncreated: \d{4}-\d{2}-\d{2} \d{2}:\d{2}\r?\ntemplate: \S+\r?\n---/, 'frontmatter 含模板声明（PRD-2026-004 AC-009）');
      for (const h of ['项目背景', '项目长期目标', '项目近期情况', '备注说明', '工作目录', '关联项目文档']) {
        assert.match(text, new RegExp(`^## ${h}$`, 'm'));
      }
      assert.match(text, /- 完成设计/);
      assert.match(text, /- 联调通过/);
    } finally {
      await ctx.cleanup();
    }
  });

  it('AC-003/BR-008 部分段落：未提交段留空占位（标题在、内容空）', async () => {
    const ctx = await makeCtx();
    try {
      const r = await ctx.create.execute('部分段项目', { 项目背景: '只有背景' });
      assert.ok(r.ok);
      const text = await readFile(r.location, 'utf8');
      assert.match(text, /^## 项目背景$/m);
      assert.match(text, /^## 工作目录$/m);
      // 空占位：标题后紧跟下一个标题（无内容行）
      assert.match(text, /## 工作目录\r?\n\r?\n## /);
      // 往返校验：重新读回，工作目录段为空、背景段有值
      const all = await ctx.repo.findAll();
      const restored = all.find((s) => s.project.name.value === '部分段项目');
      assert.ok(restored);
      const bg = restored?.project.sections.find((s) => s.name === '项目背景');
      const wd = restored?.project.sections.find((s) => s.name === '工作目录');
      assert.equal(bg?.content, '只有背景');
      assert.ok(wd && !wd.hasValue(), '空占位段读回应无有效内容（类型可漂移，业务口径为空）');
    } finally {
      await ctx.cleanup();
    }
  });

  it('AC-014/T-2 V1 旧格式文件兼容：无分节正文归 legacyText，段落视为空、检索照常', async () => {
    const ctx = await makeCtx();
    try {
      const today = new Date();
      const ymd = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
      const oldFile = join(ctx.dir, `V1老项目_${ymd}.md`);
      const { writeFile, mkdir } = await import('node:fs/promises');
      await mkdir(ctx.dir, { recursive: true });
      await writeFile(
        oldFile,
        ['---', 'name: V1老项目', `created: 2026-01-05 09:30`, '---', '', '# V1老项目', '', '这是V1时期的自由文本描述，提到 obsidian。', ''].join('\n'),
        'utf8',
      );
      const all = await ctx.repo.findAll();
      const restored = all.find((s) => s.project.name.value === 'V1老项目');
      assert.ok(restored, '旧文件应纳入');
      assert.equal(restored?.project.legacyText.includes('obsidian'), true);
      assert.ok(restored?.project.sections.every((s) => !s.hasValue()), '段落应全部为空');
      assert.equal(restored?.project.createdAt.full(), '2026-01-05 09:30', 'created 取 frontmatter');
    } finally {
      await ctx.cleanup();
    }
  });

  it('往返一致性：list 段写入 - 行后再读回仍为 list 段', async () => {
    const ctx = await makeCtx();
    try {
      await ctx.create.execute('往返项目', { 项目近期情况: ['甲', '乙', '丙'] });
      const all = await ctx.repo.findAll();
      const restored = all.find((s) => s.project.name.value === '往返项目');
      const sec = restored?.project.sections.find((s) => s.name === '项目近期情况');
      assert.equal(sec?.type, 'list');
      assert.deepEqual(sec?.content, ['甲', '乙', '丙']);
    } finally {
      await ctx.cleanup();
    }
  });
});
