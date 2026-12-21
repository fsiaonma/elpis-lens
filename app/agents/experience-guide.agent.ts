import type { AgentDefinition } from '@fsiaonma/elpis';
import prompt from '../prompts/experience-guide.prompt';

/** 体验向导：报告阶段回答用户对发现和建议的追问，每条发现一个对话线程。 */
const agent: AgentDefinition = {
  name: 'experience-guide',
  skills: ['inspect_finding', 'inspect_step', 'search_source', 'read_source'],
  tools: [],
  prompt,
};

export default agent;
