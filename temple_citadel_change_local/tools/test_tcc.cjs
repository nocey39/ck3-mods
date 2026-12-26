'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const MOD = path.resolve(__dirname, '..');

function walk(dir, exts) {
  const res = [];
  if (!fs.existsSync(dir)) return res;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ent.name === 'tools') continue;
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) res.push(...walk(p, exts));
    else if (!exts || exts.some((e) => ent.name.endsWith(e))) res.push(p);
  }
  return res;
}

function stripComments(text) {
  return text
    .split(/\r?\n/)
    .map((l) => {
      let inStr = false;
      for (let i = 0; i < l.length; i++) {
        if (l[i] === '"') inStr = !inStr;
        else if (l[i] === '#' && !inStr) return l.slice(0, i);
      }
      return l;
    })
    .join('\n');
}

// 1. Manual decisions completely removed
assert.strictEqual(fs.existsSync(path.join(MOD, 'common/decisions/tcc_decisions.txt')), false, 'Manual decisions file must be removed');
console.log('[PASS] Legacy manual decisions file removed.');

// 2. UTF-8 BOM & brace balance across all .txt files
const scriptFiles = walk(MOD, ['.txt']);
assert.ok(scriptFiles.length >= 4, `Expected >= 4 script files, got ${scriptFiles.length}`);
for (const f of scriptFiles) {
  const buf = fs.readFileSync(f);
  assert.ok(buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf, `Missing UTF-8 BOM on script file: ${path.relative(MOD, f)}`);
  const clean = stripComments(buf.toString('utf8').slice(1));
  let depth = 0;
  let inStr = false;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (ch === '"') inStr = !inStr;
    else if (!inStr) {
      if (ch === '{') depth++;
      else if (ch === '}') depth--;
      if (depth < 0) throw new Error(`Negative brace depth in ${path.relative(MOD, f)}`);
    }
  }
  assert.strictEqual(depth, 0, `Unbalanced braces (${depth}) in ${path.relative(MOD, f)}`);
}
console.log(`[PASS] UTF-8 BOM & brace balance verified across ${scriptFiles.length} script files.`);

// 3. UTF-8 BOM & zh/en localization parity
const locFiles = walk(path.join(MOD, 'localization'), ['.yml']);
assert.strictEqual(locFiles.length, 2, 'Expected zh + en localization files');
const zhKeys = new Set();
const enKeys = new Set();
for (const f of locFiles) {
  const buf = fs.readFileSync(f);
  assert.ok(buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf, `Missing UTF-8 BOM: ${path.relative(MOD, f)}`);
  const text = buf.toString('utf8').slice(1);
  const target = f.includes('simp_chinese') ? zhKeys : enKeys;
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s+([a-zA-Z0-9_]+):\d*\s*"/);
    if (m) target.add(m[1]);
  }
}
assert.deepStrictEqual([...zhKeys].filter((k) => !enKeys.has(k)), [], 'Missing keys in English loc');
assert.deepStrictEqual([...enKeys].filter((k) => !zhKeys.has(k)), [], 'Missing keys in Chinese loc');
console.log(`[PASS] Localization BOM & zh/en parity verified (${zhKeys.size} keys each).`);

// 4. Cross-references: effects, triggers, game rules, on_actions
const defEffects = new Set();
const defTriggers = new Set();
function collectDefs(dir, set) {
  for (const f of walk(dir, ['.txt'])) {
    const clean = stripComments(fs.readFileSync(f, 'utf8'));
    let depth = 0;
    for (const line of clean.split('\n')) {
      if (depth === 0) {
        const m = line.match(/^\s*(tcc_[a-z0-9_]+)\s*=/);
        if (m) set.add(m[1]);
      }
      for (const ch of line) {
        if (ch === '{') depth++;
        else if (ch === '}') depth--;
      }
    }
  }
}
collectDefs(path.join(MOD, 'common/scripted_effects'), defEffects);
collectDefs(path.join(MOD, 'common/scripted_triggers'), defTriggers);

