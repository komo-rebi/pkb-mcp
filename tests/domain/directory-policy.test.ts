import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { accessOf, assertWritable, DIRECTORY_POLICIES } from '../../src/domain/directory-policy.ts';
import { DomainError } from '../../src/domain/errors.ts';

describe('目录权限模型（PRD-2026-004 F-002 / AC-012 / AC-013）', () => {
  it('挂载声明：01_Projects=可更新、90_Archive=APPEND_ONLY、99_Meta=只读（PRD-2026-005 挂载扩展）', () => {
    assert.equal(DIRECTORY_POLICIES['01_Projects'], 'UPDATE_ALLOWED');
    assert.equal(DIRECTORY_POLICIES['90_Archive'], 'APPEND_ONLY');
    assert.equal(DIRECTORY_POLICIES['99_Meta'], 'READ_ONLY');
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

  it('APPEND_ONLY 语义（PRD-2026-005 BR-G-019）：移入/移出/删除允许，update/rename/create 落位拒绝', () => {
    assert.doesNotThrow(() => assertWritable('90_Archive', 'move-in'));
    assert.doesNotThrow(() => assertWritable('90_Archive', 'move-out'));
    assert.doesNotThrow(() => assertWritable('90_Archive', 'delete'));
    assert.throws(
      () => assertWritable('90_Archive', 'update'),
      (e: unknown) => e instanceof DomainError && e.code === 'DIRECTORY_FORBIDDEN',
    );
    assert.throws(
      () => assertWritable('90_Archive', 'rename'),
      (e: unknown) => e instanceof DomainError && e.code === 'DIRECTORY_FORBIDDEN',
    );
    assert.throws(
      () => assertWritable('90_Archive', 'create'),
      (e: unknown) => e instanceof DomainError && e.code === 'DIRECTORY_FORBIDDEN',
    );
    assert.equal(accessOf('不存在的目录'), undefined);
  });

  it('UPDATE_ALLOWED 生命周期操作：move-in/move-out/rename 允许，delete 拒绝（两步制 BR-G-018）', () => {
    assert.doesNotThrow(() => assertWritable('01_Projects', 'move-out'));
    assert.doesNotThrow(() => assertWritable('01_Projects', 'move-in'));
    assert.doesNotThrow(() => assertWritable('01_Projects', 'rename'));
    assert.throws(
      () => assertWritable('01_Projects', 'delete'),
      (e: unknown) => e instanceof DomainError && e.code === 'DIRECTORY_FORBIDDEN',
    );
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
