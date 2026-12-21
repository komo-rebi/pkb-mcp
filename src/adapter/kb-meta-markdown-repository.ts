import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DEFAULT_TEMPLATE_FILE, defaultTemplate } from '../domain/default-template.ts';
import { TemplateDefinition, type SectionType } from '../domain/template.ts';
import type { ActiveTemplate, KbMetaRepository } from '../domain/port/kb-meta-repository.ts';

/**
 * 知识库元数据 Markdown 仓储（kb-config.md 指针 / 模板文件 / BR-009 自举）。
 * 文件格式见 tech-design T-3/T-4：
 *   模板文件 = H1 模板名 + 每段 `## 段落名`（节内首行 `type: text|list`，缺省 text）
 *   kb-config.md = 一行「当前生效模板：<模板文件名>」（容错中英文冒号）
 */
export class KbMetaMarkdownRepository implements KbMetaRepository {
  private readonly metaDir: string;

  constructor(metaDir: string) {
    this.metaDir = metaDir;
  }

  private get templatesDir(): string {
    return join(this.metaDir, 'templates');
  }

  private get configPath(): string {
    return join(this.metaDir, 'kb-config.md');
  }

  /** BR-009/E-12 幂等自举：仅全新部署（配置缺失）时建配置+默认模板；配置存在时只保目录，不重建模板（E-10 交给 create 拒绝）。 */
  async ensureReady(): Promise<void> {
    await mkdir(this.templatesDir, { recursive: true });
    let configText: string;
    try {
      configText = await readFile(this.configPath, 'utf8');
    } catch {
      // 全新部署：建初始配置 + 自举默认模板文件
      await writeFile(this.configPath, renderConfig(DEFAULT_TEMPLATE_FILE), 'utf8');
      await writeFile(join(this.templatesDir, DEFAULT_TEMPLATE_FILE), renderTemplate(defaultTemplate()), 'utf8');
      return;
    }
    void configText; // 配置存在：模板缺失不得擅自重建（BR-009：拒绝新建并提示，E-10）
  }

  /** BR-006：读当前生效模板；配置缺失或模板文件缺失 → undefined（调用方决定 E-10/T-8）。 */
  async readActiveTemplate(): Promise<ActiveTemplate | undefined> {
    let text: string;
    try {
      text = await readFile(this.configPath, 'utf8');
    } catch {
      return undefined;
    }
    const file = parseActiveTemplateName(text);
    if (!file) {
      return undefined;
    }
    const path = join(this.templatesDir, file);
    let templateText: string;
    try {
      templateText = await readFile(path, 'utf8');
    } catch {
      return undefined; // 配置存在但模板文件缺失（E-10 场景）
    }
    const template = parseTemplateFile(templateText);
    return { file, template, path };
  }

  /** E-10 提示用：当前生效模板文件预期路径（配置不可读时返回默认模板路径）。 */
  async expectedActivePath(): Promise<string> {
    let file = DEFAULT_TEMPLATE_FILE;
    try {
      const text = await readFile(this.configPath, 'utf8');
      file = parseActiveTemplateName(text) ?? DEFAULT_TEMPLATE_FILE;
    } catch {
      // 配置缺失：按默认模板路径提示
    }
    return join(this.templatesDir, file);
  }

  /** F-003 按声明读回（BR-G-016）：按模板文件名直读；文件不存在或内容非法 → undefined。 */
  async readTemplateByName(file: string): Promise<ActiveTemplate | undefined> {
    const trimmed = file.trim();
    if (trimmed === '') {
      return undefined;
    }
    const path = join(this.templatesDir, trimmed);
    let templateText: string;
    try {
      templateText = await readFile(path, 'utf8');
    } catch {
      return undefined;
    }
    let template: TemplateDefinition;
    try {
      template = parseTemplateFile(templateText);
    } catch {
      return undefined; // 声明指向的文件内容非法（无合法段落定义）：视为非法声明
    }
    return { file: trimmed, template, path };
  }
}

/** T-4：解析「当前生效模板：<文件名>」行（容错中英文冒号与空白）；未找到 → undefined。 */
export function parseActiveTemplateName(text: string): string | undefined {
  const m = /^当前生效模板\s*[:：]\s*(\S.*)$/m.exec(text);
  const name = m?.[1]?.trim();
  return name ? name : undefined;
}

function renderConfig(templateFile: string): string {
  return ['# 知识库配置', '', `当前生效模板：${templateFile}`, ''].join('\n');
}

/** T-3：解析模板文件（H1=模板名；每段 `## 段落名`，节内首行 `type: text|list` 缺省 text）。 */
export function parseTemplateFile(text: string): TemplateDefinition {
  const specs: { name: string; type: SectionType }[] = [];
  let current: { name: string; type: SectionType } | undefined;
  for (const line of text.split(/\r?\n/)) {
    const h1 = /^#\s+(.+?)\s*$/.exec(line);
    const h2 = /^##\s+(.+?)\s*$/.exec(line);
    if (h2 && h2[1]) {
      if (current) {
        specs.push(current);
      }
      current = { name: h2[1].trim(), type: 'text' };
    } else if (current) {
      const typeDecl = /^type\s*[:：]\s*(text|list)\s*$/i.exec(line.trim());
      if (typeDecl && typeDecl[1]) {
        current.type = typeDecl[1].toLowerCase() as SectionType;
      }
    } else if (h1 && h1[1]) {
      // H1 模板名：暂不参与运行逻辑（文件名即身份），预留
    }
  }
  if (current) {
    specs.push(current);
  }
  return TemplateDefinition.create(specs);
}

/** T-3：渲染默认模板文件内容（内置模板 v1 自举写入用）。 */
export function renderTemplate(template: TemplateDefinition): string {
  const lines = [`# ${DEFAULT_TEMPLATE_FILE.replace(/\.md$/i, '')}`, ''];
  for (const spec of template.specs) {
    lines.push(`## ${spec.name}`, `type: ${spec.type}`, '');
  }
  return lines.join('\n');
}
