#!/usr/bin/env node
/**
 * Measure how many of the fixture's seeded defects a session found.
 *
 *   LENS_ALLOWED_HOSTS=127.0.0.1:4173 npm start     # terminal 1
 *   npm run fixture                                  # terminal 2
 *   npm run eval:fixture                             # runs a session, then scores it
 *   npm run eval:fixture -- --session <id>           # score an existing session
 *
 * For every engineering defect in fixtures/carnival/defects.json it reports three
 * levels: detected (the browser recorded the signal), filed (a finding cites it),
 * reproduced (that finding was reproduced by replay). Experience defects depend on
 * model judgment; they are matched by keyword and reported, but never gate the exit code.
 *
 * Exit code: 0 when the detected recall meets --min (default 0.6), otherwise 1.
 * A defect the agent never walked past cannot be detected, so recall depends on the
 * step budget and on the model's exploration, not only on the detectors.
 */
const fs = require('fs');
const path = require('path');
const { createClient, parseArgs } = require('./lib/client');

const DEFECTS = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../fixtures/carnival/defects.json'), 'utf8'));

function score(session) {
  const fixedMode = /[?&]fixed=1/.test(session.input.url);
  const rows = [];
  for (const defect of DEFECTS.defects) {
    if (defect.type === 'engineering') {
      // Defects that only exist in the other mode are not expected in this run.
      if (fixedMode ? defect.fixedInFixedMode : defect.onlyInFixedMode) continue;
      const kinds = defect.signal.split('|');
      const signals = session.signals.filter((signal) => {
        if (!kinds.includes(signal.kind)) return false;
        if (!defect.match) return true;
        const haystack = `${signal.signature} ${signal.message} ${JSON.stringify(signal.detail ?? {})}`;
        return haystack.includes(defect.match);
      });
      const signatures = new Set(signals.map((signal) => signal.signature));
      const ids = new Set(signals.map((signal) => signal.id));
      const findings = session.findings.filter(
        (finding) => (finding.signatures || []).some((signature) => signatures.has(signature)) || finding.evidence.some((item) => item.type === 'signal' && ids.has(item.id)),
      );
      rows.push({
        id: defect.id,
        type: defect.type,
        title: defect.title,
        detected: signals.length > 0,
        filed: findings.length > 0,
        reproduced: findings.some((finding) => finding.verification.status === 'reproduced'),
        finding: findings[0]?.title,
      });
    } else {
      const findings = session.findings.filter((finding) => {
        const text = `${finding.title} ${finding.summary} ${finding.analysis}`.toLowerCase();
        return defect.keywords.some((keyword) => text.includes(keyword.toLowerCase()));
      });
      rows.push({ id: defect.id, type: defect.type, title: defect.title, detected: findings.length > 0, filed: findings.length > 0, reproduced: false, finding: findings[0]?.title });
    }
  }
  return rows;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const client = createClient(typeof args.server === 'string' ? args.server : undefined);
  const fixtureUrl = typeof args.url === 'string' ? args.url : 'http://127.0.0.1:4173/';
  let session;
  if (typeof args.session === 'string') {
    session = await client.call(`session?id=${encodeURIComponent(args.session)}`);
  } else {
    const config = await client.call('config');
    if (!config.llmEnabled) throw new Error('No model is configured on the server. Copy config/config.local.example.js to config/config.local.js and fill in apiKey, or start with LENS_MOCK=1.');
    const started = await client.call('session/start', { url: fixtureUrl, scope: 'interact', device: 'mobile', budget: { maxSteps: Number(args.steps) || 36 } });
    console.log(`Session ${started.id} started (${config.mock ? 'offline scripted policy' : config.model}); this takes a few minutes.`);
    session = await client.wait(started.id, { quiet: args.verbose !== true });
    if (session.status !== 'completed') throw new Error(`Session ${session.status}: ${session.error || ''}`);
  }

  const rows = score(session);
  const mark = (value) => (value ? 'yes' : ' - ');
  console.log(`\nSession ${session.id} · ${session.mock ? 'offline scripted policy' : session.model} · ${session.steps.length} steps · ${session.states.length} states\n`);
  console.log('id   type         detected filed reproduced  defect');
  for (const row of rows) {
    console.log(`${row.id.padEnd(4)} ${row.type.padEnd(12)} ${mark(row.detected).padEnd(8)} ${mark(row.filed).padEnd(5)} ${mark(row.reproduced).padEnd(11)} ${row.title}`);
  }
  const engineering = rows.filter((row) => row.type === 'engineering');
  const experience = rows.filter((row) => row.type === 'experience');
  const ratio = (list, key) => (list.length ? list.filter((row) => row[key]).length / list.length : 0);
  const summary = {
    session: session.id,
    model: session.mock ? 'mock' : session.model,
    steps: session.steps.length,
    engineering: {
      total: engineering.length,
      detected: engineering.filter((row) => row.detected).length,
      filed: engineering.filter((row) => row.filed).length,
      reproduced: engineering.filter((row) => row.reproduced).length,
    },
    experience: { total: experience.length, matched: experience.filter((row) => row.filed).length },
    findings: session.findings.length,
    // Engineering findings that match no seeded defect: candidates for false positives, to be read by a person.
    unmatchedEngineeringFindings: session.findings
      .filter((finding) => finding.perspective === 'engineering' && !rows.some((row) => row.finding === finding.title))
      .map((finding) => `[${finding.bugClass || finding.kind}] ${finding.title}`),
  };
  console.log(`\nEngineering defects: detected ${summary.engineering.detected}/${summary.engineering.total}, filed ${summary.engineering.filed}/${summary.engineering.total}, reproduced ${summary.engineering.reproduced}/${summary.engineering.total}`);
  console.log(`Experience defects (keyword match, informational): ${summary.experience.matched}/${summary.experience.total}`);
  if (summary.unmatchedEngineeringFindings.length) {
    console.log('\nEngineering findings outside the seeded list (review by hand):');
    for (const item of summary.unmatchedEngineeringFindings) console.log(`  · ${item}`);
  }
  if (typeof args.out === 'string') fs.writeFileSync(args.out, JSON.stringify({ summary, rows }, null, 2));

  const min = Number(args.min) || 0.6;
  const recall = ratio(engineering, 'detected');
  if (recall < min) {
    console.error(`\nDetected recall ${recall.toFixed(2)} is below the threshold ${min}.`);
    process.exit(1);
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
