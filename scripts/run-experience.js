#!/usr/bin/env node
/**
 * Run one experience session from the command line against a running server.
 *
 *   npm start                                  # in another terminal
 *   node scripts/run-experience.js https://example.com/activity
 *   node scripts/run-experience.js <url> --scope interact --steps 30 --device desktop
 *   node scripts/run-experience.js --regress <productKey> [--url <url>]
 *
 * Options: --scope observe|interact|authorized  --device mobile|desktop  --steps N
 *          --name "Project"  --goal "..."  --audience "..."  --focus "a;b"
 *          --server http://127.0.0.1:8086  --json (print the session JSON)  --quiet
 *
 * Exit code: 0 completed, 1 failed or stopped, 2 usage error.
 */
const { createClient, parseArgs } = require('./lib/client');

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const url = args._[0] || (typeof args.url === 'string' ? args.url : undefined);
  if (!url && !args.regress) {
    console.error('Usage: node scripts/run-experience.js <url> [--scope observe|interact|authorized] [--device mobile|desktop] [--steps N]');
    process.exit(2);
  }
  const client = createClient(typeof args.server === 'string' ? args.server : undefined);
  const config = await client.call('config');
  if (!config.llmEnabled) throw new Error('No model is configured on the server. Copy config/config.local.example.js to config/config.local.js and fill in apiKey, or start with LENS_MOCK=1.');

  let session;
  if (args.regress) {
    session = await client.call('session/regress', { productKey: String(args.regress), url });
  } else {
    session = await client.call('session/start', {
      url,
      scope: args.scope,
      device: args.device,
      projectName: args.name,
      goal: args.goal,
      audience: args.audience,
      focus: typeof args.focus === 'string' ? args.focus.split(';') : undefined,
      budget: args.steps ? { maxSteps: Number(args.steps) } : undefined,
    });
  }
  const quiet = args.quiet === true || args.json === true;
  if (!quiet) {
    console.log(`Session ${session.id} started (${config.mock ? 'offline scripted policy' : config.model})`);
    console.log(`Watch it live: ${client.base}/view/studio#/s/${session.id}\n`);
  }
  const done = await client.wait(session.id, { quiet });

  if (args.json) {
    console.log(JSON.stringify(done, null, 2));
  } else {
    const report = done.report;
    console.log(`\nStatus: ${done.status}${done.error ? ` — ${done.error}` : ''}`);
    console.log(`Steps ${done.steps.length} · states ${done.states.length} · findings ${done.findings.length} · suggestions ${done.suggestions.length} · tokens ${done.usage.totalTokens}`);
    if (report) {
      console.log(`\n${report.headline}\n${report.overall}\n`);
      for (const finding of done.findings) {
        const tags = [finding.kind, finding.severity, finding.bugClass, finding.verification.status !== 'not_attempted' ? finding.verification.status : ''].filter(Boolean).join(', ');
        console.log(`  - [${tags}] ${finding.title}`);
      }
      if (report.boundaries.length) {
        console.log('\nBoundaries of this analysis:');
        for (const item of report.boundaries) console.log(`  · ${item}`);
      }
    }
    console.log(`\nReport: ${client.base}/view/studio#/s/${done.id}`);
  }
  process.exit(done.status === 'completed' ? 0 : 1);
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
