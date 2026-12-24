# pkb-mcp — 个人知识库 MCP 服务

个人知识库（PKB）MCP 服务：通过 MCP 对外提供 **12 个工具**——

**项目侧（8 个）**

- `create_project` / `search_projects` / `get_project` / `update_project`
- `archive_project` / `restore_project` / `delete_project`（两步制，只接受归档区内项目）/ `rename_project`

**任务侧（4 个）**

- `create_task` / `search_task` / `get_task` / `update_task_status`

存储为 Obsidian Markdown（一项目/任务一个文件），多 agent 共用同一服务实例，写操作串行化。

## 安装与启动（手动启动，V1 不做自启/守护）

前置：Node.js ≥ 22、pnpm。

```bash
git clone https://github.com/komo-rebi/pkb-mcp.git
cd pkb-mcp
pnpm install
pnpm build
cp config.example.json config.json   # 填入 token 与 projectsDir
pnpm start                           # 或开发期 pnpm dev
```

生成 token：

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

config.json 字段：

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `port` | ✅ | 监听端口（1~65535 整数） |
| `token` | ✅ | 随机长字符串，Bearer 鉴权 |
| `projectsDir` | ✅ | Obsidian `01_Projects` 目录绝对路径 |
| `metaDir` | 可选 | 元数据目录，缺省取 `projectsDir` 同级 `99_Meta` |

服务监听 `http://127.0.0.1:8642/mcp`（仅本机回环，Bearer token 鉴权）。

## Agent 接入

各 AI 客户端的 MCP 配置里注册 streamable HTTP 服务（带鉴权头）：

```json
{
  "mcpServers": {
    "pkb": {
      "url": "http://127.0.0.1:8642/mcp",
      "headers": { "Authorization": "Bearer <你的token>" }
    }
  }
}
```

多 agent 共用同一地址与 token；服务端对写操作串行化，保证名称唯一。

## 测试

```bash
pnpm test   # node:test，155 用例：domain 单测 / adapter 集成 / 端到端（含并发串行化）
pnpm build  # tsc 产出 dist/
```

## 结构（DDD 四层，依赖只向左）

```
src/interfaces/mcp/   streamable HTTP 入站 + 12 工具注册（协议翻译，无业务判断）
src/application/      项目/任务用例 + 写串行队列（BR-001 原子性）
src/domain/           Project/Task 聚合、值对象、业务规则、仓储端口
src/adapter/          Markdown 仓储（项目/任务/知识库元数据，原子写）
src/infra/            config.json 加载、console 日志
```

需求与决策记录：内部需求库（PRD-2026-001 ~ 005）。

## License

MIT
