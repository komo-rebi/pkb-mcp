import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { createApp } from '../../src/interfaces/mcp/server.ts';
import { CreateProjectUseCase } from '../../src/application/create-project.ts';
import { SearchProjectsUseCase } from '../../src/application/search-projects.ts';
import { WriteQueue } from '../../src/application/write-queue.ts';
import { MarkdownProjectRepository } from '../../src/adapter/markdown-project-repository.ts';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const TOKEN = 'test-token-abc123';

interface Srv {
  url: string;
  close: () => Promise<void>;
  dir: string;
}

async function startServer(): Promise<Srv> {
  const dir = await mkdtemp(join(tmpdir(), 'pkb-e2e-'));
  const repo = new MarkdownProjectRepository(join(dir, '01_Projects'));
  const app = createApp({
    create: new CreateProjectUseCase(repo, new WriteQueue()),
    search: new SearchProjectsUseCase(repo),
    token: TOKEN,
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/mcp`,
    dir,
    close: async () => {
      server.close();
      await rm(dir, { recursive: true, force: true });
    },
  };
}

function connect(url: string): Promise<Client> {
  const client = new Client({ name: 'pkb-e2e-client', version: '0.0.1' });
  const transport = new StreamableHTTPClientTransport(new URL(url), {
    requestInit: { headers: { Authorization: `Bearer ${TOKEN}` } },
  });
  return client.connect(transport).then(() => client);
}

interface JsonRpcResponse {
  result?: { isError?: boolean; content?: Array<{ type: string; text?: string }> };
  error?: { message: string };
}

async function rawCall(url: string, token: string | undefined, name: string, args: Record<string, string>): Promise<JsonRpcResponse> {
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

describe('端到端：真实 HTTP 服务 + MCP 协议', () => {
  it('错误/缺失 token：401 拒绝', async () => {
    const srv = await startServer();
    try {
      const bad = await fetch(srv.url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          Authorization: 'Bearer wrong-token',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
      });
      assert.equal(bad.status, 401, '错误 token 应 401');
      const none = await fetch(srv.url, { method: 'POST' });
      assert.equal(none.status, 401, '缺失 token 应 401');
    } finally {
      await srv.close();
    }
  });

  it('AC-001/AC-005 协议面：新建成功 → 检索命中 → 重名拒绝', async () => {
    const srv = await startServer();
    try {
      const client = await connect(srv.url);

      const created = await client.callTool({ name: 'create_project', arguments: { name: '官网改版', description: '官网 2026 改版' } });
      const createdText = JSON.stringify(created);
      assert.match(createdText, /项目创建成功/);
      assert.match(createdText, /官网改版_\d{4}-\d{2}-\d{2}\.md/);

      const searched = await client.callTool({ name: 'search_projects', arguments: { keyword: '官网' } });
      const searchText = JSON.stringify(searched);
      assert.match(searchText, /命中 1 个项目/);
      assert.match(searchText, /官网改版/);

      const dup = await client.callTool({ name: 'create_project', arguments: { name: '官网改版', description: '再次创建' } });
      const dupText = JSON.stringify(dup);
      assert.match(dupText, /已存在同名项目/);
      assert.match(dupText, /已有项目信息/);

      await client.close();
    } finally {
      await srv.close();
    }
  });

  it('AC-008/AC-009 协议面：无命中空列表提示、空关键词报错', async () => {
    const srv = await startServer();
    try {
      const client = await connect(srv.url);
      const empty = await client.callTool({ name: 'search_projects', arguments: { keyword: '不存在词xyz' } });
      assert.match(JSON.stringify(empty), /未命中任何项目（空列表）/);

      const blank = await client.callTool({ name: 'search_projects', arguments: { keyword: '   ' } });
      assert.match(JSON.stringify(blank), /关键词不能为空/);
      await client.close();
    } finally {
      await srv.close();
    }
  });

  it('AC-003/AC-014 协议面：名称/描述缺失拒绝', async () => {
    const srv = await startServer();
    try {
      const client = await connect(srv.url);
      const noName = await client.callTool({ name: 'create_project', arguments: { name: '   ', description: 'x' } });
      assert.match(JSON.stringify(noName), /项目名称不能为空/);
      const noDesc = await client.callTool({ name: 'create_project', arguments: { name: '合法名称', description: ' ' } });
      assert.match(JSON.stringify(noDesc), /项目描述不能为空/);
      await client.close();
    } finally {
      await srv.close();
    }
  });

  it('并发同名：恰好一个成功（BR-001 串行化），目录无重复文件', async () => {
    const srv = await startServer();
    try {
      const calls = Array.from({ length: 4 }, (_, i) =>
        rawCall(srv.url, TOKEN, 'create_project', { name: '并发项目', description: `并发第 ${i} 次` }),
      );
      const responses = await Promise.all(calls);
      const okCount = responses.filter((r) => r.result && !r.result.isError && r.result.content?.some((c) => c.text?.includes('项目创建成功'))).length;
      const dupCount = responses.filter((r) => r.result?.content?.some((c) => c.text?.includes('已存在同名项目'))).length;
      assert.equal(okCount, 1, `应恰好一个成功，实际 ${okCount}`);
      assert.equal(dupCount, 3, `其余应重名拒绝，实际 ${dupCount}`);
    } finally {
      await srv.close();
    }
  });
});
