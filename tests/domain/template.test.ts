import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { TemplateDefinition } from '../../src/domain/template.ts';
import { assertAnySectionValue, fillByTemplate, validateSections } from '../../src/domain/section-content.ts';
import { defaultTemplate } from '../../src/domain/default-template.ts';

const TPL = TemplateDefinition.create([
  { name: '项目背景', type: 'text' },
  { name: '项目近期情况', type: 'list' },
  { name: '备注说明', type: 'text' },
]);

describe('TemplateDefinition', () => {
  it('构造校验：空段落集拒绝、段落名重复拒绝、非法类型拒绝', () => {
    assert.throws(() => TemplateDefinition.create([]), /至少定义一个段落/);
    assert.throws(
      () => TemplateDefinition.create([{ name: 'A', type: 'text' }, { name: 'A', type: 'list' }]),
      /段落名重复/,
    );
    assert.throws(
      () => TemplateDefinition.create([{ name: 'A', type: 'unknown' as never }]),
      /段落类型非法/,
    );
  });

  it('T-6 段落名精确匹配：trim 后相等命中，大小写折叠不做（中文场景）', () => {
    const spec = TPL.specOf('  项目背景  ');
    assert.ok(spec, 'trim 后应命中');
    assert.equal(spec?.type, 'text');
    assert.equal(TPL.specOf('项目背景 '), TPL.specOf('项目背景'));
    assert.equal(TPL.specOf('不存在的段落'), undefined);
  });

  it('defaultTemplate 六段结构（BR-009 自举资产）：近期情况为列表段', () => {
    const tpl = defaultTemplate();
    assert.deepEqual(
      tpl.specs.map((s) => s.name),
      ['项目背景', '项目长期目标', '项目近期情况', '备注说明', '工作目录', '关联项目文档'],
    );
    assert.equal(tpl.specOf('项目近期情况')?.type, 'list');
  });
});

describe('validateSections（BR-007）', () => {
  it('AC-004/E-08 未知段落名拒绝，提示含合法段落列表', () => {
    try {
      validateSections(TPL, { 不存在的段落: '内容' });
      assert.fail('应拒绝');
    } catch (e) {
      assert.match((e as Error).message, /段落名不合法：不存在的段落/);
      assert.match((e as Error).message, /合法段落：项目背景、项目近期情况、备注说明/);
    }
  });

  it('BR-007 文本段严格：仅接受字符串，数字/数组拒绝', () => {
    assert.throws(() => validateSections(TPL, { 项目背景: 123 }), /文本段/);
    assert.throws(() => validateSections(TPL, { 项目背景: ['a'] }), /文本段/);
  });

  it('BR-007 列表段宽容：接受字符串（转单元素数组）或字符串数组；非字符串元素拒绝', () => {
    const single = validateSections(TPL, { 项目近期情况: '完成设计' });
    assert.deepEqual(single[0]?.content, ['完成设计']);
    const multi = validateSections(TPL, { 项目近期情况: [' 完成设计 ', '联调', ''] });
    assert.deepEqual(multi[0]?.content, ['完成设计', '联调'], '条目 trim 且过滤空条目');
    assert.throws(() => validateSections(TPL, { 项目近期情况: [123] }), /列表段/);
  });

  it('文本段 trim 存储；段落键 trim 匹配', () => {
    const out = validateSections(TPL, { ' 项目背景 ': '  内容文字  ' });
    assert.equal(out[0]?.name, '项目背景');
    assert.equal(out[0]?.content, '内容文字');
  });

  it('AC-005/E-09 全空拒绝：全键空字符串、空数组、无任何键均拒绝', () => {
    assert.throws(() => assertAnySectionValue(validateSections(TPL, { 项目背景: '   ' })), /至少提供一个段落/);
    assert.throws(() => assertAnySectionValue(validateSections(TPL, { 项目近期情况: [] })), /至少提供一个段落/);
    assert.throws(() => assertAnySectionValue(validateSections(TPL, {})), /至少提供一个段落/);
    assert.doesNotThrow(() => assertAnySectionValue(validateSections(TPL, { 项目背景: 'x', 备注说明: ' ' })),
      '只要一段有值即通过');
  });
});

describe('fillByTemplate（BR-008/AC-003）', () => {
  it('按模板补齐缺失段为空占位，顺序与模板一致，已提供段保留内容', () => {
    const provided = validateSections(TPL, { 备注说明: '备注内容' });
    const filled = fillByTemplate(TPL, provided);
    assert.deepEqual(
      filled.map((s) => [s.name, s.type, s.content]),
      [
        ['项目背景', 'text', ''],
        ['项目近期情况', 'list', []],
        ['备注说明', 'text', '备注内容'],
      ],
    );
  });
});
