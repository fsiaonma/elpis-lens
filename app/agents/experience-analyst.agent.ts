import type { AgentDefinition } from '@fsiaonma/elpis';
import prompt from '../prompts/experience-analyst.prompt';

/** 体验分析师：把观察归并成有证据的体验发现，并给出总体结论。 */
const agent: AgentDefinition = {
  name: 'experience-analyst',
  skills: ['inspect_step', 'submit_finding', 'submit_verdict'],
  tools: [],
  prompt,
};

export default agent;
