import { mkdir, readFile, readdir, rename, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { CreatedAt } from '../domain/created-at.ts';
import { Task } from '../domain/task.ts';
import { TaskName } from '../domain/task-name.ts';
import { TaskStatus } from '../domain/task-status.ts';
import type { StoredTask, TaskRepository } from '../domain/port/task-repository.ts';
import {
  frontValue,
  parseBodySections,
  parseNameFromFileName,
  splitFrontmatter,
  stripH1,
} from './markdown-note.ts';

/**
 * 任务 Markdown 文件仓储（PRD-2026-003 BR-013/BR-005 口径，T-10 文件格式）。
 * 任务文件固定位于 02_Tasks/，命名沿用 BR-005（名称_YYYY-MM-DD.md）；
 * 目录下全部 .md（含手建、无 frontmatter）均纳入检索与查重；
 * frontmatter 五字段：name/created/status/template/project（project 独立任务省略，宽容缺失）。
 * status 读取兜底（T-13）：字段缺失或值不在四态 → 「待办」；写路径恒为四态严格值。
 */
export class MarkdownTaskRepository implements TaskRepository {
  private readonly dir: string;

  constructor(dir: string) {
    this.dir = dir;
  }

  /** E-05 口径：目录不存在时自动创建（02_Tasks 与 01_Projects 平级，首次运行自举）。 */
  private async ensureDir(): Promise<void> {
    await mkdir(this.dir, { recursive: true });
  }

  async findAll(): Promise<StoredTask[]> {
    return this.scan();
  }

  private async scan(): Promise<StoredTask[]> {
    await this.ensureDir();
    const entries = await readdir(this.dir);
    const files = entries.filter((f) => f.toLowerCase().endsWith('.md')).sort();
    const out: StoredTask[] = [];
    for (const file of files) {
      const fullPath = join(this.dir, file);
      const task = await this.loadFile(file, fullPath);
      if (task) {
        out.push({ task, location: fullPath });
      }
    }
    return out;
  }

  async save(task: Task): Promise<string> {
    await this.ensureDir();
    const fileName = `${task.name.value}_${task.createdAt.datePart()}.md`;
    const fullPath = join(this.dir, fileName);
    const content = renderTaskMarkdown(task);
    const tmpPath = `${fullPath}.tmp`;
    await writeFile(tmpPath, content, 'utf8');
    await rename(tmpPath, fullPath); // 原子写（Windows 下覆盖已存在目标）
    return fullPath;
  }

  private async loadFile(file: string, fullPath: string): Promise<Task | undefined> {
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
    // T-13 读路径兜底：status 缺失/非法 → 「待办」（BR-013 宽容口径，单文件异常不拖垮扫描）
    const status = TaskStatus.parse(frontValue(front, 'status')) ?? TaskStatus.todo();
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
    return Task.restore(
      TaskName.trusted(name),
      status,
      sections,
      legacyText,
      createdAt,
      frontValue(front, 'template'),
      frontValue(front, 'project'),
    );
  }
}

/** T-10 落盘渲染：frontmatter 五字段 + H1 任务名称 + 模板 `##` 分节（legacyText 位于 H1 后、段落前）。 */
function renderTaskMarkdown(task: Task): string {
  const lines = [
    '---',
    `name: ${task.name.value}`,
    `created: ${task.createdAt.full()}`,
    // 写路径恒为四态严格值（T-13：不存在非法值落盘）
    `status: ${task.status.value}`,
  ];
  // 004 模板声明沿用：有声明必写；无声明不写，字段宽容缺失
  if (task.templateRef) {
    lines.push(`template: ${task.templateRef}`);
  }
  // BR-013/T-17：project 字段纯文本弱引用；独立任务省略该字段
  if (task.projectRef) {
    lines.push(`project: ${task.projectRef}`);
  }
  lines.push('---', '', `# ${task.name.value}`, '');
  // 手建自由文本兼容位（新建恒空串；读回 legacyText 与段落共存的解析无歧义，同项目侧 BR-G-015）
  if (task.legacyText.trim() !== '') {
    lines.push(task.legacyText, '');
  }
  for (const section of task.sections) {
    lines.push(`## ${section.name}`, '');
    if (section.type === 'list') {
      // 任务模板四段均 text（BR-016）；list 分支为共用段落结构兜底（手建文件/异构模板宽容读回）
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
