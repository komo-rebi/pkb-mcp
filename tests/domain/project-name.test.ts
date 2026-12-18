import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ProjectName } from '../../src/domain/project-name.ts';
import { DomainError } from '../../src/domain/errors.ts';

describe('ProjectName（BR-003 / E-01 / E-03）', () => {
  it('AC-003 名称空白：拒绝，提示「项目名称不能为空」', () => {
    let err: unknown;
    try {
      ProjectName.create('   ');
    } catch (e) {
      err = e;
    }
    assert.ok(err instanceof DomainError);
    assert.equal((err as DomainError).code, 'NAME_EMPTY');
    assert.equal((err as DomainError).message, '项目名称不能为空');
  });

  it('AC-004 名称含非法字符（如 /）：拒绝，提示含非法字符', () => {
    for (const bad of ['a/b', 'a\\b', 'a:b', 'a*b', 'a?b', 'a"b', 'a<b', 'a>b', 'a|b']) {
      let err: unknown;
      try {
        ProjectName.create(bad);
      } catch (e) {
        err = e;
      }
      assert.ok(err instanceof DomainError, `应拒绝 ${bad}`);
      assert.equal((err as DomainError).code, 'NAME_ILLEGAL');
    }
  });

  it('AC-013 名称 101 字符：拒绝超长', () => {
    let err: unknown;
    try {
      ProjectName.create('官'.repeat(101));
    } catch (e) {
      err = e;
    }
    assert.ok(err instanceof DomainError);
    assert.equal((err as DomainError).code, 'NAME_TOO_LONG');
  });

  it('恰好 100 字符：允许（BR-003 边界）', () => {
    assert.equal(ProjectName.create('官'.repeat(100)).value.length, 100);
  });

  it('名称 trim 规范化：首尾空格被去除后存储', () => {
    assert.equal(ProjectName.create('  官网改版  ').value, '官网改版');
  });

  it('BR-001 口径：equals 为 trim+忽略英文大小写', () => {
    assert.ok(ProjectName.create('API 项目').equals(ProjectName.create('api 项目')));
    assert.ok(ProjectName.create('官网改版 ').equals(ProjectName.create('官网改版')));
    assert.ok(!ProjectName.create('官网改版A').equals(ProjectName.create('官网改版aX')));
  });
});
