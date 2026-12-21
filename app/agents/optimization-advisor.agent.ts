import type { AgentDefinition } from '@fsiaonma/elpis';
import prompt from '../prompts/optimization-advisor.prompt';

/** 优化顾问：针对发现给出具体方案、预期价值、验证方式和交互示意。 */
const agent: AgentDefinition = {
  name: 'optimization-advisor',
  skills: ['inspect_step', 'submit_suggestion'],
  tools: [],
  prompt,
};

export default agent;
