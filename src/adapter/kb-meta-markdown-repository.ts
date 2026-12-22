import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DEFAULT_TEMPLATE_FILE, defaultTemplate } from '../domain/default-template.ts';
import { DEFAULT_TASK_TEMPLATE_FILE, defaultTaskTemplate } from '../domain/default-task-template.ts';
import { TemplateDefinition, type SectionType } from '../domain/template.ts';
import type { ActiveTemplate, KbMetaRepository } from '../domain/port/kb-meta-repository.ts';

/**
 * 知识库元数据 Markdown 仓储（kb-config.md 双指针 / 模板文件 / BR-009 自举）。
 * 文件格式见 tech-design T-3/T-4/T-11：
 *   模板文件 = H1 模板名 + 每段 `## 段落名`（节内首行 `type: text|list`，缺省 text）
 *   kb-config.md 双指针：「当前生效模板：<项目模板文件名>」（V2 语义不变）+
 *   「当前生效任务模板：<任务模板文件名>」（PRD-2026-003 新增；行首锚定不同，V2 解析器不命中，回滚安全）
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

  /**
   * BR-009/E-12 幂等自举（PRD-2026-003 T-12 扩展任务分支）：
   * ① 配置缺失（全新部署）→ 建双指针配置 + 自举默认项目模板 + 默认任务模板；
   * ② 配置存在但任务指针行缺失（含 V2 旧配置升级）→ 补写任务指针行 + 自举默认任务模板文件（一次性）；
   * ③ 任务指针行存在但任务模板文件被删 → 不重建（E-10 交给 create_task 拒绝，同项目模板口径）。
   * 配置存在时项目模板缺失也不重建（BR-009：拒绝新建并提示，E-10）。
   */
  async ensureReady(): Promise<void> {
    await mkdir(this.templatesDir, { recursive: true });
    let configText: string | undefined;
    try {
      configText = await readFile(this.configPath, 'utf8');
    } catch {
      configText = undefined;
    }
    if (configText === undefined) {
      // 全新部署：建双指针初始配置 + 自举两个默认模板文件
      await writeFile(this.configPath, renderConfig(DEFAULT_TEMPLATE_FILE, DEFAULT_TASK_TEMPLATE_FILE), 'utf8');
      await writeFile(join(this.templatesDir, DEFAULT_TEMPLATE_FILE), renderTemplate(defaultTemplate()), 'utf8');
      await this.bootstrapTaskTemplate();
      return;
    }
    if (parseActiveTaskTemplateName(configText) === undefined) {
      // V2 旧配置升级 / 任务指针行缺失：末尾补写任务指针行（T-12，一次性）+ 自举默认任务模板
      const base = configText.endsWith('\n') ? configText : `${configText}\n`;
      await writeFile(this.configPath, `${base}当前生效任务模板：${DEFAULT_TASK_TEMPLATE_FILE}\n`, 'utf8');
      await this.bootstrapTaskTemplate();
    }
  }

  /** 默认任务模板文件缺失才写入（幂等；已存在的用户文件不覆盖）。 */
  private async bootstrapTaskTemplate(): Promise<void> {
    const path = join(this.templatesDir, DEFAULT_TASK_TEMPLATE_FILE);
    try {
      await readFile(path, 'utf8');
      return; // 已存在：不覆盖（同 BR-009 缺什么补什么口径）
    } catch {
      // 缺失：自举默认任务模板
    }
    await writeFile(path, renderTemplate(defaultTaskTemplate()), 'utf8');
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

  /** BR-016：读当前生效任务模板（双指针之任务行）；配置缺失/任务行缺失/文件缺失 → undefined（调用方决定 E-10）。 */
  async readActiveTaskTemplate(): Promise<ActiveTemplate | undefined> {
    let text: string;
    try {
      text = await readFile(this.configPath, 'utf8');
    } catch {
      return undefined;
    }
    const file = parseActiveTaskTemplateName(text);
    if (!file) {
      return undefined;
    }
    const path = join(this.templatesDir, file);
    let templateText: string;
    try {
      templateText = await readFile(path, 'utf8');
    } catch {
      return undefined; // 任务指针行存在但任务模板文件缺失（E-10 场景，AC-008）
    }
    const template = parseTemplateFile(templateText);
    return { file, template, path };
  }

  /** E-10 提示用：当前生效任务模板文件预期路径（配置不可读/任务行缺失时返回默认任务模板路径）。 */
  async expectedTaskActivePath(): Promise<string> {
    let file = DEFAULT_TASK_TEMPLATE_FILE;
    try {
      const text = await readFile(this.configPath, 'utf8');
      file = parseActiveTaskTemplateName(text) ?? DEFAULT_TASK_TEMPLATE_FILE;
    } catch {
      // 配置缺失：按默认任务模板路径提示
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

/**
 * T-11：解析「当前生效任务模板：<文件名>」行（容错中英文冒号与空白）；未找到 → undefined。
 * 行首锚定为「当前生效任务模板」，与项目指针行「当前生效模板」互不命中（V2 回滚安全）。
 */
export function parseActiveTaskTemplateName(text: string): string | undefined {
  const m = /^当前生效任务模板\s*[:：]\s*(\S.*)$/m.exec(text);
  const name = m?.[1]?.trim();
  return name ? name : undefined;
}

/** 双指针配置渲染（T-11）：项目指针行在前（V2 语义与位置不变），任务指针行在后。 */
function renderConfig(templateFile: string, taskTemplateFile: string): string {
  return ['# 知识库配置', '', `当前生效模板：${templateFile}`, `当前生效任务模板：${taskTemplateFile}`, ''].join('\n');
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
