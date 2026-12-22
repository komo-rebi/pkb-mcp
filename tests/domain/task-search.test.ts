import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { matchesTaskKeyword } from '../../src/domain/task-search.ts';
import { Task } from '../../src/domain/task.ts';
import { CreatedAt } from '../../src/domain/created-at.ts';
import { TaskName } from '../../src/domain/task-name.ts';
import { TaskStatus } from '../../src/domain/task-status.ts';
import { SectionContent } from '../../src/domain/section-content.ts';

const NOW = CreatedAt.parse('2026-01-15 09:30')!;

function makeTask(overrides: {
  name?: string;
  sections?: { name: string; type: 'text' | 'list'; content: string | readonly string[] }[];
  legacyText?: string;
}): Task {
  return Task.restore(
    TaskName.trusted(overrides.name ?? '任务甲'),
    TaskStatus.todo(),
    (overrides.sections ?? []).map((s) => new SectionContent(s.name, s.type, s.content)),
    overrides.legacyText ?? '',
    NOW,
    undefined,
    undefined,
  );
}

describe('matchesTaskKeyword（PRD-2026-003 BR-017，沿用 BR-004/BR-010 口径，AC-016）', () => {
  it('名称命中（子串包含，英文不分大小写）', () => {
    const task = makeTask({ name: 'Write Design Doc' });
    assert.equal(matchesTaskKeyword(task, 'design'), true);
    assert.equal(matchesTaskKeyword(task, 'Design'), true);
    assert.equal(matchesTaskKeyword(task, 'doc'), true);
    assert.equal(matchesTaskKeyword(task, '不存在词'), false);
  });

  it('text 段内容命中', () => {
    const task = makeTask({ sections: [{ name: '目标', type: 'text', content: '完成部署演练' }] });
    assert.equal(matchesTaskKeyword(task, '部署'), true);
    assert.equal(matchesTaskKeyword(task, '演练'), true);
    assert.equal(matchesTaskKeyword(task, '验收'), false);
  });

  it('AC-016 列表段条目参与匹配（BR-010 口径沿用）', () => {
    const task = makeTask({
      sections: [{ name: '检查项', type: 'list', content: ['准备环境', '执行部署'] }],
    });
    assert.equal(matchesTaskKeyword(task, '部署'), true);
    assert.equal(matchesTaskKeyword(task, '准备'), true);
    assert.equal(matchesTaskKeyword(task, '上线'), false);
  });

  it('legacyText（手建自由文本）参与匹配', () => {
    const task = makeTask({ legacyText: '随手记：周五前给结论' });
    assert.equal(matchesTaskKeyword(task, '周五'), true);
    assert.equal(matchesTaskKeyword(task, '结论'), true);
  });

  it('空关键词防御性不命中（应用层先拒 E-04 口径）', () => {
    const task = makeTask({ name: '任意' });
    assert.equal(matchesTaskKeyword(task, ''), false);
    assert.equal(matchesTaskKeyword(task, '   '), false);
  });
});
