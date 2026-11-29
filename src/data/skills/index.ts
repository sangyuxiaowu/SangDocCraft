import { normalizeSkills, type AiSkillConfig } from 'sang-ai-kit';

export interface SkillSource {
  order: number;
  skill: AiSkillConfig;
}

/**
 * 解析内置 SKILL 源文件：front matter 提供 name / description / order，其余全部是正文。
 * 正文按原样交给 skill 工具，不做 Markdown 处理。
 */
export function parseSkillSource(source: string, path = 'SKILL'): SkillSource {
  const normalized = source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const match = normalized.match(/^---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)([\s\S]*)$/);
  if (!match) throw new Error(`缺少 SKILL front matter：${path}`);

  const fields: Record<string, string> = {};
  for (const line of match[1].split('\n')) {
    if (!line.trim() || line.trimStart().startsWith('#')) continue;
    const field = line.match(/^(name|description|order):[ \t]*(.*)$/);
    if (!field || Object.hasOwn(fields, field[1])) throw new Error(`SKILL 元数据行无效：${path}: ${line}`);
    let value = field[2].trim();
    if (value.startsWith('"')) {
      try { value = JSON.parse(value); }
      catch { throw new Error(`SKILL 元数据引号非法：${path}: ${line}`); }
    } else if (value.startsWith("'")) {
      if (!value.endsWith("'") || value.length < 2) throw new Error(`SKILL 元数据引号非法：${path}: ${line}`);
      value = value.slice(1, -1).replace(/''/g, "'");
    }
    fields[field[1]] = value;
  }

  const order = Number(fields.order);
  if (!fields.name?.trim() || !fields.description?.trim() || !fields.order?.trim() || !Number.isFinite(order)) {
    throw new Error(`SKILL 元数据不完整：${path}`);
  }

  const content = match[2].trim();
  if (!content) throw new Error(`SKILL 正文为空：${path}`);

  const [skill] = normalizeSkills([{ name: fields.name, description: fields.description, content }]);
  return { order, skill };
}

const sources = import.meta.glob<string>('./*.md', { eager: true, query: '?raw', import: 'default' });

const parsed = Object.entries(sources).map(([path, source]) => {
  const entry = parseSkillSource(source, path);
  const fileName = path.split('/').pop()!.replace(/\.md$/i, '');
  if (entry.skill.name !== fileName) throw new Error(`SKILL 名称必须与文件名一致：${path}（name 为 ${entry.skill.name}）`);
  return entry;
});

/** 内置技能：随应用代码发布，只读，不写入用户配置；顺序由 front matter 的 order 决定。 */
export const BUILT_IN_SKILLS: AiSkillConfig[] = normalizeSkills(
  parsed
    .sort((first, second) => first.order - second.order || first.skill.name.localeCompare(second.skill.name, 'en'))
    .map(entry => entry.skill)
);
