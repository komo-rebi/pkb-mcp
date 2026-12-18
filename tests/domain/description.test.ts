import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ProjectDescription } from '../../src/domain/project-description.ts';
import { DomainError } from '../../src/domain/errors.ts';

describe('ProjectDescription（必填非空 / E-07 / AC-014）', () => {
  it('AC-014 描述为纯空格：拒绝，提示「项目描述不能为空」', () => {
    let err: unknown;
    try {
      ProjectDescription.create('   ');
    } catch (e) {
      err = e;
    }
    assert.ok(err instanceof DomainError);
    assert.equal((err as DomainError).code, 'DESC_EMPTY');
    assert.equal((err as DomainError).message, '项目描述不能为空');
  });

  it('描述 trim 后存储：首尾空格去除', () => {
    assert.equal(ProjectDescription.create('  官网 2026 改版  ').value, '官网 2026 改版');
  });

  it('多行描述允许', () => {
    assert.equal(ProjectDescription.create('第一行\n第二行').value, '第一行\n第二行');
  });
});
