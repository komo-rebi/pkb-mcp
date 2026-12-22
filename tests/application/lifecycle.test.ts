import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MarkdownProjectRepository } from '../../src/adapter/markdown-project-repository.ts';
import { KbMetaMarkdownRepository } from '../../src/adapter/kb-meta-markdown-repository.ts';
import { ArchiveProjectUseCase } from '../../src/application/archive-project.ts';
import { RestoreProjectUseCase } from '../../src/application/restore-project.ts';
import { DeleteProjectUseCase } from '../../src/application/delete-project.ts';
import { RenameProjectUseCase } from '../../src/application/rename-project.ts';
import { WriteQueue } from '../../src/application/write-queue.ts';
import { CreateProjectUseCase } from '../../src/application/create-project.ts';
import { SearchProjectsUseCase } from '../../src/application/search-projects.ts';

interface Ctx {
  base: string;
  activeDir: string;
  archiveDir: string;
  create: CreateProjectUseCase;
  archive: ArchiveProjectUseCase;
  restore: RestoreProjectUseCase;
  del: DeleteProjectUseCase;
  rename: RenameProjectUseCase;
  search: SearchProjectsUseCase;
  cleanup: () => Promise<void>;
}

async function makeCtx(): Promise<Ctx> {
  const base = await mkdtemp(join(tmpdir(), 'pkb-lifecycle-'));
  const activeDir = join(base, '01_Projects');
  const archiveDir = join(base, '90_Archive');
  const metaDir = join(base, '99_Meta');
  await mkdir(metaDir, { recursive: true });
  const repo = new MarkdownProjectRepository(activeDir, archiveDir);
  const meta = new KbMetaMarkdownRepository(metaDir);
  const queue = new WriteQueue();
  return {
    base,
    activeDir,
    archiveDir,
    create: new CreateProjectUseCase(repo, meta, queue),
    archive: new ArchiveProjectUseCase(repo, meta, queue),
    restore: new RestoreProjectUseCase(repo, meta, queue),
    del: new DeleteProjectUseCase(repo, meta, queue),
    rename: new RenameProjectUseCase(repo, meta, queue),
    search: new SearchProjectsUseCase(repo, meta, queue),
    cleanup: async () => {
      await rm(base, { recursive: true, force: true });
    },
  };
}

/** 经 create 用例造一个活跃项目（走正道，模板自举）。 */
async function seedProject(ctx: Ctx, name: string): Promise<void> {
  const r = await ctx.create.execute(name, { 项目背景: `${name} 的背景` });
  if (!r.ok) {
    throw new Error(`seed 失败：${r.message}`);
  }
}

describe('归档用例（PRD-2026-005 F-001 / AC-001 / AC-010）', () => {
  it('归档成功：文件原样移入归档区、活跃区消失、内容零变化', async () => {
    const ctx = await makeCtx();
    try {
      await seedProject(ctx, '要归档的');
      const r = await ctx.archive.execute('要归档的');
      assert.equal(r.ok, true);
      if (!r.ok) return;
      assert.ok(r.location.includes('90_Archive'));
      const activeFiles = await readdir(ctx.activeDir);
      const archivedFiles = await readdir(ctx.archiveDir);
      assert.equal(activeFiles.length, 0, '活跃区应空');
      assert.equal(archivedFiles.length, 1, '归档区应有 1 个文件');
      // AC-001：frontmatter/段落零变化（读回归档文件断言内容标记仍在）
      const text = await readFile(r.location, 'utf8');
      assert.ok(text.includes('name: 要归档的'));
      assert.ok(text.includes('要归档的 的背景'));
    } finally {
      await ctx.cleanup();
    }
  });

  it('归档不存在项目：PROJECT_NOT_FOUND', async () => {
    const ctx = await makeCtx();
    try {
      const r = await ctx.archive.execute('幽灵');
      assert.equal(r.ok, false);
      if (!r.ok) assert.equal(r.code, 'PROJECT_NOT_FOUND');
    } finally {
      await ctx.cleanup();
    }
  });

  it('归档区已有同名：NAME_CONFLICT 且活跃文件保持原位（AC-010）', async () => {
    const ctx = await makeCtx();
    try {
      await seedProject(ctx, '同名测试');
      await ctx.archive.execute('同名测试');
      await seedProject(ctx, '同名测试'); // 活跃区重建同名
      const r = await ctx.archive.execute('同名测试');
      assert.equal(r.ok, false);
      if (!r.ok) {
        assert.equal(r.code, 'NAME_CONFLICT');
        assert.ok(r.message.includes('归档区'));
      }
      const archivedFiles = await readdir(ctx.archiveDir);
      assert.equal(archivedFiles.length, 1, '归档区不新增');
    } finally {
      await ctx.cleanup();
    }
  });
});

