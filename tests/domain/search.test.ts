import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Project } from '../../src/domain/project.ts';
import { CreatedAt } from '../../src/domain/created-at.ts';
import { matchesKeyword } from '../../src/domain/search.ts';

function project(name: string, description: string): Project {
  return new Project(
    ProjectNameTrusted(name),
    ProjectDescTrusted(description),
    new CreatedAt(new Date(2026, 0, 1, 10, 0)),
  );
}

// 测试辅助：绕过新建校验构造已存储形态的项目
import { ProjectName } from '../../src/domain/project-name.ts';
import { ProjectDescription } from '../../src/domain/project-description.ts';
function ProjectNameTrusted(v: string) {
  return ProjectName.trusted(v);
}
function ProjectDescTrusted(v: string) {
  return ProjectDescription.trusted(v);
}

describe('检索口径 BR-004', () => {
  it('AC-005 名称命中：关键词「官网」命中名称含「官网」的项目', () => {
    assert.ok(matchesKeyword(project('官网改版', '描述'), '官网'));
  });

  it('AC-006 描述命中：关键词「迷雾」命中描述含「迷雾剧场」的项目', () => {
    assert.ok(matchesKeyword(project('某项目', '迷雾剧场新一季'), '迷雾'));
  });

  it('AC-007 英文不区分大小写：「api」命中名称含「API」的项目', () => {
    assert.ok(matchesKeyword(project('API 网关', 'x'), 'api'));
    assert.ok(matchesKeyword(project('api 网关', 'x'), 'API'));
  });

  it('AC-008 不命中：无关关键词返回不命中', () => {
    assert.ok(!matchesKeyword(project('官网改版', '描述'), '不存在词xyz'));
  });

  it('关键词 trim：前后空格不影响匹配（模块 07 通用输入规范）', () => {
    assert.ok(matchesKeyword(project('官网改版', 'x'), '  官网  '));
  });

  it('创建时间不参与匹配：仅时间字符串不构成命中', () => {
    assert.ok(!matchesKeyword(project('某项目', '描述'), '2026'));
  });

  it('空关键词防御性不命中（接口层先拒 E-04）', () => {
    assert.ok(!matchesKeyword(project('官网', 'x'), '   '));
  });
});
