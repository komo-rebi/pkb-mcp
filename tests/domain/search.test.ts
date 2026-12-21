import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { CreatedAt } from '../../src/domain/created-at.ts';
import { ProjectName } from '../../src/domain/project-name.ts';
import { Project } from '../../src/domain/project.ts';
import { defaultTemplate } from '../../src/domain/default-template.ts';
import { DateRange } from '../../src/domain/date-range.ts';
import { matchesKeyword, withinRange } from '../../src/domain/search.ts';
import { fillByTemplate, validateSections } from '../../src/domain/section-content.ts';

function makeProject(
  name: string,
  sections: Record<string, unknown>,
  legacyText = '',
  created = new Date(2026, 0, 15, 10, 30),
): Project {
  const tpl = defaultTemplate();
  const normalized = fillByTemplate(tpl, validateSections(tpl, sections));
  return Project.restore(ProjectName.trusted(name), normalized, legacyText, new CreatedAt(created));
}

describe('matchesKeyword（BR-004 扩展 / BR-010 / AC-016）', () => {
  it('名称命中（英文不区分大小写）', () => {
    const p = makeProject('Gateway Refactor', { 项目背景: '无关内容' });
    assert.equal(matchesKeyword(p, 'gateway'), true);
    assert.equal(matchesKeyword(p, 'GATEWAY'), true);
  });

  it('AC-016 列表段内容参与关键词匹配', () => {
    const p = makeProject('部署自动化', {
      项目近期情况: ['近期完成事项含部署脚本', '联调'],
    });
    assert.equal(matchesKeyword(p, '部署'), true, '列表条目应参与匹配');
    assert.equal(matchesKeyword(p, '联调'), true);
  });

  it('文本段命中；旧文件 legacyText 命中（V1 旧文件检索兼容）', () => {
    const p = makeProject('某项目', { 项目背景: '知识库结构化' });
    assert.equal(matchesKeyword(p, '结构化'), true);
    const old = makeProject('V1老项目', { 项目背景: 'x' }, '自由文本描述提到 obsidian 同步');
    assert.equal(matchesKeyword(old, 'obsidian'), true);
  });

  it('不命中：关键词在范围外（如创建时间）', () => {
    const p = makeProject('A', { 项目背景: 'x' });
    assert.equal(matchesKeyword(p, '2026'), false);
  });
});

describe('withinRange（BR-010 ∩ 过滤 / T-9）', () => {
  const p = makeProject('区间项目', { 项目背景: 'x' }, '', new Date(2026, 5, 10, 9, 0));

  it('区间内命中（含边界日）', () => {
    assert.equal(withinRange(p, DateRange.create('2026-06-01', '2026-06-10')), true);
    assert.equal(withinRange(p, DateRange.create('2026-06-10', '2026-07-01')), true);
  });

  it('区间外不命中', () => {
    assert.equal(withinRange(p, DateRange.create('2026-01-01', '2026-06-09')), false);
    assert.equal(withinRange(p, DateRange.create('2026-06-11', '2026-12-31')), false);
  });

  it('无区间恒真（纯关键词检索不受影响）', () => {
    assert.equal(withinRange(p, undefined), true);
  });
});
