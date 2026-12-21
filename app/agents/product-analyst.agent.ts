import type { AgentDefinition } from '@fsiaonma/elpis';
import prompt from '../prompts/product-analyst.prompt';

/** 产品分析师：看入口页面和用户资料，形成带依据标注的产品认知。只看不点。 */
const agent: AgentDefinition = {
  name: 'product-analyst',
  skills: ['submit_understanding'],
  tools: ['browser_observe', 'browser_scroll'],
  prompt,
};

export default agent;
