import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import type { Perception, ReplayAttempt, Signal } from '../contracts/types';
import { verificationOf } from '../pipeline/findings';
import { groupSignals } from '../runtime/format';
import { list, oneOf, requireText, text } from '../runtime/skill-helpers';
import { clampBudget, configureSettings, settings } from '../settings';
import { readSource, resolveSourceRoot, searchSource, SourceAccessError } from '../source/source';
import { verificationWall } from '../runtime/experience-runtime';
import { assertSafeId, browserStateStore, fingerprintOf, productKeyOf, secretStore, sessionStore } from '../store/stores';

let tmp = '';
before(() => {
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'lens-test-')));
  configureSettings({ dataDir: path.join(tmp, 'data'), security: { allowedLocalRoots: [path.join(tmp, 'allowed')] } });
});
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const signal = (id: string, kind: Signal['kind'], signature: string, stepId: string): Signal => ({ id, kind, signature, stepId, message: signature, at: 0 });
const attempt = (id: string, outcome: ReplayAttempt['outcome']): ReplayAttempt => ({ id, at: 0, stepIds: [], outcome, detail: '', steps: [], signals: [] });

describe('identity', () => {
  it('one page is one product, whatever the query string', () => {
    const key = productKeyOf('https://Example.com/activity/spring/?from=ad&utm=1');
    assert.equal(key, productKeyOf('https://example.com/activity/spring'));
    assert.equal(key, productKeyOf('https://example.com/activity/spring?fixed=1'));
    assert.notEqual(key, productKeyOf('https://example.com/activity/summer'));
    assert.notEqual(key, productKeyOf('https://example.com:8443/activity/spring'));
    assert.doesNotThrow(() => assertSafeId(key));
  });

  it('fingerprints survive changing numbers and spacing', () => {
    const a = fingerprintOf('p', '点击「投票」后约 2928ms 没有任何变化');
    assert.equal(a, fingerprintOf('p', '点击「投票」后约  2710ms 没有任何变化'));
    assert.notEqual(a, fingerprintOf('p', '点击「预约」后约 2928ms 没有任何变化'));
    assert.notEqual(a, fingerprintOf('q', '点击「投票」后约 2928ms 没有任何变化'));
  });

  it('rejects ids that could leave the data directory', () => {
    for (const id of ['../x', 'a/b', '', 'a b', '..', 'x\\y']) assert.throws(() => assertSafeId(id), id);
    assert.throws(() => sessionStore.load('../../etc/passwd'));
  });
});

describe('signals and verification', () => {
  it('merges signals with the same signature and ignores policy blocks', () => {
    const groups = groupSignals([
      signal('s1', 'http_error', 'http_error:GET /api/rank 500', 'st2'),
      signal('s2', 'http_error', 'http_error:GET /api/rank 500', 'st5'),
      signal('s3', 'http_error', 'http_error:GET /api/rank 500', 'st5'),
      signal('s4', 'blocked_action', 'blocked:去抽奖', 'st6'),
      signal('s5', 'dead_click', 'dead_click:button|分享给好友', 'st7'),
    ]);
    assert.equal(groups.length, 2);
    assert.deepEqual({ count: groups[0]!.count, stepIds: groups[0]!.stepIds, signalIds: groups[0]!.signalIds }, { count: 3, stepIds: ['st2', 'st5'], signalIds: ['s1', 's2', 's3'] });
    assert.equal(groups[1]!.kind, 'dead_click');
  });

  it('a finding is reproduced only when some replay reproduced it', () => {
    assert.equal(verificationOf([]).status, 'not_attempted');
    assert.equal(verificationOf([attempt('a', 'inconclusive')]).status, 'inconclusive');
    assert.equal(verificationOf([attempt('a', 'inconclusive'), attempt('b', 'not_reproduced')]).status, 'not_reproduced');
    assert.equal(verificationOf([attempt('a', 'not_reproduced'), attempt('b', 'reproduced')]).status, 'reproduced');
    assert.equal(verificationOf([attempt('a', 'reproduced'), attempt('a', 'reproduced')]).attempts.length, 1);
  });
});

describe('skill input handling', () => {
  it('rejects enum values outside the allowed set instead of guessing', () => {
    const allowed = ['confirmed', 'suspected'] as const;
    assert.equal(oneOf({ bugClass: 'suspected' }, 'bugClass', allowed, 'confirmed'), 'suspected');
    assert.equal(oneOf({}, 'bugClass', allowed, 'suspected'), 'suspected');
    assert.throws(() => oneOf({ bugClass: '已确认' }, 'bugClass', allowed, 'suspected'), /confirmed \/ suspected/);
  });

  it('bounds text and lists', () => {
    assert.equal(text({ a: '  hello  ' }, 'a'), 'hello');
    assert.equal(text({ a: 'x'.repeat(50) }, 'a', 10).length, 10);
    assert.equal(text({ a: 42 }, 'a'), '');
    assert.throws(() => requireText({ a: ' ' }, 'a'));
    assert.deepEqual(list({ a: ['one', '', 2, 'two', 'three'] }, 'a', 2), ['one', 'two']);
    assert.deepEqual(list({ a: 'nope' }, 'a'), []);
  });

  it('keeps a requested budget inside the configured limits', () => {
    const { budget, limits } = settings();
    assert.deepEqual(clampBudget(undefined), budget);
    assert.equal(clampBudget({ maxSteps: 99999 }).maxSteps, limits.maxSteps);
    assert.equal(clampBudget({ maxSteps: 1 }).maxSteps, 3);
    assert.equal(clampBudget({ maxSteps: -5 }).maxSteps, budget.maxSteps);
    assert.equal(clampBudget({ maxTokens: Number.NaN }).maxTokens, budget.maxTokens);
  });
});

