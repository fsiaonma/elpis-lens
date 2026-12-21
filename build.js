const fs = require('fs');
const path = require('path');

const isDev = process.argv.includes('--dev');
process.env._ENV = process.env._ENV || (isDev ? 'local' : 'production');

const { frontendBuild } = require('@fsiaonma/elpis');

const startedAt = Date.now();
frontendBuild(process.env._ENV);

if (!isDev) {
  // frontendBuild does not report failure through its return value; check that
  // the studio entry was actually produced so a broken build fails the command.
  process.on('beforeExit', () => {
    const tpl = path.resolve(process.cwd(), 'app/public/dist/entry.studio.tpl');
    const fresh = fs.existsSync(tpl) && fs.statSync(tpl).mtimeMs >= startedAt;
    if (!fresh) {
      console.error('\nFrontend build failed: entry.studio.tpl was not produced.\n');
      process.exitCode = 1;
    }
  });
}
