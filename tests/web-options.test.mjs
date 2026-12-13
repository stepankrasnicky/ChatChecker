import test from 'node:test';
import assert from 'node:assert/strict';
import { exampleGroups } from '../web/examples.mjs';
import { initializeTheme, normalizeTheme } from '../web/theme.mjs';
import { extractCodeBlocks } from '../stage3.mjs';
import { checkMath } from '../math-check.mjs';

test('each available check has five distinct examples within the input limit', () => {
  assert.deepEqual(exampleGroups.map(group => group.stage), [1, 2, 3]);
  const texts = [];
  for (const group of exampleGroups) {
    assert.equal(group.examples.length, 5);
    for (const example of group.examples) {
      assert.ok(example.title && example.description && example.text.trim());
      assert.ok(example.text.length <= 12000);
      texts.push(example.text);
    }
  }
  assert.equal(new Set(texts).size, 15);
});

test('code and math examples exercise supported matches and mismatches without running code', () => {
  const examples = exampleGroups.find(group => group.stage === 3).examples;
  let code = 0;
  const statuses = [];
  for (const example of examples) {
    const { items, ranges } = extractCodeBlocks(example.text);
    for (const item of items) {
      assert.ok(['javascript', 'python'].includes(item.language));
      assert.ok(!item.incomplete);
      assert.equal(typeof item.expectedOutput, 'string');
      code++;
    }
    statuses.push(...checkMath(example.text, { excludedRanges: ranges }).map(item => item.status));
  }
  assert.ok(code >= 3);
  assert.ok(statuses.includes('matched'));
  assert.ok(statuses.includes('mismatch'));
});

function themeEnvironment(initial = null) {
  const values = new Map(initial ? [['chatchecker.theme', initial]] : []);
  const storage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
  const root = { dataset: {} };
  let listener;
  const system = { matches: true, addEventListener: (name, callback) => { listener = callback; } };
  return { storage, root, system, values, changed: () => listener() };
}

test('system theme follows device changes but an explicit choice takes precedence', () => {
  const env = themeEnvironment();
  const theme = initializeTheme(env);
  assert.equal(env.root.dataset.theme, 'dark');
  env.system.matches = false;
  env.changed();
  assert.equal(env.root.dataset.theme, 'light');
  theme.setPreference('dark');
  env.changed();
  assert.equal(env.root.dataset.theme, 'dark');
  assert.equal(theme.getPreference(), 'dark');
  assert.deepEqual([...env.values], [['chatchecker.theme', 'dark']]);
  theme.setPreference('system');
  assert.equal(env.root.dataset.theme, 'light');
});

test('saved themes survive reload and invalid values fall back to system', () => {
  for (const choice of ['light', 'dark', 'system']) {
    const env = themeEnvironment(choice);
    assert.equal(initializeTheme(env).getPreference(), choice);
  }
  for (const choice of [null, '', 'other', '<script>']) assert.equal(normalizeTheme(choice), 'system');
});

test('blocked browser storage does not prevent theme selection or crash the page', () => {
  const env = themeEnvironment();
  env.storage = { getItem() { throw Error('blocked'); }, setItem() { throw Error('blocked'); } };
  const theme = initializeTheme(env);
  assert.equal(theme.getPreference(), 'system');
  assert.equal(theme.setPreference('light'), false);
  assert.equal(env.root.dataset.theme, 'light');
});
