import { domainError } from './errors.ts';

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** 解析 YYYY-MM-DD 为本地日期（严格校验：格式 + 真实存在的日期）。非法返回 undefined。 */
export function parseDate(raw: string): Date | undefined {
  const m = DATE_RE.exec(raw.trim());
  if (!m) {
    return undefined;
  }
  const [, y, mo, d] = m as unknown as [string, string, string, string];
  const date = new Date(Number(y), Number(mo) - 1, Number(d));
  if (
    date.getFullYear() !== Number(y) ||
    date.getMonth() !== Number(mo) - 1 ||
    date.getDate() !== Number(d)
  ) {
    return undefined; // 如 2026-02-30
  }
  return date;
}

/**
 * 创建时间区间值对象（F-002 date_from/date_to）：
 * 格式 YYYY-MM-DD（E-11）；from 晚于 to 拒绝（E-13）；闭区间含边界日（T-9）。
 * 比较口径：同格式日期字符串字典序 = 时间序，无需时区换算。
 */
export class DateRange {
  readonly from: string;
  readonly to: string;

  static create(rawFrom: string | undefined, rawTo: string | undefined): DateRange {
    const from = (rawFrom ?? '').trim();
    const to = (rawTo ?? '').trim();
    if (from !== '' && !parseDate(from)) {
      throw domainError('DATE_INVALID');
    }
    if (to !== '' && !parseDate(to)) {
      throw domainError('DATE_INVALID');
    }
    if (from === '' && to === '') {
      throw domainError('DATE_INVALID');
    }
    if (from !== '' && to !== '' && from > to) {
      throw domainError('DATE_REVERSED');
    }
    return new DateRange(from, to);
  }

  private constructor(from: string, to: string) {
    this.from = from;
    this.to = to;
  }

  /** 创建日期部分（YYYY-MM-DD）是否落在区间内（闭区间，单边界按另一侧开）。 */
  contains(datePart: string): boolean {
    if (this.from !== '' && datePart < this.from) {
      return false;
    }
    if (this.to !== '' && datePart > this.to) {
      return false;
    }
    return true;
  }
}
