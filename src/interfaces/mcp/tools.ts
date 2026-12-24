import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CreateProjectUseCase } from '../../application/create-project.ts';
import type { SearchProjectsUseCase } from '../../application/search-projects.ts';
import type { GetProjectUseCase } from '../../application/get-project.ts';
import type { UpdateProjectUseCase } from '../../application/update-project.ts';
import type { ArchiveProjectUseCase } from '../../application/archive-project.ts';
import type { RestoreProjectUseCase } from '../../application/restore-project.ts';
import type { DeleteProjectUseCase } from '../../application/delete-project.ts';
import type { RenameProjectUseCase } from '../../application/rename-project.ts';
import type { CreateTaskUseCase } from '../../application/create-task.ts';
import type { UpdateTaskUseCase } from '../../application/update-task.ts';
import type { SearchTaskUseCase } from '../../application/search-task.ts';
import type { GetTaskUseCase } from '../../application/get-task.ts';
import type { UpdateTaskStatusUseCase } from '../../application/update-task-status.ts';
import { logToolCall } from '../../infra/logger.ts';

export interface ToolDeps {
  create: CreateProjectUseCase;
  search: SearchProjectsUseCase;
  get: GetProjectUseCase;
  update: UpdateProjectUseCase;
  archive: ArchiveProjectUseCase;
  restore: RestoreProjectUseCase;
  del: DeleteProjectUseCase;
  rename: RenameProjectUseCase;
  createTask: CreateTaskUseCase;
  updateTask: UpdateTaskUseCase;
  searchTask: SearchTaskUseCase;
  getTask: GetTaskUseCase;
  updateTaskStatus: UpdateTaskStatusUseCase;
}

/** 入参清洗：仅保留值为字符串或字符串数组的键（sections 映射式入参，F-001）。 */
function sanitizeSections(raw: unknown): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (raw === null || typeof raw !== 'object') {
    return out;
  }
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value === 'string' || Array.isArray(value)) {
      out[key] = value;
    }
  }
  return out;
}

/**
 * MCP 工具注册（001 F-001/F-002 + 004 F-001 + 005 F-001~F-004）：协议翻译层，
 * 只做入参转递、结果/文案包装，无业务判断。业务文案（成功摘要、异常码文案）由应用层结果驱动。
 */
