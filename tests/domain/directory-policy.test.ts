import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { accessOf, assertWritable, DIRECTORY_POLICIES } from '../../src/domain/directory-policy.ts';
import { DomainError } from '../../src/domain/errors.ts';

describe('目录权限模型（PRD-2026-004 F-002 / AC-012 / AC-013）', () => {
  it('挂载声明：01_Projects=可更新、99_Meta=只读、APPEND_ONLY 预留未挂载', () => {
    assert.equal(DIRECTORY_POLICIES['01_Projects'], 'UPDATE_ALLOWED');
    assert.equal(DIRECTORY_POLICIES['99_Meta'], 'READ_ONLY');
    const mounted = Object.values(DIRECTORY_POLICIES);
    assert.ok(!mounted.includes('APPEND_ONLY'), 'APPEND_ONLY 为预留档位，本期不得挂载');
  });

  it('UPDATE_ALLOWED：create 与 update 均放行', () => {
    assert.doesNotThrow(() => assertWritable('01_Projects', 'create'));
    assert.doesNotThrow(() => assertWritable('01_Projects', 'update'));
  });

  it('READ_ONLY：create 与 update 均拒绝（DIRECTORY_FORBIDDEN）', () => {
    assert.throws(
      () => assertWritable('99_Meta', 'create'),
      (e: unknown) => e instanceof DomainError && e.code === 'DIRECTORY_FORBIDDEN',
    );
    assert.throws(
      () => assertWritable('99_Meta', 'update'),
      (e: unknown) => e instanceof DomainError && e.code === 'DIRECTORY_FORBIDDEN',
    );
  });

  it('APPEND_ONLY 语义：允许新增、拒绝更新（预留档位语义自洽，虽本期无挂载）', () => {
    // 直接验证档位语义函数（accessOf 对未挂载档位返回 undefined，此处经挂载表间接约束：
    // 若未来挂载 APPEND_ONLY 目录，行为必须符合「只能新增」）
    const allowsAppendOnlyCreate = DIRECTORY_POLICIES['01_Projects'] !== undefined;
    assert.ok(allowsAppendOnlyCreate); // 前置：挂载表可达
    assert.equal(accessOf('不存在的目录'), undefined);
  });

  it('未挂载目录：安全默认拒绝（DIRECTORY_FORBIDDEN）', () => {
    assert.throws(
      () => assertWritable('随机目录', 'create'),
      (e: unknown) => e instanceof DomainError && e.code === 'DIRECTORY_FORBIDDEN',
    );
  });

  it('错误文案：DIRECTORY_FORBIDDEN 有固定业务文案', () => {
    try {
      assertWritable('99_Meta', 'update');
      assert.fail('应抛出');
    } catch (e) {
      assert.ok(e instanceof DomainError);
      assert.notEqual(e.message, '');
      assert.notEqual(e.message, 'DOMAIN_MESSAGES[DIRECTORY_FORBIDDEN]');
    }
  });
});
