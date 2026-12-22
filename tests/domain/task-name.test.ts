import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { TaskName } from '../../src/domain/task-name.ts';
import { ProjectName } from '../../src/domain/project-name.ts';
import { DomainError } from '../../src/domain/errors.ts';

describe('TaskName（PRD-2026-003 BR-003 沿用 / BR-012 任务域独立名称空间）', () => {
  it('AC-004 equals 口径：trim + 英文不区分大小写', () => {
    assert.equal(TaskName.create('写周报').equals(TaskName.create('写周报')), true);
    assert.equal(TaskName.create('  写周报  ').equals(TaskName.create('写周报')), true, 'trim 后相等');
    assert.equal(TaskName.create('Review PR').equals(TaskName.create('review pr')), true, '英文不分大小写');
    assert.equal(TaskName.create('Review PR').equals(TaskName.create('review  pr')), false, '中间空白不折叠');
    assert.equal(TaskName.create('写周报').equals(TaskName.create('写周报v2')), false);
    assert.equal(TaskName.create('测试').equals(TaskName.create('测试 ')), true);
  });

  it('BR-003 校验沿用（委托 ProjectName 单一来源）：空/非法字符/超长拒绝', () => {
    for (const [raw, code] of [
      ['   ', 'NAME_EMPTY'],
      ['a/b', 'NAME_ILLEGAL'],
      ['a:b', 'NAME_ILLEGAL'],
      ['a*b?c"d<e|f>g\\h', 'NAME_ILLEGAL'],
      ['x'.repeat(101), 'NAME_TOO_LONG'],
    ] as const) {
      try {
        TaskName.create(raw);
        assert.fail(`应拒绝：${raw}`);
      } catch (e) {
        assert.ok(e instanceof DomainError);
        assert.equal(e.code, code);
      }
    }
    assert.equal(TaskName.create('x'.repeat(100)).value.length, 100, '100 字符合法');
  });

  it('类型独立：TaskName 与 ProjectName 无互等入口（名称空间隔离 BR-012/G-017）', () => {
    const task = TaskName.create('同名实验');
    const project = ProjectName.create('同名实验');
    // 结构上值一致，但类型不同、无共享 equals——两名称空间允许同名（编译期隔离）
    assert.equal(task.value, project.value);
    // @ts-expect-error 类型层不可混用：TaskName.equals 不接受 ProjectName
    assert.notEqual(task.equals.bind(task), project.equals.bind(project));
  });

  it('trusted 查询入口：仅 trim，不做新建严格校验（BR-005 宽容口径）', () => {
    assert.equal(TaskName.trusted('  手建任务  ').value, '手建任务');
    assert.equal(TaskName.trusted('a*b').value, 'a*b', '查询口径宽容，不重放新建校验');
  });
});
