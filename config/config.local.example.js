// Copy this file to config.local.js and fill in the key.
// config.local.js is ignored by git.

module.exports = {
  ai: {
    llm: {
      models: {
        main: {
          // Any OpenAI-compatible endpoint with function calling.
          // The default endpoint is DashScope; set baseURL to use another service.
          // baseURL: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
          apiKey: 'xxxx',
          // The agent's judgment is only as good as this model. Prefer the
          // strongest general model your provider offers over a small fast one.
          model: 'qwen-plus',
        },
      },
    },
  },

  // Optional: a vision model for the look_at_page skill, so the agent can
  // judge how the page looks and not only its structure and text.
  // lens: {
  //   vision: {
  //     model: 'qwen3-vl-plus',
  //     apiKey: 'xxxx',
  //   },
  // },
};
