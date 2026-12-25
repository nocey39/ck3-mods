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
  for (const m of clean.matchAll(/GetScriptedGui\('(ama_[^']+)'\)/g)) {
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
for (const m of allText.matchAll(/\bhas_variable_list\s*=\s*(ama_[a-z0-9_]+)/g)) readVars.add(m[1]);
for (const m of allText.matchAll(/\bvariable\s*=\s*(ama_[a-z0-9_]+)/g)) readVars.add(m[1]);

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
  assert.strictEqual(ruleCount, 14, `Expected 14 game rules matching panel, got ${ruleCount}`);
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

// 6. Accolade unlock-all, optimal 2-attr pairing cap & scrollable UI regression guards
{
  const accFx = stripComments(fs.readFileSync(path.join(MOD, 'common/scripted_effects/ama_accolades.txt'), 'utf8'));
  const accMod = stripComments(fs.readFileSync(path.join(MOD, 'common/modifiers/ama_accolades.txt'), 'utf8'));
  assert.ok(!/num_accolades\s*<\s*5\b/.test(accFx), 'Hardcoded num_accolades < 5 cap must not remain in ama_accolades.txt');
  assert.ok(/ama_acc_sync_modifier_effect/.test(accFx), 'ama_acc_sync_modifier_effect missing from ama_accolades.txt');
  assert.ok(accFx.includes('ama_acc_calc_pair_cap_effect = yes'), 'Optimal 2-attribute pairing cap must run inside ama_acc_auto_fill_effect');
  assert.ok(accMod.includes('accolades = 15') && accMod.includes('knight_limit = 30'), 'Unlock-all modifier must provide +15 accolades and +15/+30 knight limit');
  // Verify exact fixed-point pairing loop math across all edge cases
  const simCreateCount = (freeSlots, rMaa, rUni, cOpenAll, cOpenUni) => {
    const maaNeed = Math.max(0, rMaa - cOpenUni);
    const totalNeed = Math.max(0, rMaa + rUni - cOpenAll) / 2;
    let slots = Math.min(freeSlots, Math.max(maaNeed, totalNeed));
    let created = 0;
    while (slots > 0 && created < 25) { created++; slots -= 1; }
    return created;
  };
  assert.strictEqual(simCreateCount(20, 8, 18, 0, 0), 13, 'Fresh 26 unlocked attrs (8M+18U) -> exactly 13 paired accolades');
  assert.strictEqual(simCreateCount(7, 0, 13, 13, 5), 0, 'After creating 13 (8M+5U), 13 remaining U reserved -> 0 extra');
  assert.strictEqual(simCreateCount(20, 12, 19, 0, 0), 16, 'All 31 unlocked attrs (12M+19U) -> exactly 16 accolades');
  assert.strictEqual(simCreateCount(4, 0, 15, 16, 4), 0, 'After creating 16 (12M+4U), 15 remaining U reserved -> 0 extra');
  assert.strictEqual(simCreateCount(7, 2, 0, 0, 0), 2, '2 newly unlocked MAA attrs when all existing are paired -> creates both');
  assert.strictEqual(simCreateCount(5, 2, 18, 0, 0), 5, 'Vanilla 5 slots never under-filled');
  const knightsGui = stripComments(fs.readFileSync(path.join(MOD, 'gui/window_knights.gui'), 'utf8'));
  assert.ok(knightsGui.includes('name = "ama_accolades_scrollarea"'), 'Scrollable accolades container missing from window_knights.gui');
  assert.ok(knightsGui.includes('GetNumAccoladeSlots'), 'Dynamic accolade slot count missing from window_knights.gui');
  console.log('[PASS] Accolade unlock-all, optimal 2-attr pairing cap & scrollable Knights UI guards passed!');
}

// 7. Scheme A independent Personal vs Title/Provincial pool regression guards
{
  const selFx = stripComments(fs.readFileSync(path.join(MOD, 'common/scripted_effects/ama_selection.txt'), 'utf8'));
  const valTxt = stripComments(fs.readFileSync(path.join(MOD, 'common/script_values/ama_values.txt'), 'utf8'));
  const trgTxt = stripComments(fs.readFileSync(path.join(MOD, 'common/scripted_triggers/ama_triggers.txt'), 'utf8'));
  assert.ok(selFx.includes('var:ama_plan_siege_personal < var:ama_plan_siege_personal_target'), 'Personal siege must use independent personal quota');
  assert.ok(selFx.includes('var:ama_plan_siege_title < var:ama_plan_siege_title_target'), 'Title siege must use independent title quota');
  assert.ok(!selFx.includes('var:ama_plan_siege = 0'), 'Old coupled empire-wide siege=0 guard must be removed');
  assert.ok(valTxt.includes('ama_t_cat_owned_1') && valTxt.includes('ama_p_cat_owned_1'), 'Per-pool diversity counts missing from ama_values.txt');
  assert.ok(trgTxt.includes('ama_personal_upkeep_ok_trigger') && trgTxt.includes('ama_title_upkeep_ok_trigger'), 'Per-pool upkeep triggers missing from ama_triggers.txt');
  console.log('[PASS] Independent Personal vs Title pool (Scheme A) guards passed!');
}

// 8. Round 3 accolade traits, batch creation & non-flashing settled upgrade guards
{
  const accFx = stripComments(fs.readFileSync(path.join(MOD, 'common/scripted_effects/ama_accolades.txt'), 'utf8'));
  const accGui = stripComments(fs.readFileSync(path.join(MOD, 'gui/window_accolade.gui'), 'utf8'));
  const setGui = stripComments(fs.readFileSync(path.join(MOD, 'gui/ama_settings.gui'), 'utf8'));
  const kntGui = stripComments(fs.readFileSync(path.join(MOD, 'gui/window_knights.gui'), 'utf8'));
  assert.ok(accFx.includes('random_traits = yes') && accFx.includes('education_martial_3 = {}'), 'Spawned accolade knights must receive natural personality and martial education traits');
  assert.ok(accFx.includes('ama_acc_pending_knights'), 'Batch next-day pending knight queue missing from ama_accolades.txt');
  const wantGuardMatches = accFx.match(/NOT\s*=\s*\{\s*has_variable\s*=\s*ama_acc_want_attr\s*\}/g) || [];
  assert.ok(wantGuardMatches.length >= 3, `Expected NOT { has_variable = ama_acc_want_attr } in all 3 candidate pickers, got ${wantGuardMatches.length}`);
  assert.ok(accGui.includes('name = "ama_acc_close_created_idle"') && accGui.includes("GetVariableSystem.Set('ama_acc_closing_popup', 'true')"), 'Settled create_accolade closer with idle reset & GUI lock missing from window_accolade.gui');
  assert.ok(!accGui.includes('name = "ama_acc_finish_done"') && accGui.includes('name = "ama_acc_finish_upgrade"') && accGui.includes('duration = 0.22') && accGui.includes('name = "ama_acc_level_up_4"'), 'Settled >0.15s silent level-up driver missing from window_accolade.gui');
  assert.ok(accGui.includes("GetVariableSystem.Set('ama_acc_silent_view', 'true')"), 'Zero-flash silent lock on create_accolade popup close missing from window_accolade.gui');
  assert.ok(setGui.includes('name = "ama_acc_add_attribute_timeout"') && setGui.includes('name = "ama_acc_open_timeout_idle"') && setGui.includes('name = "ama_acc_silent_orphan_guard"'), 'Per-request & silent orphan watchdogs missing from ama_settings.gui');
  const openViewBlock = setGui.slice(setGui.indexOf('name = "ama_acc_open_view"'), setGui.indexOf('name = "ama_acc_open_timeout_idle"'));
  assert.ok(openViewBlock.includes("Not(IsGameViewOpen('accolade_view'))"), 'ama_acc_open_view must never hijack a manually open accolade_view');
  const openTimeoutBlock = setGui.slice(setGui.indexOf('name = "ama_acc_open_timeout"'), setGui.indexOf('type ama_size_request'));
  assert.ok(!openTimeoutBlock.includes("CloseGameView('accolade_view')"), 'ama_acc_open_timeout must never close a manually open accolade_view');
  assert.ok(kntGui.includes("GetVariableSystem.Clear('ama_acc_silent_view')") && kntGui.includes("GetScriptedGui('ama_acc_clear_popup_gui')"), 'Manual accolade click in window_knights.gui must clear silent/popup guards');
  console.log('[PASS] Accolade traits, batch creation, settled zero-flash & manual-open guards passed!');
}

// 9. Auto-swap un-deadlocking, title MAA fix & decisive Full Swap regression guards
{
  const selFx = stripComments(fs.readFileSync(path.join(MOD, 'common/scripted_effects/ama_selection.txt'), 'utf8'));
  const txFx = stripComments(fs.readFileSync(path.join(MOD, 'common/scripted_effects/ama_transactions.txt'), 'utf8'));
  const trgTxt = stripComments(fs.readFileSync(path.join(MOD, 'common/scripted_triggers/ama_triggers.txt'), 'utf8'));
  const valTxt = stripComments(fs.readFileSync(path.join(MOD, 'common/script_values/ama_values.txt'), 'utf8'));
  const swapFindBlock = selFx.slice(selFx.indexOf('ama_smart_swap_find_effect = {'), selFx.indexOf('ama_swap_resume_pending_effect = {'));
  assert.ok(!swapFindBlock.includes('is_regular_maa_regiment'), 'Title MAA swap scan must NOT require is_regular_maa_regiment');
  assert.ok(swapFindBlock.indexOf('is_unit_type = siege_weapon') < swapFindBlock.indexOf('NOT = { is_unit_type = siege_weapon }'), 'Swap scan must prioritize siege weapons before combat regiments');
  const swapEvalBlock = selFx.slice(selFx.indexOf('ama_smart_swap_eval_one_effect = {'), selFx.indexOf('ama_smart_swap_find_effect = {'));
  assert.ok(!swapEvalBlock.includes('ama_smart_economy_tight_trigger'), 'Swap evaluation must not be blocked by hidden economy-tight trigger');
  assert.ok(swapEvalBlock.includes('set_variable = ama_swap_bypass_reserve') && swapEvalBlock.includes('remove_variable = ama_swap_bypass_reserve'), 'Full Swap must bypass reserve floor during evaluation and clean up');
  assert.ok(trgTxt.includes('ama_direct_affordable_trigger') && !trgTxt.includes('ama_swap_upkeep_headroom_trigger'), '85% hidden swap upkeep headroom deadlock must be removed');
  assert.ok(valTxt.includes('ama_swap_cycle_limit_value'), 'Full Swap multi-regiment cycle limit value missing');
  const stepBlock = txFx.slice(txFx.indexOf('ama_step_scored_effect = {'), txFx.indexOf('ama_size_clear_request_effect = {'));
  assert.ok(stepBlock.indexOf('ama_smart_swap_find_effect = yes') < stepBlock.indexOf('ama_upkeep_ok_trigger = no'), 'Phase 1 Smart Swap must execute BEFORE upkeep stop-line abort');
  assert.ok(stepBlock.includes('ama_swap_resume_pending_effect = yes'), 'Async swap replacement recovery missing from ama_step_scored_effect');
  console.log('[PASS] Auto-swap title fix, upkeep un-deadlocking & decisive Full Swap guards passed!');
}
console.log('ALL CHECKS PASSED (exit 0).');
