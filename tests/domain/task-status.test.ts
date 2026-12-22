import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { TaskStatus, TRANSITIONS, transitionIllegalMessage } from '../../src/domain/task-status.ts';
import { DomainError } from '../../src/domain/errors.ts';

const ALL_VALUES = ['待办', '进行中', '已完成', '已取消'] as const;

/** BR-014 迁移表合法分支（5 条）。 */
const LEGAL: ReadonlyArray<readonly [string, string]> = [
  ['待办', '进行中'],
  ['待办', '已完成'],
  ['待办', '已取消'],
  ['进行中', '已完成'],
  ['进行中', '已取消'],
];

describe('TaskStatus（PRD-2026-003 BR-013/014/E-15/E-16/T-13）', () => {
  it('E-15/AC-012 值域校验：create 四态之外抛 STATUS_INVALID，文案列全四态', () => {
    for (const v of ALL_VALUES) {
      assert.equal(TaskStatus.create(v).value, v);
      assert.equal(TaskStatus.create(`  ${v}  `).value, v, '入参 trim 后校验（沿用通用规范化，带空白仍合法）');
    }
    for (const bad of ['挂起', 'TODO', 'todo', '完成', '']) {
      try {
        TaskStatus.create(bad);
        assert.fail(`应拒绝：${bad}`);
      } catch (e) {
        assert.ok(e instanceof DomainError);
        assert.equal(e.code, 'STATUS_INVALID');
        assert.equal(e.message, '状态值应为：待办/进行中/已完成/已取消');
      }
    }
  });

  it('T-13/AC-020 parse 宽容解析：缺失/非法 → undefined（读路径兜底供待办兜底）', () => {
    assert.equal(TaskStatus.parse(undefined), undefined);
    assert.equal(TaskStatus.parse(''), undefined);
    assert.equal(TaskStatus.parse('挂起'), undefined);
    assert.equal(TaskStatus.parse('待办')?.value, '待办');
    assert.equal(TaskStatus.parse(' 已完成 ')?.value, '已完成');
  });

  it('BR-013 新建初始状态恒为待办（todo 工厂）', () => {
    assert.equal(TaskStatus.todo().value, '待办');
    assert.equal(TaskStatus.todo().isTerminal(), false);
  });

  it('AC-010 迁移表全分支：合法 5 组合 canTransitionTo=true', () => {
    for (const [from, to] of LEGAL) {
      assert.equal(
        TaskStatus.create(from).canTransitionTo(TaskStatus.create(to)),
        true,
        `${from}→${to} 应合法`,
      );
    }
  });

  it('AC-011 迁移表全分支：非法 11 组合 canTransitionTo=false（16 组合全遍历）', () => {
    let legal = 0;
    let illegal = 0;
    for (const from of ALL_VALUES) {
      for (const to of ALL_VALUES) {
        const allowed = TaskStatus.create(from).canTransitionTo(TaskStatus.create(to));
        if (allowed) {
          legal++;
        } else {
          illegal++;
        }
      }
    }
    assert.equal(legal, 5, '迁移表合法分支恰 5 条');
    assert.equal(illegal, 11, '非法组合恰 11 条（含自流转 4 条）');
    // 终态 → 任何 全部拒绝（含自流转）
    for (const terminal of ['已完成', '已取消'] as const) {
      for (const to of ALL_VALUES) {
        assert.equal(
          TaskStatus.create(terminal).canTransitionTo(TaskStatus.create(to)),
          false,
          `终态 ${terminal}→${to} 应拒绝`,
        );
      }
    }
  });

  it('AC-010 transitionTo 合法返回目标实例：待办→已完成 直跳', () => {
    const next = TaskStatus.create('待办').transitionTo(TaskStatus.create('已完成'));
    assert.equal(next.value, '已完成');
  });

  it('AC-011/E-16 transitionTo 非法抛 TRANSITION_ILLEGAL 动态文案', () => {
    try {
      TaskStatus.create('已完成').transitionTo(TaskStatus.create('进行中'));
      assert.fail('已完成→进行中 应拒绝');
    } catch (e) {
      assert.ok(e instanceof DomainError);
      assert.equal(e.code, 'TRANSITION_ILLEGAL');
      assert.equal(e.message, '当前状态为『已完成』，不允许流转到『进行中』');
    }
    try {
      TaskStatus.create('已取消').transitionTo(TaskStatus.create('待办'));
      assert.fail('已取消→待办 应拒绝');
    } catch (e) {
      assert.ok(e instanceof DomainError);
      assert.equal(e.message, '当前状态为『已取消』，不允许流转到『待办』');
    }
  });

  it('E-16 动态文案函数：transitionIllegalMessage 单一来源', () => {
    assert.equal(transitionIllegalMessage('进行中', '待办'), '当前状态为『进行中』，不允许流转到『待办』');
  });

  it('isTerminal 终态判定：已完成/已取消为终态，待办/进行中非终态', () => {
    assert.equal(TaskStatus.create('待办').isTerminal(), false);
    assert.equal(TaskStatus.create('进行中').isTerminal(), false);
    assert.equal(TaskStatus.create('已完成').isTerminal(), true);
    assert.equal(TaskStatus.create('已取消').isTerminal(), true);
  });

  it('TRANSITIONS 迁移表注册表结构：终态为空数组', () => {
    assert.deepEqual(TRANSITIONS['待办'], ['进行中', '已完成', '已取消']);
    assert.deepEqual(TRANSITIONS['进行中'], ['已完成', '已取消']);
    assert.deepEqual(TRANSITIONS['已完成'], []);
    assert.deepEqual(TRANSITIONS['已取消'], []);
  });
});