describe('恢复用例（PRD-2026-005 F-002 / AC-004）', () => {
  it('恢复成功：移回活跃区、search 恢复命中', async () => {
    const ctx = await makeCtx();
    try {
      await seedProject(ctx, '误归档的');
      await ctx.archive.execute('误归档的');
      const r = await ctx.restore.execute('误归档的');
      assert.equal(r.ok, true);
      if (r.ok) assert.ok(r.location.includes('01_Projects'));
      const s = await ctx.search.execute('误归档的');
      assert.equal(s.ok, true);
      if (s.ok) assert.equal(s.hits.length, 1, 'search 默认恢复命中');
    } finally {
      await ctx.cleanup();
    }
  });

  it('归档区未命中：PROJECT_NOT_FOUND（归档口径文案）', async () => {
    const ctx = await makeCtx();
    try {
      const r = await ctx.restore.execute('不存在');
      assert.equal(r.ok, false);
      if (!r.ok) {
        assert.equal(r.code, 'PROJECT_NOT_FOUND');
        assert.ok(r.message.includes('归档区'));
      }
    } finally {
      await ctx.cleanup();
    }
  });

  it('活跃区已有同名：restore 拒绝 NAME_CONFLICT（AC-004）', async () => {
    const ctx = await makeCtx();
    try {
      await seedProject(ctx, '冲突恢复');
      await ctx.archive.execute('冲突恢复');
      await seedProject(ctx, '冲突恢复');
      const r = await ctx.restore.execute('冲突恢复');
      assert.equal(r.ok, false);
      if (!r.ok) assert.equal(r.code, 'NAME_CONFLICT');
    } finally {
      await ctx.cleanup();
    }
  });
});

describe('删除用例（PRD-2026-005 F-003 / AC-005 / AC-006）', () => {
  it('两步制：delete 活跃区项目被拒且提示先归档（AC-005 前半）', async () => {
    const ctx = await makeCtx();
    try {
      await seedProject(ctx, '还在活跃的');
      const r = await ctx.del.execute('还在活跃的', true);
      assert.equal(r.ok, false);
      if (!r.ok) {
        assert.equal(r.code, 'PROJECT_NOT_ACTIVE');
        assert.ok(r.message.includes('先归档'));
      }
      const files = await readdir(ctx.activeDir);
      assert.equal(files.length, 1, '文件保持原位');
    } finally {
      await ctx.cleanup();
    }
  });

  it('归档后 delete(confirm:true) 成功且文件消失（AC-005 后半）', async () => {
    const ctx = await makeCtx();
    try {
      await seedProject(ctx, '确认删除的');
      await ctx.archive.execute('确认删除的');
      const r = await ctx.del.execute('确认删除的', true);
      assert.equal(r.ok, true);
      const archivedFiles = await readdir(ctx.archiveDir);
      assert.equal(archivedFiles.length, 0, '归档区空');
    } finally {
      await ctx.cleanup();
    }
  });

  it('confirm 缺失/false：CONFIRM_REQUIRED，文件保留（AC-006）', async () => {
    const ctx = await makeCtx();
    try {
      await seedProject(ctx, '未确认的');
      await ctx.archive.execute('未确认的');
      const r1 = await ctx.del.execute('未确认的', false);
      assert.equal(r1.ok, false);
      if (!r1.ok) assert.equal(r1.code, 'CONFIRM_REQUIRED');
      // 模拟协议层缺失：undefined 传参
      const r2 = await ctx.del.execute('未确认的', undefined as unknown as boolean);
      assert.equal(r2.ok, false);
      const archivedFiles = await readdir(ctx.archiveDir);
      assert.equal(archivedFiles.length, 1, '文件保留');
    } finally {
      await ctx.cleanup();
    }
  });
});

