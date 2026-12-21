import type { AgentDefinition } from '@fsiaonma/elpis';
import prompt from '../prompts/experience-planner.prompt';

/** 体验规划师：根据产品认知、预算和操作范围排出体验任务。 */
const agent: AgentDefinition = {
  name: 'experience-planner',
  skills: ['submit_plan'],
  tools: [],
  prompt,
};

export default agent;
