import type { SkillContext, SkillDefinition } from '@fsiaonma/elpis';
import { runtimeFromContext } from '../lens/runtime/registry';
import { LONG_RESULT, requireText } from '../lens/runtime/skill-helpers';
import { resolveSourceRoot, searchSource } from '../lens/source/source';

/** 在用户提供的本地源码里搜索，辅助定位缺陷原因。 */
const searchSourceSkill: SkillDefinition = {
  name: 'search_source',
  description:
    '在用户提供的本地源码目录里按字面量搜索（不区分大小写），返回命中的文件和行。用来定位缺陷的可能原因：搜报错信息里的函数名、接口路径、按钮文案。只有用户提供了源码路径时可用。源码只是辅助，结论仍要以浏览器里的真实表现为准。',
  inputSchema: {
    type: 'object',
    properties: { query: { type: 'string', minLength: 2, maxLength: 80, description: '要搜索的字面量，如函数名、接口路径、文案' } },
    required: ['query'],
    additionalProperties: false,
  },
  result: LONG_RESULT,
  async execute(input: unknown, ctx: SkillContext) {
    const runtime = runtimeFromContext(ctx);
    const root = resolveSourceRoot(runtime.session.input.sourcePath);
    const result = searchSource(root, requireText(input, 'query', 80, 2));
    return {
      filesScanned: result.filesScanned,
      truncated: result.truncated,
      hits: result.hits.map((hit) => `${hit.file}:${hit.line}  ${hit.text}`),
    };
  },
};

export default searchSourceSkill;
