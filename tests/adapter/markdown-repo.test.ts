import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MarkdownProjectRepository } from '../../src/adapter/markdown-project-repository.ts';
import { CreateProjectUseCase } from '../../src/application/create-project.ts';
import { SearchProjectsUseCase } from '../../src/application/search-projects.ts';
import { WriteQueue } from '../../src/application/write-queue.ts';
import { writeFile, mkdir } from 'node:fs/promises';

interface Ctx {
  dir: string;
  repo: MarkdownProjectRepository;
  cleanup: () => Promise<void>;
}

async function makeCtx(autoCreate: boolean): Promise<Ctx> {
  const base = await mkdtemp(join(tmpdir(), 'pkb-test-'));
  const dir = join(base, autoCreate ? '01_Projects' : '.');
  if (!autoCreate) {
    await mkdir(dir, { recursive: true });
  }
  const repo = new MarkdownProjectRepository(dir);
  return {
    dir,
    repo,
    cleanup: async () => {
      await rm(base, { recursive: true, force: true });
    },
  };
}

describe('MarkdownProjectRepository（AC-001 / AC-010 / AC-011 / AC-012）', () => {
  it('AC-001 新建落盘：文件生成、命名带当日日期、内容含名称/创建时间/描述', async () => {
    const ctx = await makeCtx(false);
    try {
      const usecase = new CreateProjectUseCase(ctx.repo, new WriteQueue());
      const r = await usecase.execute('官网改版', '官网 2026 改版');
      assert.ok(r.ok, '新建应成功');
      const today = new Date();
      const ymd = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
      const expected = join(ctx.dir, `官网改版_${ymd}.md`);
      assert.equal(r.location, expected, '返回路径应为 01_Projects 下带日期后缀文件');
      const text = await readFile(expected, 'utf8');
      assert.match(text, /^---\r?\n/);
      assert.match(text, /name: 官网改版/);
      assert.match(text, /created: \d{4}-\d{2}-\d{2} \d{2}:\d{2}/);
      assert.match(text, /# 官网改版/);
      assert.match(text, /官网 2026 改版/);
    } finally {
      await ctx.cleanup();
    }
  });

  it('AC-010 目录不存在：自动创建后落盘成功（E-05）', async () => {
    const ctx = await makeCtx(true);
    try {
      await assert.rejects(readdir(ctx.dir), '目录初始应不存在');
      const usecase = new CreateProjectUseCase(ctx.repo, new WriteQueue());
      const r = await usecase.execute('第一个项目', '描述');
      assert.ok(r.ok);
      const entries2 = await readdir(ctx.dir);
      assert.equal(entries2.length, 1, '目录自动创建且含 1 个文件');
    } finally {
      await ctx.cleanup();
    }
  });

  it('AC-011 手动创建的无后缀文件纳入检索', async () => {
    const ctx = await makeCtx(false);
    try {
      await writeFile(join(ctx.dir, '我的项目.md'), '# 我的项目\n\n手写内容，包含关键词「迷雾剧场」。\n', 'utf8');
      const search = new SearchProjectsUseCase(ctx.repo);
      const r = await search.execute('迷雾');
      assert.ok(r.ok);
      assert.equal(r.hits.length, 1, '手动文件应命中');
      assert.equal(r.hits[0]?.name, '我的项目');
    } finally {
      await ctx.cleanup();
    }
  });

  it('AC-012 手动创建的「官网改版.md」触发重名拒绝（BR-005 解析去后缀口径）', async () => {
    const ctx = await makeCtx(false);
    try {
      await writeFile(join(ctx.dir, '官网改版.md'), '# 官网改版\n\n手写。\n', 'utf8');
      const usecase = new CreateProjectUseCase(ctx.repo, new WriteQueue());
      const r = await usecase.execute('官网改版', '描述');
      assert.ok(!r.ok);
      assert.equal(r.code, 'DUPLICATE_NAME');
      assert.equal(r.message, '已存在同名项目');
    } finally {
      await ctx.cleanup();
    }
  });

  it('检索排序：命中按创建时间降序（访谈第 9 题）', async () => {
    const ctx = await makeCtx(false);
    try {
      const old1 = join(ctx.dir, '老项目_2020-01-01.md');
      const new1 = join(ctx.dir, '新项目_2026-01-01.md');
      await writeFile(old1, '---\nname: 老项目\ncreated: 2020-01-01 08:00\n---\n\n# 老项目\n\n共同词\n', 'utf8');
      await writeFile(new1, '---\nname: 新项目\ncreated: 2026-01-01 08:00\n---\n\n# 新项目\n\n共同词\n', 'utf8');
      const search = new SearchProjectsUseCase(ctx.repo);
      const r = await search.execute('共同词');
      assert.ok(r.ok);
      assert.deepEqual(
        r.hits.map((h) => h.name),
        ['新项目', '老项目'],
        '新的在前',
      );
    } finally {
      await ctx.cleanup();
    }
  });

  it('空关键词：E-04 参数错误提示', async () => {
    const ctx = await makeCtx(false);
    try {
      const search = new SearchProjectsUseCase(ctx.repo);
      const r = await search.execute('   ');
      assert.ok(!r.ok);
      assert.equal(r.message, '关键词不能为空');
    } finally {
      await ctx.cleanup();
    }
  });
});
