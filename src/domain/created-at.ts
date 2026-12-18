/** 创建时间值对象：系统生成，不由调用方传入。日期部分用于文件命名（BR-002）。 */
export class CreatedAt {
  readonly at: Date;

  constructor(at: Date) {
    this.at = at;
  }

  static now(): CreatedAt {
    return new CreatedAt(new Date());
  }

  /** 本地时区 yyyy-MM-dd */
  datePart(): string {
    return `${this.at.getFullYear()}-${pad(this.at.getMonth() + 1)}-${pad(this.at.getDate())}`;
  }

  /** 本地时区 yyyy-MM-dd HH:mm（笔记 frontmatter 用，访谈第 6 题口径） */
  full(): string {
    return `${this.datePart()} ${pad(this.at.getHours())}:${pad(this.at.getMinutes())}`;
  }

  /** 通用 Date（frontmatter created 解析回读用） */
  static parse(s: string): CreatedAt | undefined {
    const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(s.trim());
    if (m) {
      const [, y, mo, d, h, mi] = m;
      if (y && mo && d && h && mi) {
        return new CreatedAt(new Date(+y, +mo - 1, +d, +h, +mi));
      }
    }
    const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s.trim());
    if (dateOnly) {
      const [, y, mo, d] = dateOnly;
      if (y && mo && d) {
        return new CreatedAt(new Date(+y, +mo - 1, +d));
      }
    }
    return undefined;
  }
}

function pad(n: number): string {
  return n < 10 ? `0${n}` : `${n}`;
}