describe('改名用例（PRD-2026-005 F-004 / AC-007 / AC-008）', () => {
  it('改名成功：新名命中、段落完整、created 不变、旧名两区零命中（AC-007）', async () => {
    const ctx = await makeCtx();
    try {
      await seedProject(ctx, '旧名字');
      const created = await ctx.create.execute('created检查', { 项目背景: 'x' });
      if (!created.ok) throw new Error(created.message);
      const createdTime = created.project.createdAt.full();

      const r = await ctx.rename.execute('旧名字', '新名字');
      assert.equal(r.ok, true);
      if (!r.ok) return;
      assert.equal(r.oldName, '旧名字');
      assert.equal(r.newName, '新名字');
      assert.ok(r.reminder.includes('不会自动更新'), '引用提醒（F-004 ①）');

      // 新名命中 + created 不变
      const g = await ctx.search.execute('新名字');
      if (!g.ok) throw new Error(g.message);
      assert.equal(g.hits.length, 1);
      const gOld = await ctx.search.execute('旧名字');
      if (!gOld.ok) throw new Error(gOld.message);
      // BR-G-004 口径：search 匹配段落文本，旧名作为段落内容残留会命中新名项目（引用提醒的实证）；
      // 身份语义验证 = 旧名作为项目名称已不存在（名称列不含旧名）
      assert.ok(gOld.hits.every((h) => h.name !== '旧名字'), '旧名作为项目名零命中');

      const c = await ctx.rename.execute('created检查', 'created检查2');
      assert.equal(c.ok, true);
      if (c.ok) {
        assert.equal(c.project.createdAt.full(), createdTime, 'created 不变');
      }
    } finally {
      await ctx.cleanup();
    }
  });

  it('改名与两区重名：NAME_CONFLICT；非法新名：NAME_ILLEGAL；新旧同名：NAME_UNCHANGED（AC-008）', async () => {
    const ctx = await makeCtx();
    try {
      await seedProject(ctx, '主体');
      await seedProject(ctx, '占位名');
      await ctx.archive.execute('占位名'); // 归档区存在「占位名」

      const r1 = await ctx.rename.execute('主体', '占位名');
      assert.equal(r1.ok, false);
      if (!r1.ok) {
        assert.equal(r1.code, 'NAME_CONFLICT');
        assert.ok(r1.message.includes('归档区'));
      }

      const r2 = await ctx.rename.execute('主体', '非法/名');
      assert.equal(r2.ok, false);
      if (!r2.ok) assert.equal(r2.code, 'NAME_ILLEGAL');

      const r3 = await ctx.rename.execute('主体', '主体');
      assert.equal(r3.ok, false);
      if (!r3.ok) assert.equal(r3.code, 'NAME_UNCHANGED');
    } finally {
      await ctx.cleanup();
    }
  });

  it('归档区项目改名：PROJECT_NOT_ACTIVE（EX-012）', async () => {
    const ctx = await makeCtx();
    try {
      await seedProject(ctx, '已归档改名');
      await ctx.archive.execute('已归档改名');
      const r = await ctx.rename.execute('已归档改名', '任意新名');
      assert.equal(r.ok, false);
      if (!r.ok) {
        assert.equal(r.code, 'PROJECT_NOT_ACTIVE');
        assert.ok(r.message.includes('归档区项目不可改名'));
      }
    } finally {
      await ctx.cleanup();
    }
  });
});

describe('查询语义扩展（PRD-2026-005 F-005 / AC-002 / AC-003）', () => {
  it('归档后 search 默认零命中；includeArchived 命中且带标注（AC-002）', async () => {
    const ctx = await makeCtx();
    try {
      await seedProject(ctx, '归档可见性');
      await ctx.archive.execute('归档可见性');
      const s1 = await ctx.search.execute('归档可见性');
      assert.equal(s1.ok, true);
      if (s1.ok) assert.equal(s1.hits.length, 0, '默认过滤归档区');
      const s2 = await ctx.search.execute('归档可见性', undefined, undefined, true);
      assert.equal(s2.ok, true);
      if (s2.ok) {
        assert.equal(s2.hits.length, 1);
        assert.equal(s2.hits[0]?.archived, true);
      }
    } finally {
      await ctx.cleanup();
    }
  });
});
