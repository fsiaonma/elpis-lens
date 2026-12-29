const { createFixtureServer } = require('./fixture/server.js');
module.exports = { createFixtureServer };

if (require.main === module) {
  const port = Number(process.env.FIXTURE_PORT || 4173);
  const { server } = createFixtureServer();
  server.listen(port, '127.0.0.1', () => {
    console.log(`\nFixture page is ready: http://localhost:${port}/${process.env.FIXTURE_FIXED === '1' ? '  (fixed build)' : ''}\n`);
  });
}
