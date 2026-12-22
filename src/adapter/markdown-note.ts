import { SectionContent } from '../domain/section-content.ts';

const DATE_SUFFIX = /_(\d{4}-\d{2}-\d{2})$/;

/**
 * Markdown 笔记共享解析模块（PRD-2026-003 T-14：自 markdown-project-repository.ts 迁出，
 * 项目/任务仓储单一来源，防两仓储解析漂移）。BR-005 口径：
 *   名称解析 = 文件名去 .md + 末尾 _YYYY-MM-DD 后缀；正文 = H1 名称 + `## 段落名` 分节；
 *   frontmatter = 宽松键值表（键小写、引号剥离），各仓储取各自所需键。
 */

/** BR-005 文件名解析：去 .md、末尾 _YYYY-MM-DD 后缀去掉；空名视为不可识别（如 `.md`）。 */
export function parseNameFromFileName(file: string): string | undefined {
  const base = file.replace(/\.md$/i, '').trim();
  const stripped = DATE_SUFFIX.test(base) ? base.replace(DATE_SUFFIX, '') : base;
  const name = stripped.trim();
  return name === '' ? undefined : name;
}

/**
 * frontmatter 宽松键值表（T-14）：键统一小写、值 trim 且剥离首尾引号；无 frontmatter → 空表。
 * 各仓储取各自所需键（项目：name/created/template；任务：name/created/status/template/project），
 * 键缺失/空串由取用方按宽容口径处理（字段宽容缺失）。
 */
export type NoteFrontmatter = Record<string, string>;

export function splitFrontmatter(text: string): { front: NoteFrontmatter; body: string } {
  const m = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
  if (!m || !m[1]) {
    return { front: {}, body: text };
  }
  const front: NoteFrontmatter = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = /^([A-Za-z_-]+)\s*:\s*(.*)$/.exec(line);
    if (kv && kv[1] && kv[2] !== undefined) {
      front[kv[1].toLowerCase()] = kv[2].trim().replace(/^['"]|['"]$/g, '');
    }
  }
  const body = text.slice(m[0].length).trim();
  return { front, body };
}

/** frontmatter 取键并归一空值为 undefined（字段宽容缺失口径；引号剥离已在 splitFrontmatter 完成）。 */
export function frontValue(front: NoteFrontmatter, key: string): string | undefined {
  const value = front[key];
  return value !== undefined && value !== '' ? value : undefined;
}

/** 剥掉首个 H1 行（那是名称，避免混入正文）。 */
export function stripH1(body: string): string {
  const lines = body.split(/\r?\n/);
  if (lines.length > 0 && /^#\s/.test(lines[0] ?? '')) {
    return lines.slice(1).join('\n').trim();
  }
  return body;
}

/**
 * T-1/T-2 正文解析：按 `^## ` 分节；节内容首行以 "- " 开头 → list 段，否则 text 段；
 * 节外非空文本归 legacyText。无分节的 V1 旧文件 → 段落空 + 整段归 legacyText。
 */
export function parseBodySections(body: string): { sections: SectionContent[]; legacyText: string } {
  const sections: SectionContent[] = [];
  const legacyLines: string[] = [];
  let current: { name: string; lines: string[] } | undefined;
  for (const line of body.split(/\r?\n/)) {
    const heading = /^##\s+(.+?)\s*$/.exec(line);
    if (heading && heading[1]) {
      if (current) {
        sections.push(toSection(current.name, current.lines));
      }
      current = { name: heading[1].trim(), lines: [] };
    } else if (current) {
      current.lines.push(line);
    } else if (line.trim() !== '') {
      legacyLines.push(line);
    }
  }
  if (current) {
    sections.push(toSection(current.name, current.lines));
  }
  return { sections, legacyText: legacyLines.join('\n').trim() };
}

function toSection(name: string, lines: string[]): SectionContent {
  const trimmed = lines.join('\n').trim();
  const listItems = lines
    .map((l) => /^-\s+(.*)$/.exec(l.trim()))
    .filter((m): m is RegExpExecArray => m !== null && m[1] !== undefined)
    .map((m) => (m[1] as string).trim())
    .filter((it) => it !== '');
  // 判定口径（tech-design T-2）：内容可全部解析为 "- " 行 → list 段；否则 text 段
  const nonEmptyLines = lines.filter((l) => l.trim() !== '');
  const isList =
    nonEmptyLines.length > 0 &&
    nonEmptyLines.every((l) => /^-\s+/.test(l.trim()) && listItems.includes(l.trim().replace(/^-\s+/, '').trim()));
  if (isList && listItems.length > 0) {
    return new SectionContent(name, 'list', listItems);
  }
  return new SectionContent(name, 'text', trimmed);
}
