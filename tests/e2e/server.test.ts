import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm, writeFile, mkdir, readFile } from 'node:fs/promises';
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
import { CreateTaskUseCase } from '../../src/application/create-task.ts';
import { SearchTaskUseCase } from '../../src/application/search-task.ts';
import { GetTaskUseCase } from '../../src/application/get-task.ts';
import { UpdateTaskStatusUseCase } from '../../src/application/update-task-status.ts';
import { WriteQueue } from '../../src/application/write-queue.ts';
import { MarkdownProjectRepository } from '../../src/adapter/markdown-project-repository.ts';
import { MarkdownTaskRepository } from '../../src/adapter/markdown-task-repository.ts';
import { KbMetaMarkdownRepository } from '../../src/adapter/kb-meta-markdown-repository.ts';
import { DEFAULT_TEMPLATE_FILE } from '../../src/domain/default-template.ts';
import { DEFAULT_TASK_TEMPLATE_FILE } from '../../src/domain/default-task-template.ts';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const TOKEN = 'test-token-abc123';

interface Srv {
  url: string;
  close: () => Promise<void>;
  dir: string;
  tasksDir: string;
  metaDir: string;
}

async function startServer(): Promise<Srv> {
  const dir = await mkdtemp(join(tmpdir(), 'pkb-e2e-'));
  const projectsDir = join(dir, '01_Projects');
  const archiveDir = join(dir, '90_Archive');
  const tasksDir = join(dir, '02_Tasks');
  const metaDir = join(dir, '99_Meta');
  const repo = new MarkdownProjectRepository(projectsDir, archiveDir);
  const taskRepo = new MarkdownTaskRepository(tasksDir);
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
    createTask: new CreateTaskUseCase(taskRepo, repo, meta, queue),
    searchTask: new SearchTaskUseCase(taskRepo, meta, queue),
    getTask: new GetTaskUseCase(taskRepo, meta, queue),
    updateTaskStatus: new UpdateTaskStatusUseCase(taskRepo, queue),
    token: TOKEN,
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/mcp`,
    dir,
    tasksDir,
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
  it('S1 tools/list 十二工具齐全（005 八工具 + 003 任务四工具）+ delete 描述含确认红线（AC-012）', async () => {
    const srv = await startServer();
    const client = await connect(srv.url);
    try {
      const { tools } = await client.listTools();
      const names = tools.map((t) => t.name).sort();
      assert.deepEqual(names, [
        'archive_project',
        'create_project',
        'create_task',
        'delete_project',
        'get_project',
        'get_task',
        'rename_project',
        'restore_project',
        'search_projects',
        'search_task',
        'update_project',
        'update_task',
        'update_task_status',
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

describe('pkb-mcp 任务实体端到端（PRD-2026-003 AC-001~021 抽样）', () => {
  it('AC-001/007 全新部署：create_task 仅名称 → 02_Tasks 落盘 status=待办 + 双指针自举（含任务模板文件）', async () => {
    const srv = await startServer();
    const client = await connect(srv.url);
    try {
      const r = await rawCall(srv.url, TOKEN, 'create_task', { name: '冒烟任务' });
      assert.equal(r.result?.isError, undefined, `应成功：${textOf(r)}`);
      const text = textOf(r);
      assert.match(text, /任务创建成功/);
      assert.match(text, /初始状态：待办/);
      assert.match(text, /所属项目：无（独立任务）/);
      const files = await readdir(srv.tasksDir);
      assert.equal(files.length, 1);
      const saved = await readFile(join(srv.tasksDir, files[0]!), 'utf8');
      assert.match(saved, /^status: 待办$/m);
      assert.match(saved, /^template: 任务模板-v1\.md$/m);
      assert.match(saved, /^## 目标$/m);
      assert.match(saved, /^## 备注$/m);
      // 双指针自举（AC-007 全新部署）
      const configText = await readFile(join(srv.metaDir, 'kb-config.md'), 'utf8');
      assert.match(configText, /^当前生效任务模板：任务模板-v1\.md$/m);
    } finally {
      await client.close();
      await srv.close();
    }
  });

  it('AC-002/003/004 create_task 带 project / 不存在项目 / 重名（trim 变体）', async () => {
    const srv = await startServer();
    const client = await connect(srv.url);
    try {
      await rawCall(srv.url, TOKEN, 'create_project', { name: '宿主项目', sections: { 项目背景: 'x' } });
      const ok = await rawCall(srv.url, TOKEN, 'create_task', { name: '挂靠任务', project: '宿主项目', sections: { 目标: 'x' } });
      assert.equal(ok.result?.isError, undefined, textOf(ok));
      assert.match(textOf(ok), /所属项目：宿主项目/);

      const missing = await rawCall(srv.url, TOKEN, 'create_task', { name: '孤儿任务', project: '不存在项目' });
      assert.equal(missing.result?.isError, true);
      assert.match(textOf(missing), /项目不存在：不存在项目，请先创建项目或去掉 project 参数/);

      const dup = await rawCall(srv.url, TOKEN, 'create_task', { name: '  挂靠任务 ' });
      assert.equal(dup.result?.isError, true);
      assert.match(textOf(dup), /已存在同名任务/);
      assert.match(textOf(dup), /已有任务信息/);
    } finally {
      await client.close();
      await srv.close();
    }
  });

  it('AC-009/010/011/012/013 update_task_status：合法流转/直跳/终态拒绝/值域/不存在', async () => {
    const srv = await startServer();
    const client = await connect(srv.url);
    try {
      await rawCall(srv.url, TOKEN, 'create_task', { name: '流转冒烟任务', sections: { 目标: 'x' } });

      const inProgress = await rawCall(srv.url, TOKEN, 'update_task_status', { name: '流转冒烟任务', status: '进行中' });
      assert.equal(inProgress.result?.isError, undefined, textOf(inProgress));
      assert.match(textOf(inProgress), /新状态：进行中/);

      const done = await rawCall(srv.url, TOKEN, 'update_task_status', { name: '流转冒烟任务', status: '已完成' });
      assert.equal(done.result?.isError, undefined, textOf(done));

      // 终态拒绝 + 文件不变
      const file = join(srv.tasksDir, `流转冒烟任务_${today()}.md`);
      const before = await readFile(file, 'utf8');
      const illegal = await rawCall(srv.url, TOKEN, 'update_task_status', { name: '流转冒烟任务', status: '进行中' });
      assert.equal(illegal.result?.isError, true);
      assert.match(textOf(illegal), /当前状态为『已完成』，不允许流转到『进行中』/);
      assert.equal(await readFile(file, 'utf8'), before, '非法迁移文件零变化');

      const invalid = await rawCall(srv.url, TOKEN, 'update_task_status', { name: '流转冒烟任务', status: '挂起' });
      assert.equal(invalid.result?.isError, true);
      assert.match(textOf(invalid), /状态值应为：待办\/进行中\/已完成\/已取消/);

      const notFound = await rawCall(srv.url, TOKEN, 'update_task_status', { name: '幽灵任务', status: '进行中' });
      assert.equal(notFound.result?.isError, true);
      assert.match(textOf(notFound), /任务不存在：幽灵任务/);
    } finally {
      await client.close();
      await srv.close();
    }
  });

  it('AC-014/015/016/017/018 search_task：状态过滤/项目过滤/四维交集/全空拒绝/非法时间', async () => {
    const srv = await startServer();
    const client = await connect(srv.url);
    try {
      await rawCall(srv.url, TOKEN, 'create_project', { name: '检索宿主', sections: { 项目背景: 'x' } });
      await rawCall(srv.url, TOKEN, 'create_task', { name: '待办任务', project: '检索宿主', sections: { 目标: '部署演练相关' } });
      await rawCall(srv.url, TOKEN, 'create_task', { name: '进行中任务', project: '检索宿主', sections: { 当前进展: '部署演练中' } });
      await rawCall(srv.url, TOKEN, 'update_task_status', { name: '进行中任务', status: '进行中' });
      await rawCall(srv.url, TOKEN, 'create_task', { name: '独立任务', sections: { 备注: '与部署无关' } });

      // AC-014 仅 status=待办
      const byStatus = await rawCall(srv.url, TOKEN, 'search_task', { status: '待办' });
      assert.equal(byStatus.result?.isError, undefined, textOf(byStatus));
      assert.match(textOf(byStatus), /待办任务/);
      assert.doesNotMatch(textOf(byStatus), /进行中任务/);

      // AC-015 project 过滤 + 不存在项目空列表
      const byProject = await rawCall(srv.url, TOKEN, 'search_task', { project: '检索宿主' });
      assert.match(textOf(byProject), /待办任务/);
      assert.match(textOf(byProject), /进行中任务/);
      assert.doesNotMatch(textOf(byProject), /独立任务/);
      const ghostProject = await rawCall(srv.url, TOKEN, 'search_task', { project: '不存在项目' });
      assert.equal(ghostProject.result?.isError, undefined);
      assert.match(textOf(ghostProject), /未命中任何任务/);

      // AC-016 四维交集：关键词+状态+项目（时间维度由 application/adapter 层测试覆盖，此处三维全上验证交集）
      const intersect = await rawCall(srv.url, TOKEN, 'search_task', { keyword: '部署', status: '进行中', project: '检索宿主' });
      assert.match(textOf(intersect), /进行中任务/);
      assert.doesNotMatch(textOf(intersect), /待办任务/, '待办任务同词命中但状态维不同');
      assert.doesNotMatch(textOf(intersect), /独立任务/, '项目维不同');

      // AC-017 全空
      const empty = await rawCall(srv.url, TOKEN, 'search_task', {});
      assert.equal(empty.result?.isError, true);
      assert.match(textOf(empty), /至少提供关键词\/时间区间\/状态\/项目之一/);

      // AC-018 非法时间格式
      const badTime = await rawCall(srv.url, TOKEN, 'search_task', { keyword: 'x', date_from: '2026/01/01' });
      assert.equal(badTime.result?.isError, true);
      assert.match(textOf(badTime), /时间格式应为 YYYY-MM-DD/);
    } finally {
      await client.close();
      await srv.close();
    }
  });

  it('AC-019/020/021 get_task：命中结构化/手建文件待办兜底/不存在', async () => {
    const srv = await startServer();
    const client = await connect(srv.url);
    try {
      await rawCall(srv.url, TOKEN, 'create_project', { name: '详情宿主', sections: { 项目背景: 'x' } });
      await rawCall(srv.url, TOKEN, 'create_task', { name: '详情任务', project: '详情宿主', sections: { 目标: '按期上线' } });
      const got = await rawCall(srv.url, TOKEN, 'get_task', { name: '详情任务' });
      assert.equal(got.result?.isError, undefined, textOf(got));
      const text = textOf(got);
      assert.match(text, /当前状态：待办/);
      assert.match(text, /所属项目：详情宿主/);
      assert.match(text, /创建时间/);
      assert.match(text, /## 目标/);
      assert.match(text, /按期上线/);
      assert.match(text, /## 下一步（空）/);

      // AC-020 手建文件（无 frontmatter）
      await mkdir(srv.tasksDir, { recursive: true });
      await writeFile(join(srv.tasksDir, '手建任务_2026-01-02.md'), '# 手建任务\n\n手写待办正文\n', 'utf8');
      const manual = await rawCall(srv.url, TOKEN, 'get_task', { name: '手建任务' });
      assert.equal(manual.result?.isError, undefined, textOf(manual));
      assert.match(textOf(manual), /当前状态：待办/);
      assert.match(textOf(manual), /手写待办正文/);

      // AC-021 不存在
      const missing = await rawCall(srv.url, TOKEN, 'get_task', { name: '幽灵任务' });
      assert.equal(missing.result?.isError, true);
      assert.match(textOf(missing), /任务不存在：幽灵任务/);
    } finally {
      await client.close();
      await srv.close();
    }
  });

  it('并发 create_task 与 create_project 串行化（共用写队列，跨实体写互斥）', async () => {
    const srv = await startServer();
    const client = await connect(srv.url);
    try {
      const [t1, t2, p1] = await Promise.all([
        rawCall(srv.url, TOKEN, 'create_task', { name: '并发任务', sections: { 目标: 'a' } }),
        rawCall(srv.url, TOKEN, 'create_task', { name: '并发任务', sections: { 目标: 'b' } }),
        rawCall(srv.url, TOKEN, 'create_project', { name: '并发项目', sections: { 项目背景: 'a' } }),
      ]);
      assert.equal(t1.result?.isError, undefined, textOf(t1));
      assert.equal(t2.result?.isError, true, '并发同名任务应恰好成功一个');
      assert.equal(p1.result?.isError, undefined, textOf(p1));
      const files = await readdir(srv.tasksDir);
      assert.equal(files.length, 1, '02_Tasks 仅落一个并发任务文件');
    } finally {
      await client.close();
      await srv.close();
    }
  });
});
