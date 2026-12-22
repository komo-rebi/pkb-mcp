import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ProjectName } from '../../src/domain/project-name.ts';
import { DomainError } from '../../src/domain/errors.ts';
import { CreatedAt } from '../../src/domain/created-at.ts';
import { Project } from '../../src/domain/project.ts';
import { TemplateDefinition } from '../../src/domain/template.ts';

/** 最小模板（仅用于构造聚合；段落校验不在此测——template.test.ts 已覆盖）。 */
const minimalTemplate = TemplateDefinition.create([{ name: '项目背景', type: 'text' }]);

describe('名称全局唯一（PRD-2026-005 BR-G-017 / EX-008）', () => {
  it('活跃区冲突：NAME_CONFLICT + 文案标注活跃区', () => {
    const active = [ProjectName.trusted('测试项目'), ProjectName.trusted('Other')];
    const archived = [ProjectName.trusted('历史项目')];
    assert.throws(
      () => ProjectName.assertGloballyUnique(active, archived, ProjectName.trusted('测试项目')),
      (e: unknown) => e instanceof DomainError && e.code === 'NAME_CONFLICT' && e.message.includes('活跃区'),
    );
  });

  it('归档区冲突：NAME_CONFLICT + 文案标注归档区', () => {
    assert.throws(
      () =>
        ProjectName.assertGloballyUnique(
          [ProjectName.trusted('甲')],
          [ProjectName.trusted('历史项目')],
          ProjectName.trusted('历史项目'),
        ),
      (e: unknown) => e instanceof DomainError && e.code === 'NAME_CONFLICT' && e.message.includes('归档区'),
    );
  });

  it('大小写不敏感口径（BR-001 沿用）：Other vs other 视为冲突', () => {
    assert.throws(
      () =>
        ProjectName.assertGloballyUnique(
          [ProjectName.trusted('Other')],
          [],
          ProjectName.trusted('other'),
        ),
      (e: unknown) => e instanceof DomainError && e.code === 'NAME_CONFLICT',
    );
  });

  it('无冲突：放行', () => {
    assert.doesNotThrow(() =>
      ProjectName.assertGloballyUnique([ProjectName.trusted('甲')], [ProjectName.trusted('乙')], ProjectName.trusted('丙')),
    );
  });
});

describe('Project.withName（PRD-2026-005 F-004）', () => {
  it('名称替换：段落/legacyText/createdAt/templateRef 原样保留（改名不是新项目）', () => {
    const original = Project.create(
      '旧名',
      { 项目背景: '背景内容' },
      minimalTemplate,
      CreatedAt.parse('2026-12-21 10:00:00')!,
      '模板-v1.md',
    );
    const renamed = original.withName(ProjectName.trusted('新名'));
    assert.equal(renamed.name.value, '新名');
    assert.equal(renamed.createdAt.full(), original.createdAt.full());
    assert.equal(renamed.templateRef, original.templateRef);
    assert.equal(renamed.legacyText, original.legacyText);
    assert.deepEqual(
      renamed.sections.map((s) => s.name),
      original.sections.map((s) => s.name),
    );
    assert.equal(renamed.sections[0]?.asText(), '背景内容');
  });
});
