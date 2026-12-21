import type { AgentDefinition } from '@fsiaonma/elpis';
import prompt from '../prompts/explorer.prompt';

/** 体验探索者：在真实浏览器里按任务走一遍页面，就地记录体验。每个体验任务运行一轮。 */
const agent: AgentDefinition = {
  name: 'explorer',
  skills: ['note_experience', 'flag_issue', 'add_task', 'complete_task', 'look_at_page'],
  tools: ['browser_observe', 'browser_click', 'browser_type', 'browser_select', 'browser_scroll', 'browser_back', 'browser_navigate', 'browser_wait', 'browser_ask_human'],
  prompt,
};

export default agent;
