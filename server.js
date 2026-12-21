// Variables from a local .env file, if there is one. Values already set in the environment win.
try {
  process.loadEnvFile();
} catch {
  /* no .env file */
}

process.env.IP = process.env.IP || '127.0.0.1';
process.env.PORT = process.env.PORT || '8086';
process.env._ENV = process.env._ENV || (process.argv.includes('--dev') ? 'local' : 'production');

const { serverStart } = require('@fsiaonma/elpis');

const HOME_PAGE = '/view/studio';

serverStart({
  name: 'Elpis Lens',
  homePage: HOME_PAGE,
})
  .then(() => {
    console.log(`\nElpis Lens is ready: http://${process.env.IP}:${process.env.PORT}${HOME_PAGE}\n`);
  })
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
