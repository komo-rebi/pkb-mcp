import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, mkdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { createApp } from '../../src/interfaces/mcp/server.ts';
import { CreateProjectUseCase } from '../../src/application/create-project.ts';
import { SearchProjectsUseCase } from '../../src/application/search-projects.ts';
import { GetProjectUseCase } from '../../src/application/get-project.ts';
import { UpdateProjectUseCase } from '../../src/application/update-project.ts';
import { ArchiveProjectUseCase } from '../../src/application/archive-project.ts';
import { RestoreProjectUseCase } from '../../src/application/restore-project.ts';
import { DeleteProjectUseCase } from '../../src/application/delete-project.ts';
import { RenameProjectUseCase } from '../../src/application/rename-project.ts';
import { WriteQueue } from '../../src/application/write-queue.ts';
import { MarkdownProjectRepository } from '../../src/adapter/markdown-project-repository.ts';
import { KbMetaMarkdownRepository } from '../../src/adapter/kb-meta-markdown-repository.ts';
import { DEFAULT_TEMPLATE_FILE } from '../../src/domain/default-template.ts';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const TOKEN = 'test-token-abc123';

interface Srv {
  url: string;
  close: () => Promise<void>;
  dir: string;
  metaDir: string;
}

async function startServer(): Promise<Srv> {
  const dir = await mkdtemp(join(tmpdir(), 'pkb-e2e-'));
  const projectsDir = join(dir, '01_Projects');
  const archiveDir = join(dir, '90_Archive');
  const metaDir = join(dir, '99_Meta');
  const repo = new MarkdownProjectRepository(projectsDir, archiveDir);
  const meta = new KbMetaMarkdownRepository(metaDir);
  const queue = new WriteQueue();
  const app = createApp({
    create: new CreateProjectUseCase(repo, meta, queue),
    search: new SearchProjectsUseCase(repo, meta, queue),
    get: new GetProjectUseCase(repo, meta, queue),
    update: new UpdateProjectUseCase(repo, meta, queue),
    archive: new ArchiveProjectUseCase(repo, meta, queue),
    restore: new RestoreProjectUseCase(repo, meta, queue),
    del: new DeleteProjectUseCase(repo, meta, queue),
    rename: new RenameProjectUseCase(repo, meta, queue),
    token: TOKEN,
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/mcp`,
    dir,
    metaDir,
    close: async () => {
      server.close();
      await rm(dir, { recursive: true, force: true });
    },
  };
}

function connect(url: string): Promise<Client> {
  const client = new Client({ name: 'pkb-e2e-client', version: '0.2.0' });
  const transport = new StreamableHTTPClientTransport(new URL(url), {
    requestInit: { headers: { Authorization: `Bearer ${TOKEN}` } },
  });
  return client.connect(transport).then(() => client);
}

interface JsonRpcResponse {
  result?: { isError?: boolean; content?: Array<{ type: string; text?: string }> };
  error?: { message: string };
}

async function rawCall(
  url: string,
  token: string | undefined,
  name: string,
  args: Record<string, unknown>,
): Promise<JsonRpcResponse> {
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name, arguments: args },
    }),
  });
  const contentType = res.headers.get('content-type') ?? '';
  const text = await res.text();
  if (contentType.includes('text/event-stream') || text.startsWith('event:')) {
    // SSE 流：取最后一个 data: 行的 JSON
    const dataLines = text.split(/\r?\n/).filter((l) => l.startsWith('data:'));
    const last = dataLines.at(-1);
    assert.ok(last, 'SSE 响应应含 data 行');
    return JSON.parse(last.slice(5).trim()) as JsonRpcResponse;
  }
  return JSON.parse(text) as JsonRpcResponse;
}

function textOf(res: JsonRpcResponse): string {
  const part = res.result?.content?.find((c) => c.type === 'text');
  return part?.text ?? '';
}

/** 手写一个指定 created 的项目文件（时间过滤测试用；新旧格式均支持）。 */
async function seedProject(dir: string, name: string, created: string, body: string): Promise<void> {
  await mkdir(dir, { recursive: true });
  const datePart = created.slice(0, 10);
  const file = join(dir, `${name}_${datePart}.md`);
  const content = ['---', `name: ${name}`, `created: ${created}`, '---', '', `# ${name}`, '', body, ''].join('\n');
  await writeFile(file, content, 'utf8');
}

describe('pkb-mcp V2 端到端（AC-001~017 全链路）', () => {
  it('AC-001 全新部署自举 + 全链路：首调 create 自动建 99_Meta，落盘六段结构', async () => {
    const srv = await startServer();
    const client = await connect(srv.url);
    try {
      const r = await rawCall(srv.url, TOKEN, 'create_project', {
        name: '自举项目',
        sections: { 项目背景: '全新部署首次创建', 项目近期情况: ['完成自举验证'] },
      });
      assert.equal(r.result?.isError, undefined, `应成功：${textOf(r)}`);
      const configText = await readFile(join(srv.metaDir, 'kb-config.md'), 'utf8');
      assert.match(configText, /当前生效模板/);
      const templateText = await readFile(join(srv.metaDir, 'templates', DEFAULT_TEMPLATE_FILE), 'utf8');
      assert.match(templateText, /## 项目近期情况/);
      const text = textOf(r);
      assert.match(text, /项目创建成功/);
      assert.match(text, /段落落盘情况/);
      assert.match(text, /工作目录（空）/);
    } finally {
      await client.close();
      await srv.close();
    }
  });

  it('AC-004/005 非法入参拒绝：未知段落名 / 全空段落', async () => {
    const srv = await startServer();
    const client = await connect(srv.url);
    try {
      const badSection = await rawCall(srv.url, TOKEN, 'create_project', {
        name: 'X1',
        sections: { 不存在的段落: '内容' },
      });
      assert.equal(badSection.result?.isError, true);
      assert.match(textOf(badSection), /段落名不合法：不存在的段落/);
      assert.match(textOf(badSection), /合法段落：/);

      const allEmpty = await rawCall(srv.url, TOKEN, 'create_project', {
        name: 'X2',
        sections: { 项目背景: '   ', 项目近期情况: [] },
      });
      assert.equal(allEmpty.result?.isError, true);
      assert.match(textOf(allEmpty), /至少提供一个段落的描述内容/);
    } finally {
      await client.close();
      await srv.close();
    }
  });

  it('AC-007/E-10 配置在但模板被删：create 拒绝并提示路径', async () => {
    const srv = await startServer();
    const client = await connect(srv.url);
    try {
      // 首调触发自举
      await rawCall(srv.url, TOKEN, 'create_project', { name: '预热', sections: { 项目背景: 'x' } });
      const { rm: rmFile } = await import('node:fs/promises');
      await rmFile(join(srv.metaDir, 'templates', DEFAULT_TEMPLATE_FILE));
      const r = await rawCall(srv.url, TOKEN, 'create_project', {
        name: '模板缺失项目',
        sections: { 项目背景: 'x' },
      });
      assert.equal(r.result?.isError, true);
      assert.match(textOf(r), /生效模板文件缺失/);
    } finally {
      await client.close();
      await srv.close();
    }
  });

  it('AC-006 模板 v2 切换生效：create 按新模板段落结构落盘', async () => {
    const srv = await startServer();
    const client = await connect(srv.url);
    try {
      await rawCall(srv.url, TOKEN, 'create_project', { name: '预热2', sections: { 项目背景: 'x' } });
      const v2 = '# 项目模板-v2\n\n## 项目背景\ntype: text\n\n## 验收标准\ntype: list\n';
      await writeFile(join(srv.metaDir, 'templates', '项目模板-v2.md'), v2, 'utf8');
      await writeFile(
        join(srv.metaDir, 'kb-config.md'),
        '# 知识库配置\n\n当前生效模板：项目模板-v2.md\n',
        'utf8',
      );
      const r = await rawCall(srv.url, TOKEN, 'create_project', {
        name: 'V2结构项目',
        sections: { 验收标准: ['用例一'] },
      });
      assert.equal(r.result?.isError, undefined, `应按 v2 成功：${textOf(r)}`);
      const files = await readFile(
        join(srv.dir, '01_Projects', 'V2结构项目_' + new Date().toISOString().slice(0, 10) + '.md'),
        'utf8',
      ).catch(() => undefined);
      // 文件名日期取本地时区，ISO 截取在跨时区日界可能不一致，退化为全文检索断言
      const found =
        files ??
        (await (async () => {
          const { readdir } = await import('node:fs/promises');
          const names = await readdir(join(srv.dir, '01_Projects'));
          return readFile(join(srv.dir, '01_Projects', names.find((n) => n.startsWith('V2结构项目')) ?? ''), 'utf8');
        })());
      assert.match(found, /^## 验收标准$/m);
      assert.match(found, /- 用例一/);
      assert.doesNotMatch(found, /^## 项目近期情况$/m, '不应按 v1 段落落盘');
    } finally {
      await client.close();
      await srv.close();
    }
  });

  it('AC-008/009/010/011/012/017 search 时间区间：过滤/纯区间/交集/格式/无参/倒置', async () => {
    const srv = await startServer();
    const client = await connect(srv.url);
    try {
      // 种子：不同创建时间的旧格式文件 + 列表段新文件
      await seedProject(join(srv.dir, '01_Projects'), '一月项目', '2026-01-05 09:00', '一月的自由文本，含部署');
      await seedProject(join(srv.dir, '01_Projects'), '六月项目', '2026-06-10 09:00', '六月的自由文本');
      const r1 = await rawCall(srv.url, TOKEN, 'create_project', {
        name: '今天项目',
        sections: { 项目近期情况: ['近期完成事项含部署演练'], 项目背景: '今天建的结构化项目' },
      });
      assert.equal(r1.result?.isError, undefined, `种子创建应成功：${textOf(r1)}`);

      // AC-008 区间过滤（与关键词交集）
      const range = await rawCall(srv.url, TOKEN, 'search_projects', {
        keyword: '部署',
        date_from: '2026-01-01',
        date_to: '2026-01-31',
      });
      assert.equal(range.result?.isError, undefined, textOf(range));
      assert.match(textOf(range), /一月项目/);
      assert.doesNotMatch(textOf(range), /今天项目/, '一月区间不应含今天项目');

      // AC-009 纯时间查询（无关键词）
      const pure = await rawCall(srv.url, TOKEN, 'search_projects', {
        keyword: '',
        date_from: '2026-06-01',
        date_to: '2026-06-30',
      });
      assert.match(textOf(pure), /六月项目/);
      assert.doesNotMatch(textOf(pure), /一月项目/);

      // AC-010 关键词 ∩ 区间同时生效：今天项目关键词命中且在 12 月区间内；一月项目关键词命中但区间外
      const both = await rawCall(srv.url, TOKEN, 'search_projects', {
        keyword: '部署',
        date_from: '2026-12-01',
        date_to: '2026-12-31',
      });
      assert.doesNotMatch(textOf(both), /一月项目/, '区间外虽有部署关键词但不命中');
      assert.match(textOf(both), /今天项目/, '区间内列表段含部署应命中');

      // AC-011 时间格式非法
      const badFmt = await rawCall(srv.url, TOKEN, 'search_projects', {
        keyword: 'x',
        date_from: '2026/01/01',
      });
      assert.equal(badFmt.result?.isError, true);
      assert.match(textOf(badFmt), /时间格式应为 YYYY-MM-DD/);

      // AC-012 无关键词且无时间参数
      const noParam = await rawCall(srv.url, TOKEN, 'search_projects', { keyword: '' });
      assert.equal(noParam.result?.isError, true);
      assert.match(textOf(noParam), /至少提供关键词或时间区间之一/);

      // AC-017 区间倒置
      const reversed = await rawCall(srv.url, TOKEN, 'search_projects', {
        keyword: '',
        date_from: '2026-06-01',
        date_to: '2026-05-01',
      });
      assert.equal(reversed.result?.isError, true);
      assert.match(textOf(reversed), /起始时间晚于截止时间/);
    } finally {
      await client.close();
      await srv.close();
    }
  });

  it('AC-013/014/015 get_project：命中含段落/旧文件标空/不存在', async () => {
    const srv = await startServer();
    const client = await connect(srv.url);
    try {
      const mk = await rawCall(srv.url, TOKEN, 'create_project', {
        name: '详情项目',
        sections: { 项目背景: '详情背景内容', 项目近期情况: ['条目甲', '条目乙'] },
      });
      assert.equal(mk.result?.isError, undefined, textOf(mk));

      // AC-013 命中：段落结构化返回，缺失段标注空
      const got = await rawCall(srv.url, TOKEN, 'get_project', { name: '详情项目' });
      assert.equal(got.result?.isError, undefined, textOf(got));
      const text = textOf(got);
      assert.match(text, /创建时间/);
      assert.match(text, /## 项目背景/);
      assert.match(text, /详情背景内容/);
      assert.match(text, /条目甲/);
      assert.match(text, /## 工作目录（空）/);

      // AC-014 V1 旧格式文件：正常返回，段落空 + legacyText 带出
      await seedProject(join(srv.dir, '01_Projects'), '一月项目', '2026-01-05 09:00', '旧文件自由文本内容');
      const old = await rawCall(srv.url, TOKEN, 'get_project', { name: '一月项目' });
      assert.equal(old.result?.isError, undefined, textOf(old));
      assert.match(textOf(old), /旧文件自由文本内容/);
      assert.match(textOf(old), /（空）/);

      // AC-015 不存在
      const missing = await rawCall(srv.url, TOKEN, 'get_project', { name: '不存在的项目' });
      assert.equal(missing.result?.isError, true);
      assert.match(textOf(missing), /项目不存在/);
    } finally {
      await client.close();
      await srv.close();
    }
  });

  it('AC-016 列表段参与关键词匹配（无时间参数）', async () => {
    const srv = await startServer();
    const client = await connect(srv.url);
    try {
      await rawCall(srv.url, TOKEN, 'create_project', {
        name: '列表命中项目',
        sections: { 项目近期情况: ['近期完成事项含部署'] },
      });
      const r = await rawCall(srv.url, TOKEN, 'search_projects', { keyword: '部署' });
      assert.equal(r.result?.isError, undefined, textOf(r));
      assert.match(textOf(r), /列表命中项目/);
    } finally {
      await client.close();
      await srv.close();
    }
  });

  it('重名拒绝（BR-001 沿用）与并发同名串行化：恰好一个成功', async () => {
    const srv = await startServer();
    const client = await connect(srv.url);
    try {
      const seed = await rawCall(srv.url, TOKEN, 'create_project', {
        name: '详情项目',
        sections: { 项目背景: 'x' },
      });
      assert.equal(seed.result?.isError, undefined, textOf(seed));
      const dup = await rawCall(srv.url, TOKEN, 'create_project', {
        name: '详情项目',
        sections: { 项目背景: 'x' },
      });
      assert.equal(dup.result?.isError, true);
      assert.match(textOf(dup), /已存在同名项目/);

      const [r1, r2, r3] = await Promise.all([
        rawCall(srv.url, TOKEN, 'create_project', { name: '并发项目', sections: { 项目背景: 'a' } }),
        rawCall(srv.url, TOKEN, 'create_project', { name: '并发项目', sections: { 项目背景: 'b' } }),
        rawCall(srv.url, TOKEN, 'create_project', { name: '并发项目', sections: { 项目背景: 'c' } }),
      ]);
      const okCount = [r1, r2, r3].filter((r) => r.result?.isError === undefined).length;
      assert.equal(okCount, 1, '并发同名应恰好成功一个');
    } finally {
      await client.close();
      await srv.close();
    }
  });

  it('错误 token 拒绝（安全沿用）', async () => {
    const srv = await startServer();
    const client = await connect(srv.url);
    try {
      const r = await rawCall(srv.url, 'wrong-token', 'search_projects', { keyword: 'x' });
      assert.equal(r.error !== undefined || r.result?.isError === true, true);
    } finally {
      await client.close();
      await srv.close();
    }
  });

  it('PRD-2026-004 AC-009/AC-015：create 写入模板声明 + update_project 部分更新链路', async () => {
    const srv = await startServer();
    const client = await connect(srv.url);
    try {
      // AC-009：create 落盘文件 frontmatter 含 template 声明
      const c = await rawCall(srv.url, TOKEN, 'create_project', {
        name: '更新链路项目',
        sections: { 项目背景: '初始背景' },
      });
      assert.equal(c.result?.isError, undefined, textOf(c));
      const created = await readFile(join(srv.dir, '01_Projects', `更新链路项目_${today()}.md`), 'utf8');
      assert.match(created, new RegExp(`^template: ${DEFAULT_TEMPLATE_FILE}$`, 'm'));

      // AC-015：会话回写近期情况，其余段零变化
      const u = await rawCall(srv.url, TOKEN, 'update_project', {
        name: '更新链路项目',
        sections: { 项目近期情况: ['004 编码完成'] },
      });
      assert.equal(u.result?.isError, undefined, textOf(u));
      assert.match(textOf(u), /项目更新成功/);
      assert.match(textOf(u), /本次更新段落：项目近期情况/);
      const after = await readFile(join(srv.dir, '01_Projects', `更新链路项目_${today()}.md`), 'utf8');
      assert.match(after, /初始背景/, '未提及段保持原样');
      assert.match(after, /- 004 编码完成/);

      // 更新不存在项目：工具层拒绝文案
      const nf = await rawCall(srv.url, TOKEN, 'update_project', { name: '幽灵', sections: { 项目背景: 'x' } });
      assert.equal(nf.result?.isError, true);
      assert.match(textOf(nf), /项目不存在/);
    } finally {
      await client.close();
      await srv.close();
    }
  });
});

function today(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

describe('pkb-mcp 生命周期端到端（PRD-2026-005 AC-001~014 抽样）', () => {
  it('S1 tools/list 八工具齐全 + delete 描述含确认红线（AC-012）', async () => {
    const srv = await startServer();
    const client = await connect(srv.url);
    try {
      const { tools } = await client.listTools();
      const names = tools.map((t) => t.name).sort();
      assert.deepEqual(names, [
        'archive_project',
        'create_project',
        'delete_project',
        'get_project',
        'rename_project',
        'restore_project',
        'search_projects',
        'update_project',
      ]);
      const del = tools.find((t) => t.name === 'delete_project');
      assert.ok(del, 'delete_project 注册');
      assert.ok(del.description!.includes('不可逆'), '描述含不可逆（AC-012）');
      assert.ok(del.description!.includes('调用前必须获得用户确认'), '描述含用户确认红线（AC-012）');
    } finally {
      await client.close();
      await srv.close();
    }
  });

  it('S2 生命周期全链路：create → archive → search 默认零命中 → get 归档标注 → restore → rename → delete 两步制（AC-001/002/003/005/007）', async () => {
    const srv = await startServer();
    const client = await connect(srv.url);
    try {
      // create
      const cr = await client.callTool({ name: 'create_project', arguments: { name: '链路项目', sections: { 项目背景: '链路测试背景' } } });
      assert.equal((cr.content?.[0]?.text ?? '').includes('项目创建成功'), true);

      // archive
      const ar = await client.callTool({ name: 'archive_project', arguments: { name: '链路项目' } });
      assert.equal((ar.content?.[0]?.text ?? '').includes('项目已归档'), true);

      // search 默认零命中
      const s1 = await client.callTool({ name: 'search_projects', arguments: { keyword: '链路项目' } });
      assert.equal((s1.content?.[0]?.text ?? '').includes('未命中任何项目'), true);

      // search includeArchived 命中带标注（AC-002）
      const s2 = await client.callTool({ name: 'search_projects', arguments: { keyword: '链路项目', includeArchived: true } });
      assert.equal((s2.content?.[0]?.text ?? '').includes('（已归档）'), true);

      // get 归档命中带标注（AC-003）
      const g = await client.callTool({ name: 'get_project', arguments: { name: '链路项目' } });
      const gText = g.content?.[0]?.text ?? '';
      assert.equal(gText.includes('（已归档）'), true);
      assert.equal(gText.includes('restore_project 恢复'), true);

      // restore
      const rs = await client.callTool({ name: 'restore_project', arguments: { name: '链路项目' } });
      assert.equal((rs.content?.[0]?.text ?? '').includes('项目已恢复到活跃区'), true);

      // rename
      const rn = await client.callTool({ name: 'rename_project', arguments: { name: '链路项目', newName: '链路项目改' } });
      const rnText = rn.content?.[0]?.text ?? '';
      assert.equal(rnText.includes('项目已重命名'), true);
      assert.equal(rnText.includes('不会自动更新'), true);

      // delete 两步制：活跃区直接删被拒
      const d1 = await client.callTool({ name: 'delete_project', arguments: { name: '链路项目改', confirm: true } });
      assert.equal((d1.content?.[0]?.text ?? '').includes('先归档'), true);
      assert.equal(d1.isError, true);

      // 归档后 confirm:false 被拒（AC-006；缺失参数由协议层拦截，应用层 CONFIRM_REQUIRED 路径在 application 测试覆盖）
      await client.callTool({ name: 'archive_project', arguments: { name: '链路项目改' } });
      const d2 = await client.callTool({ name: 'delete_project', arguments: { name: '链路项目改', confirm: false } });
      assert.equal((d2.content?.[0]?.text ?? '').includes('confirm: true'), true);
      assert.equal(d2.isError, true);

      // confirm:true 删除成功（AC-005）
      const d3 = await client.callTool({ name: 'delete_project', arguments: { name: '链路项目改', confirm: true } });
      assert.equal((d3.content?.[0]?.text ?? '').includes('项目已彻底删除'), true);
    } finally {
      await client.close();
      await srv.close();
    }
  });
});
