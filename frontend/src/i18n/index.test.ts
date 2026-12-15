/**
 * i18n 字典完整性测试：中英文 key 集合必须完全一致，
 * 防止新增文案只补了一边、运行时回退显示裸 key。
 */
import { describe, expect, it } from 'vitest';
import { dict } from './index';

describe('i18n dictionary', () => {
  it('zh and en expose identical key sets', () => {
    const zhKeys = Object.keys(dict.zh).sort();
    const enKeys = Object.keys(dict.en).sort();
    expect(zhKeys).toEqual(enKeys);
  });

  it('every translation has a non-empty value', () => {
    for (const [lang, table] of Object.entries(dict)) {
      for (const [key, value] of Object.entries(table)) {
        expect(value.length, `${lang}.${key}`).toBeGreaterThan(0);
      }
    }
  });
});
