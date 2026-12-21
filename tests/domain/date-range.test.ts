import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DateRange } from '../../src/domain/date-range.ts';

describe('DateRange（F-002 时间区间 / E-11 / E-13 / T-9）', () => {
  it('AC-011/E-11 非 YYYY-MM-DD 格式拒绝（含 2026/01/01、空串构造全空）', () => {
    assert.throws(() => DateRange.create('2026/01/01', undefined), /时间格式应为 YYYY-MM-DD/);
    assert.throws(() => DateRange.create(undefined, '2026-6-1'), /时间格式/);
    assert.throws(() => DateRange.create('2026-02-30', undefined), /时间格式/, '真实日期校验');
    assert.throws(() => DateRange.create('  ', '  '), /时间格式/);
  });

  it('AC-017/E-13 起始晚于截止拒绝', () => {
    assert.throws(() => DateRange.create('2026-06-01', '2026-05-01'), /起始时间晚于截止时间/);
  });

  it('单边界区间合法（只传 from 或只传 to）', () => {
    const onlyFrom = DateRange.create('2026-01-01', undefined);
    assert.equal(onlyFrom.from, '2026-01-01');
    assert.equal(onlyFrom.to, '');
    const onlyTo = DateRange.create(undefined, '2026-12-31');
    assert.equal(onlyTo.contains('2026-06-01'), true);
  });

  it('T-9 闭区间含边界：from 当天与 to 当天均命中，区间外不命中', () => {
    const range = DateRange.create('2026-01-01', '2026-01-31');
    assert.equal(range.contains('2026-01-01'), true);
    assert.equal(range.contains('2026-01-31'), true);
    assert.equal(range.contains('2025-12-31'), false);
    assert.equal(range.contains('2026-02-01'), false);
  });

  it('字符串字典序比较与日期序一致（同格式 YYYY-MM-DD）', () => {
    const range = DateRange.create('2026-01-01', '2026-10-15');
    assert.equal(range.contains('2026-05-09'), true);
    assert.equal(range.contains('2026-11-01'), false);
  });
});
