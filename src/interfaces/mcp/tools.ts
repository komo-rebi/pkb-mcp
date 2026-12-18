import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CreateProjectUseCase } from '../../application/create-project.ts';
import type { SearchProjectsUseCase } from '../../application/search-projects.ts';
import { logToolCall } from '../../infra/logger.ts';

export interface ToolDeps {
  create: CreateProjectUseCase;
  search: SearchProjectsUseCase;
}

/**
 * MCP 工具注册（F-001/F-002）：协议翻译层，只做入参转递、结果/文案包装，无业务判断。
 * 业务文案（成功摘要、E-01~E-07、E-02 已存在信息）由应用层结果驱动。
 */
export function registerTools(server: McpServer, deps: ToolDeps): void {
  server.registerTool(
    'create_project',
    {
      title: '新建项目',
      description:
        '在个人知识库 01_Projects/ 创建项目笔记（Obsidian Markdown，含项目名称/创建时间/描述）。项目名称全局唯一，重复创建会被拒绝。',
      inputSchema: {
        name: z.string().describe('项目名称（必填，≤100 字符，不含 \\ / : * ? " < > |）'),
        description: z.string().describe('项目描述（必填，可为多行）'),
      },
    },
    async (args) => {
      const start = Date.now();
      const name = typeof args.name === 'string' ? args.name : '';
      const description = typeof args.description === 'string' ? args.description : '';
      const result = await deps.create.execute(name, description);
      if (result.ok) {
        logToolCall('create_project', `成功 name="${result.project.name.value}"`, Date.now() - start);
        return {
          content: [
            {
              type: 'text' as const,
              text: [
                '项目创建成功。',
                `- 文件路径：${result.location}`,
                `- 项目名称：${result.project.name.value}`,
                `- 创建时间：${result.project.createdAt.full()}`,
                `- 项目描述：${result.project.description.value}`,
              ].join('\n'),
            },
          ],
        };
      }
      if (result.code === 'DUPLICATE_NAME') {
        logToolCall('create_project', `拒绝（重名）name="${name.trim()}"`, Date.now() - start);
        return {
          isError: true,
          content: [
            {
              type: 'text' as const,
              text: [
                result.message,
                '已有项目信息：',
                `- 项目名称：${result.existing.name}`,
                `- 创建时间：${result.existing.createdAt}`,
                `- 项目描述：${result.existing.description}`,
                `- 文件路径：${result.existing.location}`,
              ].join('\n'),
            },
          ],
        };
      }
      logToolCall(
        'create_project',
        `拒绝（${result.code}）name="${name.trim()}"`,
        Date.now() - start,
      );
      return { isError: true, content: [{ type: 'text' as const, text: result.message }] };
    },
  );

  server.registerTool(
    'search_projects',
    {
      title: '检索项目',
      description:
        '按关键词检索个人知识库项目，匹配范围=项目名称+项目描述（子串包含，英文不区分大小写），返回命中项目列表（名称/创建时间/描述/文件路径），按创建时间从新到旧排列。',
      inputSchema: {
        keyword: z.string().describe('检索关键词（必填，非空）'),
      },
    },
    async (args) => {
      const start = Date.now();
      const keyword = typeof args.keyword === 'string' ? args.keyword : '';
      const result = await deps.search.execute(keyword);
      if (!result.ok) {
        logToolCall('search_projects', '拒绝（关键词为空）', Date.now() - start);
        return { isError: true, content: [{ type: 'text' as const, text: result.message }] };
      }
      logToolCall(
        'search_projects',
        `keyword="${keyword.trim()}" 命中=${result.hits.length}`,
        Date.now() - start,
      );
      if (result.hits.length === 0) {
        return { content: [{ type: 'text' as const, text: '未命中任何项目（空列表）。' }] };
      }
      const lines = [`命中 ${result.hits.length} 个项目：`];
      for (const [i, hit] of result.hits.entries()) {
        lines.push(
          `${i + 1}. ${hit.name}`,
          `   创建时间：${hit.createdAt}`,
          `   描述：${hit.description}`,
          `   文件路径：${hit.location}`,
        );
      }
      return { content: [{ type: 'text' as const, text: lines.join('\n') }] };
    },
  );
}