describe('isolated secrets', () => {
  it('stores credentials in their own 0600 file and nowhere near sessions', () => {
    secretStore.save('demo-product', { username: 'tester', password: 'S3cret-pass', 'bad key!': 'x', empty: '' });
    assert.deepEqual(secretStore.keys('demo-product').sort(), ['password', 'username']);
    const file = secretStore.file('demo-product');
    assert.ok(file.includes(`${path.sep}secrets${path.sep}`));
    if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    secretStore.remove('demo-product');
    assert.deepEqual(secretStore.keys('demo-product'), []);
  });
});

describe('local source access', () => {
  before(() => {
    fs.mkdirSync(path.join(tmp, 'allowed', 'proj', 'src'), { recursive: true });
    fs.mkdirSync(path.join(tmp, 'outside'), { recursive: true });
    fs.writeFileSync(path.join(tmp, 'allowed', 'proj', 'src', 'rank.js'), 'function loadRank() {\n  return data.list.map((item) => item.name);\n}\nconst apiKey = "sk-abcdefghijklmnop1234";\n');
    fs.writeFileSync(path.join(tmp, 'allowed', 'proj', '.env'), 'SECRET=loadRank-should-not-be-found\n');
    fs.writeFileSync(path.join(tmp, 'outside', 'secret.js'), 'loadRank();\n');
    fs.symlinkSync(path.join(tmp, 'outside'), path.join(tmp, 'allowed', 'proj', 'link'));
  });

  it('only opens directories inside the allowed roots', () => {
    assert.equal(resolveSourceRoot(path.join(tmp, 'allowed', 'proj')), path.join(tmp, 'allowed', 'proj'));
    assert.throws(() => resolveSourceRoot(path.join(tmp, 'outside')), SourceAccessError);
    assert.throws(() => resolveSourceRoot(path.join(tmp, 'allowed', 'proj', '..', '..', 'outside')), SourceAccessError);
    // a symlink inside the root that points outside resolves to the outside path
    assert.throws(() => resolveSourceRoot(path.join(tmp, 'allowed', 'proj', 'link')), SourceAccessError);
    assert.throws(() => resolveSourceRoot(undefined), SourceAccessError);
  });

  it('searches and reads without leaving the root or exposing secrets', () => {
    const root = resolveSourceRoot(path.join(tmp, 'allowed', 'proj'));
    const found = searchSource(root, 'loadRank');
    assert.deepEqual(found.hits.map((hit) => hit.file), ['src/rank.js']);
    const read = readSource(root, 'src/rank.js');
    assert.ok(read.content.includes('data.list.map'));
    assert.equal(read.content.includes('abcdefghijklmnop'), false, 'secrets in source are redacted');
    assert.throws(() => readSource(root, '../../outside/secret.js'), SourceAccessError);
    assert.throws(() => readSource(root, '.env'), SourceAccessError);
    assert.throws(() => readSource(root, 'link/secret.js'), SourceAccessError);
  });
});

describe('human takeover', () => {
  const page = (title: string, visibleText: string, dialogs: string[] = []) => ({ title, visibleText, dialogs }) as unknown as Perception;

  it('recognises a verification page, and only that', () => {
    assert.ok(verificationWall(page('验证码中间页', '')));
    assert.ok(verificationWall(page('首页', '请完成下列验证后继续')));
    assert.ok(verificationWall(page('Shop', '', ['Verify you are human'])));
    // an ordinary form that asks for an SMS code is for the agent to judge, not a wall
    assert.equal(verificationWall(page('报名', '手机号 验证码 获取验证码 提交')), null);
    assert.equal(verificationWall(page('夏日嘉年华', '完成答题赢取优惠券')), null);
  });

  it('keeps one login state file per site', () => {
    const a = browserStateStore.file('https://www.example.com/a');
    assert.equal(a, browserStateStore.file('https://m.example.com/b?x=1'));
    assert.notEqual(a, browserStateStore.file('https://example.org/'));
    assert.ok(a.startsWith(path.join(settings().dataDir, 'browser')));
    assert.equal(browserStateStore.has('not a url'), false);
  });
});
