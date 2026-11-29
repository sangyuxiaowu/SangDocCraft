import { describe, expect, it } from 'vitest';
import { BUILT_IN_SKILLS, parseSkillSource } from './skills/index';

describe('内置 SKILL', () => {
  it('加载全部内置技能，名称与文件名一致且顺序稳定', () => {
    const names = BUILT_IN_SKILLS.map(skill => skill.name);
    expect(names).toEqual(['infographic', 'custom-html-layout', 'scoped-style']);
    for (const skill of BUILT_IN_SKILLS) {
      expect(skill.description.trim()).not.toBe('');
      expect(skill.description.length).toBeLessThanOrEqual(1000);
      expect(skill.content.length).toBeGreaterThan(1000);
      expect(skill.content.length).toBeLessThanOrEqual(50000);
    }
  });

  it('正文不包含 front matter，且保留各自的关键规范', () => {
    const byName = Object.fromEntries(BUILT_IN_SKILLS.map(skill => [skill.name, skill]));
    for (const skill of BUILT_IN_SKILLS) expect(skill.content.startsWith('---')).toBe(false);
    expect(byName.infographic.content).toContain('# Infographic 代码指南');
    expect(byName.infographic.content).toContain('AntV Infographic');
    expect(byName.infographic.content).toContain('围栏语言后可跟');
    expect(byName['custom-html-layout'].content).toContain('data-sdc-html');
    expect(byName['custom-html-layout'].content).toContain('builtin-comparison');
    expect(byName['scoped-style'].content).toContain('sdc:scope');
    expect(byName['scoped-style'].content).toContain('page-break-*');
  });

  it('描述里不使用会被转义的尖括号语法', () => {
    for (const skill of BUILT_IN_SKILLS) expect(/[<>]/.test(skill.description)).toBe(false);
  });

  it('缺少 front matter 时直接报错', () => {
    expect(() => parseSkillSource('# 没有元数据的正文', 'broken.md')).toThrow('缺少 SKILL front matter');
  });
});
