import { mkdir, readFile, readdir, rename, rm, stat, unlink, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { CreatedAt } from '../domain/created-at.ts';
import { Project } from '../domain/project.ts';
import { ProjectName } from '../domain/project-name.ts';
import type { ManagedDir, ProjectRepository, StoredProject } from '../domain/port/project-repository.ts';
import {
  frontValue,
  parseBodySections,
  parseNameFromFileName,
  splitFrontmatter,
  stripH1,
} from './markdown-note.ts';

/**
 * Markdown 文件仓储（BR-002 命名 / BR-005 解析 / 原子写）。
 * 解析口径单一来源在共享模块 markdown-note.ts（PRD-2026-003 T-14 迁出，行为零变化）。
 *
 * V2 正文结构（T-1/T-2）：H1 名称 + `## 段落名` 分节（list 段为 "- " 行）；
 * 节外非空文本归 legacyText；无分节的 V1 旧文件整段正文归 legacyText（AC-014）。
 */
export class MarkdownProjectRepository implements ProjectRepository {
  private readonly dir: string;
  private readonly archiveDir: string;

  constructor(dir: string, archiveDir: string) {
    this.dir = dir;
    this.archiveDir = archiveDir;
  }

  /** E-05：目录不存在时自动创建（静默处理）。 */
  private async ensureDir(): Promise<void> {
    await mkdir(this.dir, { recursive: true });
  }

  /** 归档区目录自举（PRD-2026-005 BR-G-019；同 99_Meta 模式）。 */
  private async ensureArchiveDir(): Promise<void> {
    await mkdir(this.archiveDir, { recursive: true });
  }

  /** 逻辑目录名 → 物理路径（生命周期操作挂载；未登记目标防御性拒绝）。 */
  private resolveManaged(dir: ManagedDir): string {
    if (dir === '01_Projects') {
      return this.dir;
    }
    if (dir === '90_Archive') {
      return this.archiveDir;
    }
    throw new Error(`未登记的受管目录：${dir}`);
  }

  async findAll(): Promise<StoredProject[]> {
    return this.scan(this.dir);
  }

  async findAllArchived(): Promise<StoredProject[]> {
    await this.ensureArchiveDir();
    return this.scan(this.archiveDir);
  }

  private async scan(dir: string): Promise<StoredProject[]> {
    await mkdir(dir, { recursive: true });
    const entries = await readdir(dir);
    const files = entries.filter((f) => f.toLowerCase().endsWith('.md')).sort();
    const out: StoredProject[] = [];
    for (const file of files) {
      const fullPath = join(dir, file);
      const project = await this.loadFile(file, fullPath);
      if (project) {
        out.push({ project, location: fullPath });
      }
    }
    return out;
  }

  /** BR-G-019：文件原样移动（内容零修改，同盘符 rename 原子）。 */
  async move(location: string, targetDir: ManagedDir): Promise<string> {
    const target = this.resolveManaged(targetDir);
    await mkdir(target, { recursive: true });
    const newPath = join(target, basename(location));
    await rename(location, newPath);
    return newPath;
  }

  /** BR-G-018：删除归档区文件（权限断言在应用层）。 */
  async remove(location: string): Promise<void> {
    await rm(location, { force: true });
  }

  /**
   * F-004：frontmatter name 更新 + 文件按新名重命名一次完成（原子性：失败回退保持原状）。
   * 顺序：新内容写 tmp → rename 到新路径 → 删旧文件；删旧失败则删新文件回退。
   */
  async rename(location: string, project: Project): Promise<string> {
    const currentDir = location.slice(0, Math.max(location.lastIndexOf('/'), location.lastIndexOf('\\')));
    const newPath = join(currentDir, `${project.name.value}_${project.createdAt.datePart()}.md`);
    const tmpPath = `${newPath}.tmp`;
    await writeFile(tmpPath, renderMarkdown(project), 'utf8');
    try {
      await rename(tmpPath, newPath);
    } catch (e) {
      await rm(tmpPath, { force: true });
      throw e;
    }
    if (newPath !== location) {
      try {
        await unlink(location);
      } catch (e) {
        // 回退：删新文件，旧文件保持原状（部分完成态不可外泄）
        await rm(newPath, { force: true });
        throw e;
      }
    }
    return newPath;
  }

  async save(project: Project): Promise<string> {
    await this.ensureDir();
    const fileName = `${project.name.value}_${project.createdAt.datePart()}.md`;
    const fullPath = join(this.dir, fileName);
    const content = renderMarkdown(project);
    const tmpPath = `${fullPath}.tmp`;
    await writeFile(tmpPath, content, 'utf8');
    await rename(tmpPath, fullPath); // 原子写（Windows 下覆盖已存在目标）
    return fullPath;
  }

  private async loadFile(file: string, fullPath: string): Promise<Project | undefined> {
    let text: string;
    try {
      text = await readFile(fullPath, 'utf8');
    } catch {
      return undefined; // 读取瞬间被外部删除：跳过该文件
    }
    const { front, body } = splitFrontmatter(text);
    const name = parseNameFromFileName(file);
    if (!name) {
      return undefined;
    }
    const created = frontValue(front, 'created');
    let createdAt = created ? CreatedAt.parse(created) : undefined;
    if (!createdAt) {
      try {
        const st = await stat(fullPath);
        createdAt = new CreatedAt(st.mtime); // 手动文件无 created 字段：mtime 兜底
      } catch {
        createdAt = CreatedAt.now();
      }
    }
    const { sections, legacyText } = parseBodySections(stripH1(body));
    return Project.restore(
      ProjectName.trusted(name),
      sections,
      legacyText,
      createdAt,
      frontValue(front, 'template'),
    );
  }
}

function renderMarkdown(project: Project): string {
  const lines = [
    '---',
    `name: ${project.name.value}`,
    `created: ${project.createdAt.full()}`,
  ];
  // F-003 模板声明（BR-G-015/AC-008）：有声明必写；无声明（V1 未被更新过）不写，字段宽容缺失
  if (project.templateRef) {
    lines.push(`template: ${project.templateRef}`);
  }
  lines.push('---', '', `# ${project.name.value}`, '');
  // legacyText 位于 H1 之后、段落之前（PRD-2026-004 BR-G-015 V1 向前兼容）：
  // 解析器将「未进入任何 ## 段」的行归 legacy，两种形态（纯 legacy / legacy+段共存）均无歧义读回
  if (project.legacyText.trim() !== '') {
    lines.push(project.legacyText, '');
  }
  for (const section of project.sections) {
    lines.push(`## ${section.name}`, '');
    if (section.type === 'list') {
      // T-1：列表段落盘为 "- " 行（读回时凭行首 "- " 恢复 list 类型）
      for (const item of section.content as readonly string[]) {
        lines.push(`- ${item}`);
      }
      lines.push('');
    } else {
      const content = section.content as string;
      if (content.trim() !== '') {
        lines.push(content, '');
      }
    }
  }
  return lines.join('\n');
}
