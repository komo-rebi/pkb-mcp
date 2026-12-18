# pkb-mcp — 个人知识库 MCP 服务

个人知识库（PKB）首个迭代（PRD-2026-001，基线 V1.0.4）：通过 MCP 对外提供两个工具——

- **create_project**：新建项目（名称/描述），落盘 Obsidian `01_Projects/`，一项目一文件
- **search_projects**：按关键词检索项目（匹配名称+描述，英文不区分大小写）

## 启动（手动启动，V1 不做自启/守护）

```bash
pnpm install
pnpm build
cp config.example.json config.json   # 填入 token（随机长字符串）与 projectsDir
pnpm start                           # 或开发期 pnpm dev
```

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

多 agent 共用同一地址与 token；服务端对写操作串行化，保证项目名称唯一。

## 测试

```bash
pnpm test   # node:test，27 用例：domain 单测 / adapter 集成 / 端到端（含并发串行化）
pnpm build  # tsc 产出 dist/
```

## 结构（DDD 四层，依赖只向左）

```
src/interfaces/mcp/   streamable HTTP 入站 + 工具注册（协议翻译，无业务判断）
src/application/      新建/检索用例 + 写串行队列（BR-001 原子性）
src/domain/           Project 聚合、ProjectName/Description/CreatedAt、BR-004 规则、仓储端口
src/adapter/          MarkdownProjectRepository（BR-002 命名 / BR-005 解析 / 原子写）
src/infra/            config.json 加载、console 日志
```

需求与决策记录：`D:\知识库\requirements\iterations\PRD-2026-001-pkb-mcp\`
