import type { Express, NextFunction, Request, Response } from 'express';
import express from 'express';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { ToolDeps } from './tools.ts';
import { registerTools } from './tools.ts';
import { log } from '../../infra/logger.ts';

export interface ServerDeps extends ToolDeps {
  token: string;
}

/**
 * streamable HTTP 入站（stateless 模式）：每请求独立 server+transport。
 * 鉴权：Authorization: Bearer <token>（访谈第 3 题口径）；仅绑定 127.0.0.1 由 main 决定。
 */
export function createApp(deps: ServerDeps): Express {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.use('/mcp', (req: Request, res: Response, next: NextFunction) => {
    const auth = req.headers.authorization;
    if (auth !== `Bearer ${deps.token}`) {
      log(`鉴权失败 src=${req.ip ?? '未知'} tool=入口拦截`);
      res.status(401).json({ error: 'Unauthorized：缺少或错误的 Bearer token' });
      return;
    }
    next();
  });

  app.post('/mcp', (req: Request, res: Response) => {
    void handlePost(deps, req, res);
  });

  app.get('/mcp', (_req: Request, res: Response) => {
    res.status(405).json({ error: 'Method Not Allowed：本服务为 stateless 模式，仅支持 POST' });
  });

  app.delete('/mcp', (_req: Request, res: Response) => {
    res.status(405).json({ error: 'Method Not Allowed' });
  });

  return app;
}

async function handlePost(deps: ServerDeps, req: Request, res: Response): Promise<void> {
  const server = new McpServer({ name: 'pkb-mcp', version: '0.4.0' });
  registerTools(server, deps);
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  res.on('close', () => {
    void transport.close();
    void server.close();
  });
  await server.connect(transport);
  await transport.handleRequest(req, res, req.body);
}
