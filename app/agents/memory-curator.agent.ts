import type { AgentDefinition } from '@fsiaonma/elpis';
import prompt from '../prompts/memory-curator.prompt';

/** 认知整理者：挑出下次体验用得上的认知，写入长期记忆。 */
const agent: AgentDefinition = {
  name: 'memory-curator',
  skills: ['save_learning'],
  tools: [],
  prompt,
};

export default agent;