export function registerTools(server: McpServer, deps: ToolDeps): void {
  server.registerTool(
    'create_project',
    {
      title: '创建项目笔记',
      description:
        '在个人知识库 01_Projects/ 创建项目笔记（Obsidian Markdown，含项目名称/创建时间/描述）。项目名称全局唯一，重复创建会被拒绝。',
      inputSchema: {
        name: z.string().describe('项目名称（必填，≤100 字符，不含 \\ / : * ? " < > |）'),
        sections: z
          .record(z.string(), z.union([z.string(), z.array(z.string())]))
          .describe(
            '项目描述段落（映射式：键=段落名，值=文本或字符串列表；段落名须与当前生效模板匹配，六段模板=项目背景/项目长期目标/项目近期情况(列表)/备注说明/工作目录/关联项目文档；至少一段有内容，未提供的段落留空）',
          ),
      },
    },
    async (args) => {
      const start = Date.now();
      const name = typeof args.name === 'string' ? args.name : '';
      const sections = sanitizeSections(args.sections);
      const result = await deps.create.execute(name, sections);
      if (result.ok) {
        const summary = result.project.sections
          .filter((s) => s.hasValue())
          .map((s) => `${s.name}(${s.type === 'list' ? '列表' : '文本'})`)
          .join('、');
        logToolCall(
          'create_project',
          `成功 name="${result.project.name.value}" 段落=[${summary}]`,
          Date.now() - start,
        );
        const sectionLines = result.project.sections.map((s) => {
          const mark = s.hasValue() ? '' : '（空）';
          return `- ${s.name}${mark}：${s.asText().replace(/\r?\n/g, ' / ') || '—'}`;
        });
        return {
          content: [
            {
              type: 'text' as const,
              text: [
                '项目创建成功。',
                `- 文件路径：${result.location}`,
                `- 项目名称：${result.project.name.value}`,
                `- 创建时间：${result.project.createdAt.full()}`,
                '段落落盘情况：',
                ...sectionLines,
              ].join('\n'),
            },
          ],
        };
      }
      if (result.code === 'DUPLICATE_NAME' && 'existing' in result) {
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
      logToolCall('create_project', `拒绝（${result.code}）name="${name.trim()}"`, Date.now() - start);
      return { isError: true, content: [{ type: 'text' as const, text: result.message }] };
    },
  );

  server.registerTool(
    'search_projects',
    {
      title: '按关键词检索个人知识库项目',
      description:
        '按关键词检索个人知识库项目，匹配范围=项目名称+项目描述+各段落内容（含列表段，子串包含，英文不区分大小写），返回命中项目列表（名称/创建时间/描述/文件路径），按创建时间从新到旧排列。',
      inputSchema: {
        keyword: z.string().describe('检索关键词（必填，非空）'),
        date_from: z.string().optional().describe('创建时间区间起点（可选，YYYY-MM-DD，含当天）'),
        date_to: z.string().optional().describe('创建时间区间终点（可选，YYYY-MM-DD，含当天）'),
        includeArchived: z
          .boolean()
          .optional()
          .describe('是否包含归档区项目（可选，默认 false=仅活跃区；true 时归档项在结果中标注「已归档」）'),
      },
    },
    async (args) => {
      const start = Date.now();
      const keyword = typeof args.keyword === 'string' ? args.keyword : '';
      const from = typeof args.date_from === 'string' ? args.date_from : undefined;
      const to = typeof args.date_to === 'string' ? args.date_to : undefined;
      const includeArchived = args.includeArchived === true;
      const result = await deps.search.execute(keyword, from, to, includeArchived);
      if (!result.ok) {
        logToolCall('search_projects', `拒绝（${result.code}）`, Date.now() - start);
        return { isError: true, content: [{ type: 'text' as const, text: result.message }] };
      }
      logToolCall(
        'search_projects',
        `keyword="${keyword.trim()}" range=[${from ?? ''}~${to ?? ''}] archived=${includeArchived} 命中=${result.hits.length}`,
        Date.now() - start,
      );
      if (result.hits.length === 0) {
        return { content: [{ type: 'text' as const, text: '未命中任何项目（空列表）。' }] };
      }
      const lines = [`命中 ${result.hits.length} 个项目：`];
      for (const [i, hit] of result.hits.entries()) {
        lines.push(
          `${i + 1}. ${hit.name}${hit.archived ? '（已归档）' : ''}`,
          `   创建时间：${hit.createdAt}`,
          `   文件路径：${hit.location}`,
        );
        for (const sec of hit.sections) {
          if (sec.content !== '') {
            lines.push(`   ${sec.name}：${sec.content}`);
          }
        }
        if (hit.legacyText !== '') {
          lines.push(`   描述（旧格式正文）：${hit.legacyText}`);
        }
      }
      return { content: [{ type: 'text' as const, text: lines.join('\n') }] };
    },
  );

  server.registerTool(
    'get_project',
    {
      title: '获取单个项目详情',
      description:
        '按项目名称获取单个项目详情：元信息（名称/创建时间/文件路径）+ 各段落结构化内容（按当前生效模板补齐，缺失段标注为空；V1 旧格式文件的自由文本在 legacyText 字段）。名称解析宽容口径：trim 后英文不区分大小写。',
      inputSchema: {
        name: z.string().describe('项目名称（必填）'),
      },
    },
    async (args) => {
      const start = Date.now();
      const name = typeof args.name === 'string' ? args.name : '';
      const result = await deps.get.execute(name);
      if (!result.ok) {
        logToolCall('get_project', `未命中 name="${name.trim()}"`, Date.now() - start);
        return { isError: true, content: [{ type: 'text' as const, text: result.message }] };
      }
      logToolCall('get_project', `命中 name="${result.name}"`, Date.now() - start);
      const sectionLines = result.sections.map((s) => {
        const toText = (c: string | readonly string[]): string =>
          typeof c === 'string' ? c : c.map((it) => `- ${it}`).join('\n   ');
        const isEmpty = typeof s.content === 'string' ? s.content.trim() === '' : s.content.length === 0;
        const mark = isEmpty ? '（空）' : '';
        return `## ${s.name}${mark}\n   ${toText(s.content) || '—'}`;
      });
      const textLines = [
        '项目详情：',
        `- 项目名称：${result.name}${result.archived ? '（已归档）' : ''}`,
        `- 创建时间：${result.createdAt}`,
        `- 文件路径：${result.location}`,
        '',
        ...sectionLines,
      ];
      if (result.archived) {
        textLines.push('', '提示：该项目位于归档区（90_Archive），已退出默认检索；可 restore_project 恢复。');
      }
      if (result.legacyText.trim() !== '') {
        textLines.push('', `旧格式自由文本（legacyText）：${result.legacyText}`);
      }
      if (result.degraded) {
        textLines.push('', `提示：${result.degraded}`);
      }
      return { content: [{ type: 'text' as const, text: textLines.join('\n') }] };
    },
  );

  server.registerTool(
    'update_project',
    {
      title: '更新项目笔记',
      description:
        '按项目名称更新单个项目笔记的段落（部分更新语义：只提交要改的段，未提及的段保持原样；段落传空值=显式清空该段）。段落名须与该项目声明模板匹配（无声明时按当前生效模板）；AI 写入知识库必须走本工具，禁止直接改文件。',
      inputSchema: {
        name: z.string().describe('项目名称（必填，须已存在）'),
        sections: z
          .record(z.string(), z.union([z.string(), z.array(z.string())]))
          .describe(
            '要更新的段落（映射式：键=段落名，值=文本或字符串列表；至少提交一段；段落传空字符串/空数组=清空该段；未提及的段保持不变）',
          ),
      },
    },
    async (args) => {
      const start = Date.now();
      const name = typeof args.name === 'string' ? args.name : '';
      const sections = sanitizeSections(args.sections);
      const result = await deps.update.execute(name, sections);
      if (!result.ok) {
        logToolCall('update_project', `拒绝（${result.code}）name="${name.trim()}"`, Date.now() - start);
        return { isError: true, content: [{ type: 'text' as const, text: result.message }] };
      }
      logToolCall(
        'update_project',
        `成功 name="${result.name}" 更新段=[${result.updated.join('、')}] 模板=${result.resolvedTemplate}`,
        Date.now() - start,
      );
      const sectionLines = result.project.sections.map((s) => {
        const touched = result.updated.includes(s.name) ? '' : '（未动）';
        const mark = s.hasValue() ? touched : '（空）';
        return `- ${s.name}${mark}：${s.asText().replace(/\r?\n/g, ' / ') || '—'}`;
      });
      return {
        content: [
          {
            type: 'text' as const,
            text: [
              '项目更新成功。',
              `- 文件路径：${result.location}`,
              `- 项目名称：${result.name}`,
              `- 本次更新段落：${result.updated.join('、')}`,
              `- 校验所用模板：${result.resolvedTemplate}`,
              '段落落盘情况：',
              ...sectionLines,
            ].join('\n'),
          },
        ],
      };
    },
  );

  server.registerTool(
    'archive_project',
    {
      title: '归档项目笔记',
      description:
        '把活跃区（01_Projects）项目移动到归档区（90_Archive，APPEND_ONLY）：文件原样保留、内容零修改，此后该项目退出默认检索（search 需 includeArchived 才可见）。可 restore_project 恢复。',
      inputSchema: {
        name: z.string().describe('项目名称（必填，须为活跃区项目）'),
      },
    },
    async (args) => {
      const start = Date.now();
      const name = typeof args.name === 'string' ? args.name : '';
      const result = await deps.archive.execute(name);
      if (!result.ok) {
        logToolCall('archive_project', `拒绝（${result.code}）name="${name.trim()}"`, Date.now() - start);
        return { isError: true, content: [{ type: 'text' as const, text: result.message }] };
      }
      logToolCall('archive_project', `成功 name="${result.name}"`, Date.now() - start);
      return {
        content: [
          {
            type: 'text' as const,
            text: [
              '项目已归档。',
              `- 文件路径：${result.location}`,
              `- 项目名称：${result.name}`,
              '- 该项目已退出默认检索（search 传 includeArchived: true 可查到，get 可带标注访问）。',
              '- 如误归档：restore_project 可恢复到活跃区。',
            ].join('\n'),
          },
        ],
      };
    },
  );

  server.registerTool(
    'restore_project',
    {
      title: '恢复归档项目',
      description:
        '把归档区（90_Archive）项目移回活跃区（01_Projects）：文件原样保留，恢复默认检索命中。用于误归档纠错。',
      inputSchema: {
        name: z.string().describe('项目名称（必填，须为归档区项目）'),
      },
    },
    async (args) => {
      const start = Date.now();
      const name = typeof args.name === 'string' ? args.name : '';
      const result = await deps.restore.execute(name);
      if (!result.ok) {
        logToolCall('restore_project', `拒绝（${result.code}）name="${name.trim()}"`, Date.now() - start);
        return { isError: true, content: [{ type: 'text' as const, text: result.message }] };
      }
      logToolCall('restore_project', `成功 name="${result.name}"`, Date.now() - start);
      return {
        content: [
          {
            type: 'text' as const,
            text: [
              '项目已恢复到活跃区。',
              `- 文件路径：${result.location}`,
              `- 项目名称：${result.name}`,
              '- 检索命中已恢复（search 默认可见）。',
            ].join('\n'),
          },
        ],
      };
    },
  );

  server.registerTool(
    'delete_project',
    {
      title: '删除归档项目（不可逆）',
      description:
        '彻底删除归档区（90_Archive）项目文件，不可逆；调用前必须获得用户确认。两步制：活跃区项目不可直接删除（须先 archive_project 归档后再删）；confirm 参数必须为 true。',
      inputSchema: {
        name: z.string().describe('项目名称（必填，须为归档区项目）'),
        confirm: z.boolean().describe('删除确认（必填，必须为 true；缺失或 false 会被拒绝）'),
      },
    },
    async (args) => {
      const start = Date.now();
      const name = typeof args.name === 'string' ? args.name : '';
      const confirm = args.confirm === true;
      const result = await deps.del.execute(name, confirm);
      if (!result.ok) {
        logToolCall(
          'delete_project',
          `拒绝（${result.code}）name="${name.trim()}" confirm=${confirm}`,
          Date.now() - start,
        );
        return { isError: true, content: [{ type: 'text' as const, text: result.message }] };
      }
      logToolCall('delete_project', `成功 name="${result.name}" 自=${result.removedFrom}`, Date.now() - start);
      return {
        content: [
          {
            type: 'text' as const,
            text: [
              '项目已彻底删除（不可逆）。',
              `- 项目名称：${result.name}`,
              `- 原位置：${result.removedFrom}`,
            ].join('\n'),
          },
        ],
      };
    },
  );

  server.registerTool(
    'rename_project',
    {
      title: '重命名项目',
      description:
        '原子变更活跃区项目名称（frontmatter name 与文件名同步更新，段落内容与创建时间不变）。名称全局唯一（活跃区+归档区），重名拒绝；归档区项目不可改名；旧名在其他文档中的引用不会自动更新。',
      inputSchema: {
        name: z.string().describe('当前项目名称（必填，须为活跃区项目）'),
        newName: z
          .string()
          .describe('新名称（必填，≤100 字符，不含 \\ / : * ? " < > |；与两区既有项目重名会被拒绝）'),
      },
    },
    async (args) => {
      const start = Date.now();
      const name = typeof args.name === 'string' ? args.name : '';
      const newName = typeof args.newName === 'string' ? args.newName : '';
      const result = await deps.rename.execute(name, newName);
      if (!result.ok) {
        logToolCall(
          'rename_project',
          `拒绝（${result.code}）name="${name.trim()}" newName="${newName.trim()}"`,
          Date.now() - start,
        );
        return { isError: true, content: [{ type: 'text' as const, text: result.message }] };
      }
      logToolCall('rename_project', `成功 "${result.oldName}" → "${result.newName}"`, Date.now() - start);
      return {
        content: [
          {
            type: 'text' as const,
            text: [
              '项目已重命名。',
              `- 旧名称：${result.oldName}`,
              `- 新名称：${result.newName}`,
              `- 文件路径：${result.location}`,
              `- 提醒：${result.reminder}`,
            ].join('\n'),
          },
        ],
      };
    },
  );

  server.registerTool(
    'create_task',
    {
      title: '创建任务笔记',
      description:
        '在个人知识库 02_Tasks/ 创建任务笔记（Obsidian Markdown，frontmatter 含 status/template/project）。任务名称在任务域唯一（与项目名称空间独立，允许与项目同名），可选归属项目；描述按当前生效任务模板落盘（未提供段落留空）。',
      inputSchema: {
        name: z.string().describe('任务名称（必填，≤100 字符，不含 \\ / : * ? " < > |；任务域内唯一）'),
        project: z.string().optional().describe(
          '所属项目名称（可选；须为已存在项目，否则拒绝；不传 = 独立任务）',
        ),
        sections: z
          .record(z.string(), z.union([z.string(), z.array(z.string())]))
          .optional()
          .describe(
            '任务描述段落（映射式，可选：键=段落名，值=文本；段落名须与当前生效任务模板匹配，默认四段=目标/当前进展/下一步/备注；可不传，全缺合法）',
          ),
      },
    },
    async (args) => {
      const start = Date.now();
      const name = typeof args.name === 'string' ? args.name : '';
      const project = typeof args.project === 'string' ? args.project : undefined;
      const sections = sanitizeSections(args.sections);
      const result = await deps.createTask.execute(name, sections, project);
      if (result.ok) {
        logToolCall(
          'create_task',
          `成功 name="${result.task.name.value}" project=${result.task.projectRef ?? '-'} 状态=${result.task.statusValue()}`,
          Date.now() - start,
        );
        const sectionLines = result.task.sections.map((s) => {
          const mark = s.hasValue() ? '' : '（空）';
          return `- ${s.name}${mark}：${s.asText().replace(/\r?\n/g, ' / ') || '—'}`;
        });
        return {
          content: [
            {
              type: 'text' as const,
              text: [
                '任务创建成功。',
                `- 文件路径：${result.location}`,
                `- 任务名称：${result.task.name.value}`,
                `- 初始状态：${result.task.statusValue()}`,
                result.task.projectRef ? `- 所属项目：${result.task.projectRef}` : '- 所属项目：无（独立任务）',
                '段落落盘情况：',
                ...sectionLines,
              ].join('\n'),
            },
          ],
        };
      }
      if (result.code === 'DUPLICATE_NAME' && 'existing' in result) {
        logToolCall('create_task', `拒绝（重名）name="${name.trim()}"`, Date.now() - start);
        return {
          isError: true,
          content: [
            {
              type: 'text' as const,
              text: [
                result.message,
                '已有任务信息：',
                `- 任务名称：${result.existing.name}`,
                `- 当前状态：${result.existing.status}`,
                `- 创建时间：${result.existing.createdAt}`,
                `- 文件路径：${result.existing.location}`,
              ].join('\n'),
            },
          ],
        };
      }
      logToolCall('create_task', `拒绝（${result.code}）name="${name.trim()}"`, Date.now() - start);
      return { isError: true, content: [{ type: 'text' as const, text: result.message }] };
    },
  );

  server.registerTool(
    'update_task',
    {
      title: '更新任务笔记段落',
      description:
        '按任务名称更新单个任务笔记的段落（部分更新语义：只提交要改的段，未提及的段保持原样；段落传空值=显式清空该段）。段落名须与该任务声明任务模板匹配（无声明时按当前生效任务模板）；任务状态流转请用 update_task_status，两个写入口不交叉；AI 写入知识库必须走本工具，禁止直接改文件。',
      inputSchema: {
        name: z.string().describe('任务名称（必填，须已存在）'),
        sections: z
          .record(z.string(), z.union([z.string(), z.array(z.string())]))
          .describe(
            '要更新的段落（映射式：键=段落名，值=文本或字符串列表；至少提交一段；段落传空字符串/空数组=清空该段；未提及的段保持不变）',
          ),
      },
    },
    async (args) => {
      const start = Date.now();
      const name = typeof args.name === 'string' ? args.name : '';
      const sections = sanitizeSections(args.sections);
      const result = await deps.updateTask.execute(name, sections);
      if (!result.ok) {
        logToolCall('update_task', `拒绝（${result.code}）name="${name.trim()}"`, Date.now() - start);
        return { isError: true, content: [{ type: 'text' as const, text: result.message }] };
      }
      logToolCall(
        'update_task',
        `成功 name="${result.name}" 更新段=[${result.updated.join('、')}] 模板=${result.resolvedTemplate}`,
        Date.now() - start,
      );
      const sectionLines = result.task.sections.map((s) => {
        const touched = result.updated.includes(s.name) ? '' : '（未动）';
        const mark = s.hasValue() ? touched : '（空）';
        return `- ${s.name}${mark}：${s.asText().replace(/\r?\n/g, ' / ') || '—'}`;
      });
      return {
        content: [
          {
            type: 'text' as const,
            text: [
              '任务更新成功。',
              `- 文件路径：${result.location}`,
              `- 任务名称：${result.name}`,
              `- 当前状态：${result.status}（未动，状态流转走 update_task_status）`,
              `- 本次更新段落：${result.updated.join('、')}`,
              `- 校验所用模板：${result.resolvedTemplate}`,
              '段落落盘情况：',
              ...sectionLines,
            ].join('\n'),
          },
        ],
      };
    },
  );

  server.registerTool(
    'search_task',
    {
      title: '多维检索个人知识库任务',
      description:
        '按关键词/创建时间区间/状态/所属项目四维可选组合检索任务（至少一项），四维条件取交集。匹配范围=任务名称+段落内容（含列表段）+手建自由文本（子串包含，英文不区分大小写），按创建时间从新到旧排列。project 参数不做存在性校验（传不存在值返回空列表）。',
      inputSchema: {
        keyword: z.string().optional().describe('检索关键词（可选）'),
        date_from: z.string().optional().describe('创建时间区间起点（可选，YYYY-MM-DD，含当天）'),
        date_to: z.string().optional().describe('创建时间区间终点（可选，YYYY-MM-DD，含当天）'),
        status: z
          .string()
          .optional()
          .describe('任务状态过滤（可选，四态之一：待办/进行中/已完成/已取消）'),
        project: z.string().optional().describe('所属项目名称过滤（可选，精确匹配；不做存在性校验）'),
      },
    },
    async (args) => {
      const start = Date.now();
      const keyword = typeof args.keyword === 'string' ? args.keyword : undefined;
      const from = typeof args.date_from === 'string' ? args.date_from : undefined;
      const to = typeof args.date_to === 'string' ? args.date_to : undefined;
      const status = typeof args.status === 'string' ? args.status : undefined;
      const project = typeof args.project === 'string' ? args.project : undefined;
      const result = await deps.searchTask.execute(keyword, from, to, status, project);
      if (!result.ok) {
        logToolCall('search_task', `拒绝（${result.code}）`, Date.now() - start);
        return { isError: true, content: [{ type: 'text' as const, text: result.message }] };
      }
      logToolCall(
        'search_task',
        `keyword="${(keyword ?? '').trim()}" range=[${from ?? ''}~${to ?? ''}] status=${status ?? '-'} project=${(project ?? '').trim() || '-'} 命中=${result.hits.length}`,
        Date.now() - start,
      );
      if (result.hits.length === 0) {
        return { content: [{ type: 'text' as const, text: '未命中任何任务（空列表）。' }] };
      }
      const lines = [`命中 ${result.hits.length} 个任务：`];
      for (const [i, hit] of result.hits.entries()) {
        lines.push(
          `${i + 1}. ${hit.name}（状态：${hit.status}${hit.project ? `；所属项目：${hit.project}` : '；独立任务'}）`,
          `   创建时间：${hit.createdAt}`,
          `   文件路径：${hit.location}`,
        );
        for (const sec of hit.sections) {
          if (sec.content !== '') {
            lines.push(`   ${sec.name}：${sec.content}`);
          }
        }
        if (hit.legacyText !== '') {
          lines.push(`   描述（手建自由文本）：${hit.legacyText}`);
        }
      }
      return { content: [{ type: 'text' as const, text: lines.join('\n') }] };
    },
  );

  server.registerTool(
    'get_task',
    {
      title: '获取单个任务详情',
      description:
        '按任务名称获取单个任务详情：元信息（名称/状态/所属项目/创建时间/文件路径）+ 各段落结构化内容（按任务模板补齐，缺失段标注为空）。手建无 frontmatter 文件兼容（status 按「待办」兜底）。名称解析宽容口径：trim 后英文不区分大小写。',
      inputSchema: {
        name: z.string().describe('任务名称（必填）'),
      },
    },
    async (args) => {
      const start = Date.now();
      const name = typeof args.name === 'string' ? args.name : '';
      const result = await deps.getTask.execute(name);
      if (!result.ok) {
        logToolCall('get_task', `未命中 name="${name.trim()}"`, Date.now() - start);
        return { isError: true, content: [{ type: 'text' as const, text: result.message }] };
      }
      logToolCall('get_task', `命中 name="${result.name}"`, Date.now() - start);
      const sectionLines = result.sections.map((s) => {
        const toText = (c: string | readonly string[]): string =>
          typeof c === 'string' ? c : c.map((it) => `- ${it}`).join('\n   ');
        const isEmpty = typeof s.content === 'string' ? s.content.trim() === '' : s.content.length === 0;
        const mark = isEmpty ? '（空）' : '';
        return `## ${s.name}${mark}\n   ${toText(s.content) || '—'}`;
      });
      const textLines = [
        '任务详情：',
        `- 任务名称：${result.name}`,
        `- 当前状态：${result.status}`,
        `- 所属项目：${result.project ?? '无（独立任务）'}`,
        `- 创建时间：${result.createdAt}`,
        `- 文件路径：${result.location}`,
        '',
        ...sectionLines,
      ];
      if (result.legacyText.trim() !== '') {
        textLines.push('', `手建自由文本（legacyText）：${result.legacyText}`);
      }
      if (result.degraded) {
        textLines.push('', `提示：${result.degraded}`);
      }
      return { content: [{ type: 'text' as const, text: textLines.join('\n') }] };
    },
  );

  server.registerTool(
    'update_task_status',
    {
      title: '任务状态流转',
      description:
        '按任务名称流转任务状态（frontmatter status 字段改写，其余内容不动）。迁移表：待办→进行中/已完成/已取消、进行中→已完成/已取消；已完成/已取消为终态不可再流转；非法迁移会被拒绝且文件不变。',
      inputSchema: {
        name: z.string().describe('任务名称（必填，须已存在）'),
        status: z
          .string()
          .describe('目标状态（必填，四态之一：待办/进行中/已完成/已取消）'),
      },
    },
    async (args) => {
      const start = Date.now();
      const name = typeof args.name === 'string' ? args.name : '';
      const status = typeof args.status === 'string' ? args.status : '';
      const result = await deps.updateTaskStatus.execute(name, status);
      if (!result.ok) {
        logToolCall(
          'update_task_status',
          `拒绝（${result.code}）name="${name.trim()}" status="${status.trim()}"`,
          Date.now() - start,
        );
        return { isError: true, content: [{ type: 'text' as const, text: result.message }] };
      }
      logToolCall('update_task_status', `成功 name="${result.name}" → ${result.status}`, Date.now() - start);
      return {
        content: [
          {
            type: 'text' as const,
            text: [
              '任务状态已更新。',
              `- 任务名称：${result.name}`,
              `- 新状态：${result.status}`,
              `- 文件路径：${result.location}`,
              result.status === '已完成' || result.status === '已取消'
                ? `- 提醒：${result.status}为终态，该任务不可再流转。`
                : `- 提醒：可继续流转到 ${result.status === '待办' ? '进行中/已完成/已取消' : '已完成/已取消'}。`,
            ].join('\n'),
          },
        ],
      };
    },
  );
}
