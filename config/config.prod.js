// `npm start` / `npm run serve` run with _ENV=production, and Elpis then reads
// this file instead of config.local.js. Self-hosting should have one local
// file to maintain, so this passes config.local.js through. When that file
// does not exist the result is empty and the defaults apply.

let userConfig = {};

try {
  userConfig = require('./config.local.js');
} catch (error) {
  if (error.code !== 'MODULE_NOT_FOUND' || !String(error.message).includes('config.local.js')) {
    throw error;
  }
}

module.exports = userConfig;
