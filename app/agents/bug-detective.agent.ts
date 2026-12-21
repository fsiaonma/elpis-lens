import type { AgentDefinition } from '@fsiaonma/elpis';
import prompt from '../prompts/bug-detective.prompt';

/** 缺陷侦探：对异常信号和疑似问题做判定，必要时重放复现。 */
const agent: AgentDefinition = {
  name: 'bug-detective',
  skills: ['inspect_step', 'replay_steps', 'submit_bug', 'search_source', 'read_source'],
  tools: [],
  prompt,
};

export default agent;