const allCommon = walk(path.join(MOD, 'common'), ['.txt']).map((f) => ({
  rel: path.relative(MOD, f),
  clean: stripComments(fs.readFileSync(f, 'utf8')),
}));
for (const { rel, clean } of allCommon) {
  for (const m of clean.matchAll(/\b(tcc_[a-z0-9_]+_effect)\s*=\s*yes/g)) {
    assert.ok(defEffects.has(m[1]), `${rel}: missing effect ${m[1]}`);
  }
  for (const m of clean.matchAll(/\b(tcc_[a-z0-9_]+_trigger)\s*=\s*(?:yes|no)/g)) {
    assert.ok(defTriggers.has(m[1]), `${rel}: missing trigger ${m[1]}`);
  }
}

const rulesClean = stripComments(fs.readFileSync(path.join(MOD, 'common/game_rules/tcc_game_rules.txt'), 'utf8'));
assert.ok(rulesClean.includes('tcc_eliminate_mandala_rule') && rulesClean.includes('tcc_rules') && rulesClean.includes('default = tcc_eliminate_mandala_on'), 'Default ON game rule with dedicated tcc_rules category missing');
assert.ok(zhKeys.has('game_rule_category_tcc_rules') && zhKeys.has('rule_tcc_eliminate_mandala_rule') && zhKeys.has('setting_tcc_eliminate_mandala_on') && zhKeys.has('setting_tcc_eliminate_mandala_on_desc') && zhKeys.has('setting_tcc_eliminate_mandala_off') && zhKeys.has('setting_tcc_eliminate_mandala_off_desc'), 'Game rule & category localization incomplete');

const onActionClean = stripComments(fs.readFileSync(path.join(MOD, 'common/on_action/tcc_on_actions.txt'), 'utf8'));
for (const hook of ['on_game_start', 'on_game_start_after_lobby', 'on_government_change', 'yearly_global_pulse', 'tcc_ruler_followup']) {
  assert.ok(onActionClean.includes(hook), `Missing required hook: ${hook}`);
}

const triggersClean = stripComments(fs.readFileSync(path.join(MOD, 'common/scripted_triggers/tcc_triggers.txt'), 'utf8'));
assert.ok(triggersClean.includes('has_building_with_flag = mandala_capital_building'), 'Must use CK3 1.21 native has_building_with_flag trigger');
assert.ok(!triggersClean.includes('has_building_flag =') && !triggersClean.includes('special_district'), 'Broken legacy has_building_flag / special_district syntax must not exist');

const effectsClean = stripComments(fs.readFileSync(path.join(MOD, 'common/scripted_effects/tcc_effects.txt'), 'utf8'));
assert.ok(effectsClean.includes('remove_district_type = mandala_district') && effectsClean.includes('remove_district_type = tribal_wanua_district') && effectsClean.includes('remove_district_type = mandala_capital_01_district'), 'Must remove mandala_district, tribal_wanua_district and mandala_capital_01_district');
assert.ok(effectsClean.includes('story_type = story_mandala') && effectsClean.includes('end_story = yes'), 'Must end lingering story_mandala');
assert.ok(!effectsClean.includes('has_building_flag ='), 'Broken legacy has_building_flag must not exist in tcc_effects.txt');

const thumbStat = fs.statSync(path.join(MOD, 'thumbnail.png'));
assert.ok(thumbStat.size > 10000 && thumbStat.size < 972800, `thumbnail.png must be < 950 KB, got ${thumbStat.size}`);
const descTxt = fs.readFileSync(path.join(MOD, 'descriptor.mod'), 'utf8');
assert.ok(descTxt.includes('picture="thumbnail.png"'), 'descriptor.mod must declare picture="thumbnail.png"');

console.log(`[PASS] All ${defEffects.size} effects, ${defTriggers.size} triggers, game rule & anti-relapse hooks verified!`);
console.log('ALL CHECKS PASSED (exit 0).');
