import type { SkillContext, SkillDefinition } from '@fsiaonma/elpis';
import { runtimeFromContext } from '../lens/runtime/registry';
import { LONG_RESULT, requireText } from '../lens/runtime/skill-helpers';
import { readSource, resolveSourceRoot } from '../lens/source/source';

/** 读取用户提供的本地源码文件的一段。 */
const readSourceSkill: SkillDefinition = {
  name: 'read_source',
  description: '读取用户提供的本地源码目录里某个文件的一段（带行号，每次最多 120 行）。路径用 search_source 返回的相对路径。只有用户提供了源码路径时可用。',
  inputSchema: {
    type: 'object',
    properties: {
      path: { type: 'string', maxLength: 300, description: '相对源码根目录的文件路径' },
      startLine: { type: 'integer', minimum: 1, description: '从第几行开始，默认 1' },
    },
    required: ['path'],
    additionalProperties: false,
  },
  result: LONG_RESULT,
  async execute(input: unknown, ctx: SkillContext) {
    const runtime = runtimeFromContext(ctx);
    const root = resolveSourceRoot(runtime.session.input.sourcePath);
    const startLine = Number((input as Record<string, unknown>).startLine) || 1;
    return readSource(root, requireText(input, 'path', 300, 1), startLine);
  },
};

export default readSourceSkill;
