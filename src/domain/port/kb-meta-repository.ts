import { TemplateDefinition } from '../template.ts';

/** 当前生效模板（BR-006）：文件名 + 解析后的段落结构 + 文件路径。 */
export interface ActiveTemplate {
  readonly file: string;
  readonly template: TemplateDefinition;
  readonly path: string;
}

/**
 * 知识库元数据端口（domain-model「知识库配置」的行为代码化）：
 * kb-config.md 指针读写 + 模板文件读取 + BR-009 幂等自举。adapter 满足。
 */
export interface KbMetaRepository {
  /**
   * 幂等自举（BR-009/E-12）：99_Meta/、kb-config.md、默认模板文件缺什么补什么。
   * 配置存在但生效模板文件缺失时不抛错（由 readActiveTemplate 返回 undefined，
   * 调用方按场景决定 E-10 拒绝或 T-8 降级）。
   */
  ensureReady(): Promise<void>;

  /** 读当前生效模板（BR-006）。配置缺失或模板文件缺失 → undefined。 */
  readActiveTemplate(): Promise<ActiveTemplate | undefined>;

  /**
   * F-003 按声明读回：按模板文件名直读（文件自描述，BR-G-016）。
   * 文件不存在或内容非法 → undefined（调用方执行退回链）。
   */
  readTemplateByName(file: string): Promise<ActiveTemplate | undefined>;

  /** E-10 提示用：当前生效模板文件预期路径（配置不可读时返回默认模板路径）。 */
  expectedActivePath(): Promise<string>;
}
