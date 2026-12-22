import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Task } from '../../src/domain/task.ts';
import { CreatedAt } from '../../src/domain/created-at.ts';
import { TaskStatus } from '../../src/domain/task-status.ts';
import { TaskName } from '../../src/domain/task-name.ts';
import { defaultTaskTemplate, DEFAULT_TASK_TEMPLATE_FILE } from '../../src/domain/default-task-template.ts';
import { DomainError } from '../../src/domain/errors.ts';

const TEMPLATE = defaultTaskTemplate();
const NOW = CreatedAt.now();

describe('Task 聚合（PRD-2026-003 tech-design 代码领域模型 / T-15/T-16）', () => {
  it('AC-001/T-16 仅名称建任务成功：初始待办、四段空占位、无全空拒绝（与 create_project 口径分叉）', () => {
    const task = Task.create('仅名称任务', {}, TEMPLATE, NOW, DEFAULT_TASK_TEMPLATE_FILE, undefined);
    assert.equal(task.name.value, '仅名称任务');
    assert.equal(task.statusValue(), '待办');
    assert.equal(task.sections.length, 4, '四段空占位按模板补齐');
    assert.deepEqual(task.sections.map((s) => s.name), ['目标', '当前进展', '下一步', '备注']);
    assert.equal(task.sections.every((s) => !s.hasValue()), true, '全部空占位合法');
    assert.equal(task.legacyText, '', '新建 legacyText 恒空串');
    assert.equal(task.templateRef, DEFAULT_TASK_TEMPLATE_FILE);
    assert.equal(task.projectRef, undefined, '独立任务 projectRef undefined');
  });

  it('BR-016 沿用 BR-007：未知段拒绝（E-08 文案含合法段落列表）', () => {
    try {
      Task.create('X', { 不存在的段落: '内容' }, TEMPLATE, NOW, DEFAULT_TASK_TEMPLATE_FILE, undefined);
      assert.fail('未知段应拒绝');
    } catch (e) {
      assert.ok(e instanceof DomainError);
      assert.equal(e.code, 'SECTION_UNKNOWN');
      assert.match(e.message, /段落名不合法：不存在的段落/);
      assert.match(e.message, /合法段落：目标、当前进展、下一步、备注/);
    }
  });

  it('BR-016 任务模板四段均 text：字符串段接受，列表值类型不符拒绝', () => {
    const ok = Task.create('X', { 目标: '完成编码', 当前进展: ' 进行中 ' }, TEMPLATE, NOW, DEFAULT_TASK_TEMPLATE_FILE, undefined);
    assert.equal(ok.sections[0]?.asText(), '完成编码');
    assert.equal(ok.sections[1]?.asText(), '进行中', '字符串内容 trim');
    try {
      Task.create('Y', { 目标: ['数组'] }, TEMPLATE, NOW, DEFAULT_TASK_TEMPLATE_FILE, undefined);
      assert.fail('text 段数组应拒绝');
    } catch (e) {
      assert.ok(e instanceof DomainError);
      assert.equal(e.code, 'SECTION_TYPE_MISMATCH');
    }
  });

  it('T-15/AC-009 withStatus 不可变替换：其余字段原样（sections/legacyText/createdAt/声明/project 引用）', () => {
    const task = Task.create(
      '流转任务',
      { 目标: '上线', 备注: '留意回归' },
      TEMPLATE,
      NOW,
      DEFAULT_TASK_TEMPLATE_FILE,
      '所属项目',
    );
    const next = task.withStatus(TaskStatus.create('进行中'));
    assert.equal(next.statusValue(), '进行中');
    assert.equal(next.name.value, task.name.value);
    assert.equal(next.createdAt, task.createdAt, '同一 CreatedAt 实例（原样）');
    assert.equal(next.templateRef, task.templateRef);
    assert.equal(next.projectRef, task.projectRef);
    assert.equal(next.sections, task.sections, '同一 sections 数组实例（原样）');
    assert.equal(next.legacyText, task.legacyText);
    // 原聚合不变（不可变替换）
    assert.equal(task.statusValue(), '待办');
  });

  it('restore 读路径入口：不重放新建校验（手建文件宽容纳入 BR-005）', () => {
    const task = Task.restore(
      TaskName.trusted('手建任务'),
      TaskStatus.parse(undefined) ?? TaskStatus.todo(),
      [],
      '自由文本',
      CreatedAt.parse('2026-01-02 08:30')!,
      undefined,
      '某项目',
    );
    assert.equal(task.statusValue(), '待办');
    assert.equal(task.projectRef, '某项目');
    assert.equal(task.legacyText, '自由文本');
  });

  it('displayDescription：legacyText 在前、段落按序拼合（重名展示/摘要兜底口径同 Project）', () => {
    const task = Task.create('描述任务', { 目标: '上线', 备注: '  ' }, TEMPLATE, NOW, DEFAULT_TASK_TEMPLATE_FILE, undefined);
    assert.equal(task.displayDescription(), '【目标】上线', '空段不参与拼合');
    const withLegacy = Task.restore(
      TaskName.trusted('X'),
      TaskStatus.todo(),
      task.sections,
      '手建自由文本',
      NOW,
      undefined,
      undefined,
    );
    assert.equal(withLegacy.displayDescription(), '手建自由文本\n【目标】上线');
  });
});
