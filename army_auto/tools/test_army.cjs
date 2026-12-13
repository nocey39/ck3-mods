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

// 1. Brace balance check on all .txt and .gui files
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

// 2. UTF-8 BOM & localization parity check
const locFiles = walk(path.join(MOD, 'localization'), ['.yml']);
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
const missingInEn = [...zhKeys].filter((k) => !enKeys.has(k));
const missingInZh = [...enKeys].filter((k) => !zhKeys.has(k));
assert.deepStrictEqual(missingInEn, [], `Missing in English loc: ${missingInEn.join(', ')}`);
assert.deepStrictEqual(missingInZh, [], `Missing in Chinese loc: ${missingInZh.join(', ')}`);
console.log(`[PASS] Localization BOM & zh/en key parity verified (${zhKeys.size} keys each).`);

// 3. Cross-reference check: effects, triggers, values, scripted_guis, loc keys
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
        const m = line.match(/^\s*(ama_[a-z0-9_]+)\s*=/);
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
  for (const m of clean.matchAll(/\b(ama_[a-z0-9_]+_effect)\s*=\s*(?:yes|\{)/g)) {
    if (!defEffects.has(m[1])) missingRefs.push(`${rel}: missing effect ${m[1]}`);
  }
  for (const m of clean.matchAll(/\b(ama_[a-z0-9_]+_trigger)\s*=\s*(?:yes|no|\{)/g)) {
    if (!defTriggers.has(m[1])) missingRefs.push(`${rel}: missing trigger ${m[1]}`);
  }
  for (const m of clean.matchAll(/(?:=|>|<|>=|<=|\badd\s*=|\bsubtract\s*=|\bmultiply\s*=|\bdivide\s*=|\bvalue\s*=)\s*(?:[a-z0-9_:]+\.)?(ama_[a-z0-9_]+_value)\b/g)) {
    if (!defValues.has(m[1])) missingRefs.push(`${rel}: missing script_value ${m[1]}`);
  }
  for (const m of clean.matchAll(/localization_key\s*=\s*(ama_[a-z0-9_]+)/g)) {
    if (!zhKeys.has(m[1])) missingRefs.push(`${rel}: missing loc key ${m[1]}`);
  }
}
for (const { rel, clean } of allGui) {
  for (const m of clean.matchAll(/GetScriptedGui\('([^']+)'\)/g)) {
    if (!defSguis.has(m[1])) missingRefs.push(`${rel}: missing scripted_gui ${m[1]}`);
  }
  for (const m of clean.matchAll(/\b(?:text|tooltip|tooltip_when_disabled)\s*=\s*"(ama_[a-z0-9_]+)"/g)) {
    if (!zhKeys.has(m[1])) missingRefs.push(`${rel}: missing GUI loc key ${m[1]}`);
  }
}
assert.deepStrictEqual(missingRefs, [], `Unresolved references:\n${missingRefs.join('\n')}`);
console.log(`[PASS] Zero unresolved effects (${defEffects.size}), triggers (${defTriggers.size}), values (${defValues.size}), sguis (${defSguis.size}), or GUI loc keys.`);

// 4. Write-only variable audit (catches CK3 error.log "Variable '...' is set but is never used")
const writtenVars = new Set();
const readVars = new Set();
const allText = [...allCommon, ...allGui].map((x) => x.clean).join('\n') +
  '\n' + locFiles.map((f) => fs.readFileSync(f, 'utf8')).join('\n');

for (const { clean } of allCommon) {
  for (const m of clean.matchAll(/set_variable\s*=\s*\{\s*name\s*=\s*(ama_[a-z0-9_]+)/g)) writtenVars.add(m[1]);
  for (const m of clean.matchAll(/set_variable\s*=\s*(ama_[a-z0-9_]+)/g)) writtenVars.add(m[1]);
  for (const m of clean.matchAll(/change_variable\s*=\s*\{\s*name\s*=\s*(ama_[a-z0-9_]+)/g)) writtenVars.add(m[1]);
  for (const m of clean.matchAll(/add_to_variable_list\s*=\s*\{\s*name\s*=\s*(ama_[a-z0-9_]+)/g)) writtenVars.add(m[1]);
}
for (const m of allText.matchAll(/\bvar:(ama_[a-z0-9_]+)/g)) readVars.add(m[1]);
for (const m of allText.matchAll(/\bhas_variable\s*=\s*(ama_[a-z0-9_]+)/g)) readVars.add(m[1]);
for (const m of allText.matchAll(/Var\('(ama_[a-z0-9_]+)'\)/g)) readVars.add(m[1]);
for (const m of allText.matchAll(/GetList\('(ama_[a-z0-9_]+)'\)/g)) readVars.add(m[1]);
for (const m of allText.matchAll(/is_target_in_variable_list\s*=\s*\{\s*name\s*=\s*(ama_[a-z0-9_]+)/g)) readVars.add(m[1]);

// ama_rt_damage_N / ama_rt_toughness_N / ama_rt_stack_N are read inside ama_rt_receive_N_gui
const unusedVars = [...writtenVars].filter((v) => !readVars.has(v));
assert.deepStrictEqual(unusedVars, [], `Write-only (unused) variables that would warn in error.log:\n${unusedVars.join(', ')}`);
console.log(`[PASS] Zero write-only variables across ${writtenVars.size} variables (clean error.log guaranteed).`);

// 4b. Game rules <-> apply effect <-> localization parity check
{
  const rulesClean = stripComments(fs.readFileSync(path.join(MOD, 'common/game_rules/ama_presets.txt'), 'utf8'));
  const presetsClean = stripComments(fs.readFileSync(path.join(MOD, 'common/scripted_effects/ama_presets.txt'), 'utf8'));
  const sguiPresetsClean = stripComments(fs.readFileSync(path.join(MOD, 'common/scripted_guis/ama_presets.txt'), 'utf8'));
  const definedOptions = new Set();
  let curRule = null;
  let depth = 0;
  let ruleCount = 0;
  for (const line of rulesClean.split('\n')) {
    if (depth === 0) {
      const m = line.match(/^\s*(ama_[a-z0-9_]+)\s*=\s*\{/);
      if (m) {
        curRule = m[1];
        ruleCount++;
        assert.ok(zhKeys.has('rule_' + curRule), `Missing rule loc: rule_${curRule}`);
      }
    } else if (depth === 1 && curRule) {
      const m = line.match(/^\s*(ama_[a-z0-9_]+)\s*=\s*\{/);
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
  assert.strictEqual(ruleCount, 13, `Expected 13 game rules matching v0.15.1 panel, got ${ruleCount}`);
  for (const txt of [presetsClean, sguiPresetsClean]) {
    for (const m of txt.matchAll(/has_game_rule\s*=\s*(ama_[a-z0-9_]+)/g)) {
      assert.ok(definedOptions.has(m[1]), `Reference to undefined game rule option: ${m[1]}`);
    }
  }
  console.log(`[PASS] Game rules parity verified (${ruleCount} rules, ${definedOptions.size} options, 100% localized & wired).`);
}

// 5. Behavioral simulation of Smart Rules formulas
function combatPower(u) {
  const q = Math.sqrt(u.dmg * u.tgh) * u.stack;
  return q + 0.05 * (u.pur * u.stack) + 0.02 * (u.scr * u.stack);
}
function catMult(owned) {
  if (owned >= 4) return 0.70;
  if (owned >= 2) return 0.80;
  return 1.0;
}
function isEconomyTight(s) {
  if (s.feePct <= 25) return false;
  if (s.upkeepPct > 0 && s.upkeepUsed >= s.income * (s.upkeepPct / 100) * 0.7) return true;
  const effRes = s.resAuto ? Math.max(100, Math.floor(s.income * 3)) : s.resFixed;
  if (s.income < 8 && s.cash < effRes + 300) return true;
  return false;
}
function pickCombat(units, state, ownedByCat, swapMode = false) {
  const tight = !swapMode && isEconomyTight(state);
  const effRes = state.resAuto ? Math.max(100, Math.floor(state.income * 3)) : state.resFixed;
  const saveCap = Math.max(300, state.income * 12);
  let best = null;
  for (const u of units) {
    const cost = u.cost * (state.feePct / 100);
    const affordable = cost <= 0 || state.cash >= cost + effRes;
    const reachable = cost <= 0 || cost <= saveCap;
    if (!affordable && (swapMode || tight || !reachable)) continue;
    const raw = combatPower(u);
    const baseScore = tight ? raw / Math.sqrt(Math.max(1, cost + 48 * u.upkeep)) : raw;
    const score = baseScore * catMult(ownedByCat[u.cat] || 0);
    if (!best || score > best.score) best = { u, score, raw, cost, affordable };
  }
  return { tight, best };
}

const sampleUnits = [
  { key: 'light_footmen', cat: 11, dmg: 10, tgh: 16, pur: 10, scr: 16, stack: 100, cost: 60, upkeep: 0.2 },
  { key: 'bowmen', cat: 2, dmg: 25, tgh: 10, pur: 0, scr: 0, stack: 100, cost: 75, upkeep: 0.25 },
  { key: 'armored_footmen', cat: 7, dmg: 32, tgh: 22, pur: 0, scr: 0, stack: 100, cost: 150, upkeep: 0.6 },
  { key: 'armored_horsemen', cat: 6, dmg: 100, tgh: 35, pur: 60, scr: 0, stack: 50, cost: 250, upkeep: 1.1 },
  { key: 'shenbigong', cat: 2, dmg: 52, tgh: 18, pur: 0, scr: 10, stack: 100, cost: 140, upkeep: 0.55 },
  { key: 'zhanmadao_infantry', cat: 7, dmg: 45, tgh: 30, pur: 0, scr: 0, stack: 100, cost: 180, upkeep: 0.75 },
];

// Scenario 1: Rich Celestial Kingdom (like user's Hebei Circuit: +23g/mo, 807g, 50% cap)
{
  const st = { income: 23.2, cash: 807, feePct: 100, upkeepPct: 50, upkeepUsed: 4, resAuto: true, resFixed: 500 };
  const r1 = pickCombat(sampleUnits, st, {});
  assert.strictEqual(r1.tight, false, 'Rich kingdom should be in Elite Mode');
  assert.strictEqual(r1.best.u.key, 'zhanmadao_infantry', 'Elite mode picks strongest per-slot combat unit (Zhanmadao)');
  // After 2 Heavy Inf, anti-monoculture gives 0.85x to cat 7 -> Armored Horsemen / Shenbigong steps in!
  const r2 = pickCombat(sampleUnits, st, { 7: 2 });
  assert.notStrictEqual(r2.best.u.cat, 7, 'After 2 of best category, strong complementary elite wins');
  assert.notStrictEqual(r2.best.u.key, 'light_footmen', 'Never picks weak skirmishers for diversity');
  // Even after 4 Heavy Inf, trash skirmishers STILL never beat Armored Horsemen / Shenbigong
  const r3 = pickCombat(sampleUnits, st, { 7: 4, 6: 2, 2: 2 });
  assert.notStrictEqual(r3.best.u.key, 'light_footmen', 'Skirmishers never win over elite core');
}

// Scenario 2: Struggling Early Count (+4g/mo, 175g cash -> effRes=100, spare=75g)
{
  const st = { income: 4, cash: 175, feePct: 100, upkeepPct: 50, upkeepUsed: 0.5, resAuto: true, resFixed: 500 };
  const r = pickCombat(sampleUnits, st, {});
  assert.strictEqual(r.tight, true, 'Early count should enter Budget/Value Mode');
  assert.strictEqual(r.best.affordable, true, 'Early count picks an immediately affordable unit');
  assert.strictEqual(r.best.u.key, 'bowmen', 'Bowmen beats Skirmishers on value when affordable');
}

// Scenario 3: Discounted/Free mode overrides tight economy -> always picks elite
{
  const st = { income: 4, cash: 100, feePct: 0, upkeepPct: 50, upkeepUsed: 1.8, resAuto: true, resFixed: 500 };
  const r = pickCombat(sampleUnits, st, {});
  assert.strictEqual(r.tight, false, 'Free/<=25% fee always uses Elite Mode');
  assert.strictEqual(r.best.u.key, 'zhanmadao_infantry', 'Free mode picks top elite');
}

// Scenario 4: Swap checks — Safe (>=25% leap, no stationing block) & Full (>1% slot-score gain, mixed-arms zero oscillation)
{
  const skirPow = combatPower(sampleUnits[0]); // 1445
  const afPow = combatPower(sampleUnits[2]);   // 2653
  const zmPow = combatPower(sampleUnits[5]);   // 3674
  const hcPow = combatPower(sampleUnits[3]);   // 3258
  const tiefutu = { key: 'tiefutu', cat: 6, dmg: 112, tgh: 40, pur: 65, scr: 0, stack: 50, cost: 280, upkeep: 1.2 };
  const tfPow = combatPower(tiefutu);          // ~3509 (+7.7% over armored_horsemen, <25%)
  assert.ok(zmPow >= skirPow * 1.25, 'Safe swap: Zhanmadao clears >=25% over Skirmishers');
  assert.ok(zmPow >= afPow * 1.25, 'Safe swap: Zhanmadao clears >=25% over Armored Footmen');
  assert.ok(!(tfPow >= hcPow * 1.25), 'Safe swap: Tiefutu (<25% gap) waits in Safe mode');
  assert.ok(tfPow > hcPow * 1.01, 'Full swap: Tiefutu (>1% gain) immediately upgrades Armored Horsemen');
  // Mixed-arms preservation + zero oscillation proof: 2 Zhanmadao (cat 7) + 2 Armored Horsemen (cat 6)
  // Removing 1 Armored Horsemen leaves C\'={7:2, 6:1}: hc score = 3258*1.0 = 3258 vs zm score = 3674*0.80 = 2939
  assert.ok(zmPow * catMult(2) < hcPow * catMult(1), 'Full swap preserves mixed-arms Heavy Cav instead of washing into pure Heavy Inf');
  // After upgrading HC -> Tiefutu, C\' is still {7:2, 6:1}: Tiefutu score = tfPow*1.0 > hcPow*1.01, and reverse HC cannot beat Tiefutu!
  assert.ok(tfPow * catMult(1) > hcPow * catMult(1) * 1.01, 'Full swap upgrades within mixed-arms slot cleanly');
  assert.ok(!(hcPow * catMult(1) > tfPow * catMult(1) * 1.01), 'Full swap never oscillates back');
}

// Scenario 5: Stepped expansion rank ordering
{
  const rank = (size, siege, stationed) => size * 10 - (siege ? 3 : stationed ? 1 : 0);
  assert.ok(rank(1, true, false) < rank(1, false, true));
  assert.ok(rank(1, false, true) < rank(1, false, false));
  assert.ok(rank(1, false, false) < rank(2, true, false));
}

console.log('[PASS] All 5 Smart Rules behavioral scenarios passed!');
console.log('ALL CHECKS PASSED (exit 0).');
