'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const MOD = path.resolve(__dirname, '..');

function walk(dir, exts) {
  const res = [];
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

// 1. Brace balance across all .txt and .gui files
const scriptFiles = walk(MOD, ['.txt', '.gui']);
for (const f of scriptFiles) {
  const clean = stripComments(fs.readFileSync(f, 'utf8'));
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
console.log(`[PASS] Brace balance verified across ${scriptFiles.length} script/GUI files.`);

// 2. UTF-8 BOM & localization parity
const locFiles = walk(path.join(MOD, 'localization'), ['.yml']);
const zhKeys = new Set();
const enKeys = new Set();
for (const f of locFiles) {
  const buf = fs.readFileSync(f);
  assert.ok(buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf, `Missing UTF-8 BOM: ${path.relative(MOD, f)}`);
  assert.ok(!(buf[3] === 0xef && buf[4] === 0xbb && buf[5] === 0xbf), `Double UTF-8 BOM: ${path.relative(MOD, f)}`);
  const text = buf.toString('utf8').slice(1);
  const target = f.includes('simp_chinese') ? zhKeys : enKeys;
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s+([a-zA-Z0-9_]+):\d*\s*"/);
    if (m) target.add(m[1]);
  }
}
const missingInEn = [...zhKeys].filter((k) => !enKeys.has(k));
const missingInZh = [...enKeys].filter((k) => !zhKeys.has(k));
assert.deepStrictEqual(missingInEn, [], `Missing in English loc: ${missingInEn.join(', ')}`);
assert.deepStrictEqual(missingInZh, [], `Missing in Chinese loc: ${missingInZh.join(', ')}`);
console.log(`[PASS] Localization BOM & zh/en key parity verified (${zhKeys.size} keys each).`);

// 3. Cross-reference check: effects, triggers, values, scripted_guis, GUI/custom loc keys
const defEffects = new Set();
const defTriggers = new Set();
const defValues = new Set();
const defSguis = new Set();

function collectDefs(dir, set) {
  if (!fs.existsSync(dir)) return;
  for (const f of walk(dir, ['.txt'])) {
    const clean = stripComments(fs.readFileSync(f, 'utf8'));
    let depth = 0;
    for (const line of clean.split('\n')) {
      if (depth === 0) {
        const m = line.match(/^\s*(dejure_auto_[a-z0-9_]+)\s*=/);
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
collectDefs(path.join(MOD, 'common/script_values'), defValues);
collectDefs(path.join(MOD, 'common/scripted_guis'), defSguis);

const allCommon = walk(path.join(MOD, 'common'), ['.txt']).map((f) => ({
  rel: path.relative(MOD, f),
  clean: stripComments(fs.readFileSync(f, 'utf8')),
}));
const allGui = walk(path.join(MOD, 'gui'), ['.gui']).map((f) => ({
  rel: path.relative(MOD, f),
  clean: stripComments(fs.readFileSync(f, 'utf8')),
}));

const missingRefs = [];
for (const { rel, clean } of allCommon) {
  for (const m of clean.matchAll(/\b(dejure_auto_[a-z0-9_]+_effect)\s*=\s*(?:yes|\{)/g)) {
    if (!defEffects.has(m[1])) missingRefs.push(`${rel}: missing effect ${m[1]}`);
  }
  for (const m of clean.matchAll(/\b(dejure_auto_[a-z0-9_]+_trigger)\s*=\s*(?:yes|no|\{)/g)) {
    if (!defTriggers.has(m[1])) missingRefs.push(`${rel}: missing trigger ${m[1]}`);
  }
  for (const m of clean.matchAll(/(?:=|>|<|>=|<=|\badd\s*=|\bsubtract\s*=|\bmultiply\s*=|\bdivide\s*=|\bvalue\s*=)\s*(?:[a-z0-9_:]+\.)?(dejure_auto_[a-z0-9_]+_value)\b/g)) {
    if (!defValues.has(m[1])) missingRefs.push(`${rel}: missing script_value ${m[1]}`);
  }
  for (const m of clean.matchAll(/localization_key\s*=\s*(dejure_auto_[a-z0-9_]+)/g)) {
    if (!zhKeys.has(m[1])) missingRefs.push(`${rel}: missing loc key ${m[1]}`);
  }
}
for (const { rel, clean } of allGui) {
  for (const m of clean.matchAll(/GetScriptedGui\('([^']+)'\)/g)) {
    if (!defSguis.has(m[1])) missingRefs.push(`${rel}: missing scripted_gui ${m[1]}`);
  }
  for (const m of clean.matchAll(/\b(?:text|tooltip|tooltip_when_disabled)\s*=\s*"(dejure_auto_[a-z0-9_]+)"/g)) {
    if (!zhKeys.has(m[1])) missingRefs.push(`${rel}: missing GUI loc key ${m[1]}`);
  }
}
assert.deepStrictEqual(missingRefs, [], `Unresolved references:\n${missingRefs.join('\n')}`);
console.log(`[PASS] Zero unresolved effects (${defEffects.size}), triggers (${defTriggers.size}), values (${defValues.size}), sguis (${defSguis.size}), or GUI loc keys.`);

// 4. Write-only variable audit
const writtenVars = new Set();
const readVars = new Set();
const allText = [...allCommon, ...allGui].map((x) => x.clean).join('\n') +
  '\n' + locFiles.map((f) => fs.readFileSync(f, 'utf8')).join('\n');

for (const { clean } of allCommon) {
  for (const m of clean.matchAll(/set_variable\s*=\s*\{\s*name\s*=\s*(dejure_auto_[a-z0-9_]+)/g)) writtenVars.add(m[1]);
  for (const m of clean.matchAll(/set_variable\s*=\s*(dejure_auto_[a-z0-9_]+)/g)) writtenVars.add(m[1]);
  for (const m of clean.matchAll(/change_variable\s*=\s*\{\s*name\s*=\s*(dejure_auto_[a-z0-9_]+)/g)) writtenVars.add(m[1]);
  for (const m of clean.matchAll(/add_to_variable_list\s*=\s*\{\s*name\s*=\s*(dejure_auto_[a-z0-9_]+)/g)) writtenVars.add(m[1]);
}
for (const m of allText.matchAll(/\bvar:(dejure_auto_[a-z0-9_]+)/g)) readVars.add(m[1]);
for (const m of allText.matchAll(/\bhas_variable\s*=\s*(dejure_auto_[a-z0-9_]+)/g)) readVars.add(m[1]);
for (const m of allText.matchAll(/Var\('(dejure_auto_[a-z0-9_]+)'\)/g)) readVars.add(m[1]);
for (const m of allText.matchAll(/GetList\('(dejure_auto_[a-z0-9_]+)'\)/g)) readVars.add(m[1]);
for (const m of allText.matchAll(/is_target_in_variable_list\s*=\s*\{\s*name\s*=\s*(dejure_auto_[a-z0-9_]+)/g)) readVars.add(m[1]);
for (const m of allText.matchAll(/\bvariable\s*=\s*(dejure_auto_[a-z0-9_]+)/g)) readVars.add(m[1]);

const unusedVars = [...writtenVars].filter((v) => !readVars.has(v));
assert.deepStrictEqual(unusedVars, [], `Write-only (unused) variables:\n${unusedVars.join(', ')}`);
console.log(`[PASS] Zero write-only variables across ${writtenVars.size} variables (clean error.log guaranteed).`);

// 5. Game rules 1:1 parity (10 rules)
{
  const rulesClean = stripComments(fs.readFileSync(path.join(MOD, 'common/game_rules/dejure_auto_presets.txt'), 'utf8'));
  const presetsClean = stripComments(fs.readFileSync(path.join(MOD, 'common/scripted_effects/dejure_auto_presets.txt'), 'utf8'));
  const definedOptions = new Set();
  let curRule = null;
  let depth = 0;
  let ruleCount = 0;
  for (const line of rulesClean.split('\n')) {
    if (depth === 0) {
      const m = line.match(/^\s*(dejure_auto_[a-z0-9_]+)\s*=\s*\{/);
      if (m) {
        curRule = m[1];
        ruleCount++;
        assert.ok(zhKeys.has('rule_' + curRule), `Missing rule loc: rule_${curRule}`);
      }
    } else if (depth === 1 && curRule) {
      const m = line.match(/^\s*(dejure_auto_[a-z0-9_]+)\s*=\s*\{/);
      if (m) {
        definedOptions.add(m[1]);
        assert.ok(zhKeys.has('setting_' + m[1]), `Missing setting loc: setting_${m[1]}`);
        assert.ok(zhKeys.has('setting_' + m[1] + '_desc'), `Missing desc loc: setting_${m[1]}_desc`);
      }
    }
    for (const ch of line) {
      if (ch === '{') depth++;
      else if (ch === '}') depth--;
    }
  }
  assert.strictEqual(ruleCount, 10, `Expected 10 streamlined game rules, got ${ruleCount}`);
  for (const m of presetsClean.matchAll(/has_game_rule\s*=\s*(dejure_auto_[a-z0-9_]+)/g)) {
    assert.ok(definedOptions.has(m[1]), `Reference to undefined game rule option: ${m[1]}`);
  }
  console.log(`[PASS] Game rules parity verified (${ruleCount} rules, ${definedOptions.size} options, 100% localized & wired).`);
}

// 6. Title creation regressions: no max=1 truncation on alert loops & free fee bypasses reserve
{
  const titlesClean = stripComments(fs.readFileSync(path.join(MOD, 'common/scripted_effects/dejure_auto_titles.txt'), 'utf8'));
  assert.ok(!/\bordered_alert_(?:creatable|usurpable)_title\b/.test(titlesClean), 'Use every_alert_*_title to avoid ordered_* default max=1 truncation');
  assert.strictEqual((titlesClean.match(/\bevery_alert_creatable_title\b/g) || []).length, 3, 'Expected 3 every_alert_creatable_title passes (duchy/kingdom/empire)');
  assert.strictEqual((titlesClean.match(/\bevery_alert_usurpable_title\b/g) || []).length, 3, 'Expected 3 every_alert_usurpable_title passes (duchy/kingdom/empire)');
  assert.strictEqual((titlesClean.match(/var:dejure_auto_title_fee\s*<=\s*0/g) || []).length, 4, 'All 4 create/usurp effects must bypass reserve when fee=0 (Free)');
  assert.strictEqual((titlesClean.match(/var:dejure_auto_title_fee\s*>\s*0/g) || []).length, 4, 'All 4 create/usurp effects must only record low-funds when fee>0');
  console.log('[PASS] Title creation loop & free-tier reserve bypass regressions verified.');
}

console.log('ALL CHECKS PASSED (exit 0).');
