#!/usr/bin/env node
/**
 * pkb-mcp 启动器——支持 npx github:komo-rebi/pkb-mcp 或全局安装后直接 `pkb-mcp`。
 *
 * 配置查找顺序：--config <path>  >  ./config.json（当前目录）  >  ~/.pkb-mcp/config.json
 * 首次运行无配置：在 ~/.pkb-mcp/ 生成 config.json 骨架（自动生成随机 token），
 * 提示填入 projectsDir 后重跑。
 *
 * 原理：业务入口 src/main.ts 以「相对 cwd 的 config.json」读取配置，
 * 故本启动器定位到配置文件后 chdir 到其所在目录再拉起服务，业务代码零改动。
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';

const args = process.argv.slice(2);
let configPathArg = null;
const ci = args.indexOf('--config');
if (ci !== -1 && args[ci + 1]) configPathArg = args[ci + 1];

const globalDir = join(homedir(), '.pkb-mcp');
const globalConfig = join(globalDir, 'config.json');

let configPath = configPathArg;
if (!configPath) {
  const local = join(process.cwd(), 'config.json');
  configPath = existsSync(local) ? local : globalConfig;
}

if (!existsSync(configPath)) {
  mkdirSync(globalDir, { recursive: true });
  const token = crypto.randomBytes(32).toString('hex');
  writeFileSync(globalConfig, JSON.stringify({ port: 8642, token, projectsDir: '' }, null, 2) + '\n');
  console.error(`[pkb-mcp] 未找到配置，已生成骨架：${globalConfig}`);
  console.error('[pkb-mcp] 请编辑该文件，填入 projectsDir（你的 Obsidian 01_Projects 目录绝对路径），然后重新运行本命令。');
  process.exit(1);
}

let port = 8642;
try {
  port = JSON.parse(readFileSync(configPath, 'utf8')).port || 8642;
} catch {
  console.error(`[pkb-mcp] 配置文件不是合法 JSON：${configPath}`);
  process.exit(1);
}

// 业务入口按「相对 cwd 的 config.json」读配置 → 切到配置目录再拉起
process.chdir(dirname(configPath));

const pkgDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const distEntry = join(pkgDir, 'dist', 'main.js');
const srcEntry = join(pkgDir, 'src', 'main.ts');
const useDist = existsSync(distEntry);
const nodeArgs = useDist ? [distEntry] : ['--experimental-strip-types', srcEntry];

console.log(`[pkb-mcp] 配置文件：${configPath}`);
console.log(`[pkb-mcp] 启动 http://127.0.0.1:${port}/mcp（仅本机回环，Ctrl+C 停止）`);

const child = spawn(process.execPath, nodeArgs, { stdio: 'inherit' });
child.on('exit', (code) => process.exit(code ?? 1));
