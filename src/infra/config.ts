import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export interface Config {
  port: number;
  token: string;
  projectsDir: string;
  /** 99_Meta 元数据目录（T-5）：可选，缺省取 projectsDir 同级 99_Meta。 */
  metaDir: string;
}

/** 加载 config.json（访谈第 7 题口径：单文件配置，不做环境变量/命令行）。 */
export function loadConfig(path: string): Config {
  let raw: string;
  try {
    raw = readFileSync(path, 'utf8');
  } catch {
    throw new Error(`配置文件不存在：${path}（可从 config.example.json 复制一份并填写 token）`);
  }
  const parsed = JSON.parse(raw) as Partial<Config>;
  const port = parsed.port;
  const token = typeof parsed.token === 'string' ? parsed.token.trim() : '';
  const projectsDir = typeof parsed.projectsDir === 'string' ? parsed.projectsDir.trim() : '';
  if (typeof port !== 'number' || !Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new Error('配置项 port 缺失或非法（1~65535 的整数）');
  }
  if (token === '' || token.startsWith('<')) {
    throw new Error('配置项 token 未填写（请生成一个随机长字符串填入 config.json）');
  }
  if (projectsDir === '') {
    throw new Error('配置项 projectsDir 缺失（Obsidian 01_Projects 目录完整路径）');
  }
  const metaDir = typeof parsed.metaDir === 'string' && parsed.metaDir.trim() !== ''
    ? parsed.metaDir.trim()
    : join(projectsDir, '..', '99_Meta');
  return { port, token, projectsDir, metaDir };
}
