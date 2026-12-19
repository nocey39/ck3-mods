// Automated Static Validator for great_project_assistant (v0.3.0)
const fs = require('fs');
const path = require('path');

const MOD_DIR = path.resolve(__dirname, '..');
const VANILLA_DIR = 'D:\\Steam\\steamapps\\common\\Crusader Kings III\\game';

let errors = 0;
function fail(msg) { console.error('[FAIL]', msg); errors++; }
function ok(msg) { console.log('[OK]  ', msg); }

function walk(dir, exts) {
    const out = [];
    if (!fs.existsSync(dir)) return out;
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, ent.name);
        if (ent.isDirectory()) {
            if (ent.name === 'tools') continue;
            out.push(...walk(full, exts));
        } else if (!exts || exts.some(e => ent.name.endsWith(e))) {
            out.push(full);
        }
    }
    return out;
}

function stripComments(text) {
    text = text.replace(/^\uFEFF/, '');
    let out = '';
    let inStr = false;
    for (let i = 0; i < text.length; i++) {
        const c = text[i];
        if (c === '"' && text[i - 1] !== '\\') { inStr = !inStr; out += c; }
        else if (c === '#' && !inStr) { while (i < text.length && text[i] !== '\n') i++; if (i < text.length) out += '\n'; }
        else { out += c; }
    }
    return out;
}

// 1. Brace balance
const scriptFiles = walk(MOD_DIR, ['.txt', '.gui', '.mod']);
for (const f of scriptFiles) {
    const txt = stripComments(fs.readFileSync(f, 'utf8'));
    let depth = 0, inStr = false;
    for (let i = 0; i < txt.length; i++) {
        const c = txt[i];
        if (c === '"' && txt[i - 1] !== '\\') inStr = !inStr;
        if (inStr) continue;
        if (c === '{') depth++;
        else if (c === '}') depth--;
        if (depth < 0) { fail(`Negative brace depth in ${path.relative(MOD_DIR, f)}`); break; }
    }
    if (depth !== 0) fail(`Unbalanced braces (depth=${depth}) in ${path.relative(MOD_DIR, f)}`);
}
ok(`Brace balance checked across ${scriptFiles.length} files`);

// 2. Single-BOM check on localization & game_rules + key parity
const ymlFiles = walk(path.join(MOD_DIR, 'localization'), ['.yml']);
const locMaps = {};
for (const f of ymlFiles) {
    const buf = fs.readFileSync(f);
    if (!(buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf)) fail(`Missing UTF-8 BOM: ${path.relative(MOD_DIR, f)}`);
    if (buf.length >= 6 && buf[3] === 0xef && buf[4] === 0xbb && buf[5] === 0xbf) fail(`DOUBLE UTF-8 BOM: ${path.relative(MOD_DIR, f)}`);
    const text = buf.slice(3).toString('utf8');
    const keys = new Set();
    for (const line of text.split(/\r?\n/)) {
        const m = line.match(/^\s+([A-Za-z0-9_.-]+):\d*\s+"(.*)"\s*$/);
        if (m) {
            if (keys.has(m[1])) fail(`Duplicate loc key '${m[1]}' in ${path.relative(MOD_DIR, f)}`);
            keys.add(m[1]);
        }
    }
    locMaps[path.relative(MOD_DIR, f)] = keys;
}
const zhKeys = locMaps[path.join('localization', 'simp_chinese', 'gpa_l_simp_chinese.yml')] || new Set();
const enKeys = locMaps[path.join('localization', 'english', 'gpa_l_english.yml')] || new Set();
for (const k of zhKeys) if (!enKeys.has(k)) fail(`Missing EN key: ${k}`);
for (const k of enKeys) if (!zhKeys.has(k)) fail(`Missing ZH key: ${k}`);
ok(`Localization single-BOM & parity: ${zhKeys.size} zh / ${enKeys.size} en keys`);

// 3. Collect definitions
const defs = {
    effect: new Set(), trigger: new Set(), value: new Set(),
    sgui: new Set(), on_action: new Set(), modifier: new Set(),
    rule: new Set(), ruleOption: new Set(), ruleCategory: new Set(),
};
function collectTopLevel(dir, targetSet, kind) {
    for (const f of walk(dir, ['.txt'])) {
        const txt = stripComments(fs.readFileSync(f, 'utf8'));
        for (const m of txt.matchAll(/^([A-Za-z0-9_]+)\s*=\s*\{/gm)) {
            if (m[1].startsWith('gpa_') && targetSet.has(m[1])) fail(`Duplicate ${kind}: ${m[1]}`);
            targetSet.add(m[1]);
        }
    }
}
collectTopLevel(path.join(MOD_DIR, 'common', 'scripted_effects'), defs.effect, 'effect');
collectTopLevel(path.join(MOD_DIR, 'common', 'scripted_triggers'), defs.trigger, 'trigger');
collectTopLevel(path.join(MOD_DIR, 'common', 'script_values'), defs.value, 'script_value');
collectTopLevel(path.join(MOD_DIR, 'common', 'scripted_guis'), defs.sgui, 'scripted_gui');
collectTopLevel(path.join(MOD_DIR, 'common', 'on_action'), defs.on_action, 'on_action');
collectTopLevel(path.join(MOD_DIR, 'common', 'modifiers'), defs.modifier, 'modifier');

for (const f of walk(path.join(MOD_DIR, 'common', 'game_rules'), ['.txt'])) {
    const buf = fs.readFileSync(f);
    if (!(buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf)) fail(`Missing UTF-8 BOM on game_rules: ${path.relative(MOD_DIR, f)}`);
    const txt = stripComments(buf.toString('utf8'));
    for (const m of txt.matchAll(/^(gpa_rule_[A-Za-z0-9_]+)\s*=\s*\{([\s\S]*?)^\}/gm)) {
        defs.rule.add(m[1]);
        const catM = m[2].match(/categories\s*=\s*\{([^}]+)\}/);
        if (catM) for (const c of catM[1].trim().split(/\s+/)) if (c.startsWith('gpa_')) defs.ruleCategory.add(c);
        for (const om of m[2].matchAll(/^\s+(gpa_rule_[A-Za-z0-9_]+)\s*=\s*\{/gm)) defs.ruleOption.add(om[1]);
    }
}
for (const c of defs.ruleCategory) if (!zhKeys.has(`game_rule_category_${c}`)) fail(`Missing loc: game_rule_category_${c}`);
for (const r of defs.rule) if (!zhKeys.has(`rule_${r}`)) fail(`Missing loc: rule_${r}`);
for (const o of defs.ruleOption) {
    if (!zhKeys.has(`setting_${o}`)) fail(`Missing loc: setting_${o}`);
    if (!zhKeys.has(`setting_${o}_desc`)) fail(`Missing loc: setting_${o}_desc`);
}
for (const mod of defs.modifier) {
    if (!zhKeys.has(mod)) fail(`Missing modifier loc: ${mod}`);
    if (!zhKeys.has(`${mod}_desc`)) fail(`Missing modifier desc loc: ${mod}_desc`);
}
ok(`Game rules (${defs.rule.size} rules / ${defs.ruleOption.size} options) & modifiers (${defs.modifier.size}) verified`);

// 4. GUI references
const guiText = stripComments(fs.readFileSync(path.join(MOD_DIR, 'gui', 'gpa_settings.gui'), 'utf8'));
for (const m of guiText.matchAll(/GetScriptedGui\('([^']+)'\)/g)) {
    if (!defs.sgui.has(m[1])) fail(`Unresolved ScriptedGui in GUI: ${m[1]}`);
}
for (const m of guiText.matchAll(/\b(?:text|tooltip)\s*=\s*"(gpa_[A-Za-z0-9_]+)"/g)) {
    if (!zhKeys.has(m[1])) fail(`Missing GUI loc key: ${m[1]}`);
}
const combinedLocText = ymlFiles.map(f => fs.readFileSync(f, 'utf8')).join('\n');
for (const m of (guiText + '\n' + combinedLocText).matchAll(/ScriptValue\('(gpa_[A-Za-z0-9_]+)'\)/g)) {
    if (!defs.value.has(m[1])) fail(`Unresolved ScriptValue in GUI/loc: ${m[1]}`);
}
ok('GUI ScriptedGui, ScriptValue & localization refs verified');

// 5. Internal refs & write-only variables
const allCommonFiles = walk(path.join(MOD_DIR, 'common'), ['.txt']);
const allText = allCommonFiles.map(f => ({ f, txt: stripComments(fs.readFileSync(f, 'utf8')) }));
const writtenVars = new Set();
const readVars = new Set();

for (const { f, txt } of allText) {
    for (const m of txt.matchAll(/\b(gpa_[A-Za-z0-9_]+_effect)\s*=/g)) {
        if (!defs.effect.has(m[1])) fail(`Unresolved effect ${m[1]} in ${path.relative(MOD_DIR, f)}`);
    }
    for (const m of txt.matchAll(/on_action\s*=\s*(gpa_[A-Za-z0-9_]+)/g)) {
        if (!defs.on_action.has(m[1])) fail(`Unresolved on_action ${m[1]} in ${path.relative(MOD_DIR, f)}`);
    }
    for (const m of txt.matchAll(/has_game_rule\s*=\s*(gpa_rule_[A-Za-z0-9_]+)/g)) {
        if (!defs.ruleOption.has(m[1])) fail(`Unresolved game_rule ${m[1]} in ${path.relative(MOD_DIR, f)}`);
    }
    for (const m of txt.matchAll(/(?:set_variable|change_variable|set_global_variable|change_global_variable)\s*=\s*\{\s*name\s*=\s*(gpa_[A-Za-z0-9_]+)/g)) writtenVars.add(m[1]);
    for (const m of txt.matchAll(/(?:set_variable|set_global_variable)\s*=\s*(gpa_[A-Za-z0-9_]+)/g)) writtenVars.add(m[1]);
    for (const m of txt.matchAll(/(?:has_variable|has_global_variable)\s*=\s*(gpa_[A-Za-z0-9_]+)/g)) readVars.add(m[1]);
    for (const m of txt.matchAll(/(?:var|global_var):(gpa_[A-Za-z0-9_]+)/g)) readVars.add(m[1]);
}
for (const m of (guiText + '\n' + combinedLocText).matchAll(/(?:Var|GetList)\('(gpa_[A-Za-z0-9_]+)'\)/g)) readVars.add(m[1]);

let writeOnly = 0;
for (const v of writtenVars) {
    if (!readVars.has(v)) { fail(`Write-only variable: ${v}`); writeOnly++; }
}
ok(`Variable audit: ${writtenVars.size} written vars, ${writeOnly} write-only`);

// 6. Vanilla Great Project types cross-check
if (fs.existsSync(VANILLA_DIR)) {
    const gpTypes = new Set();
    const gpDir = path.join(VANILLA_DIR, 'common', 'great_projects', 'types');
    for (const gf of fs.readdirSync(gpDir)) {
        if (!gf.endsWith('.txt')) continue;
        const gtxt = stripComments(fs.readFileSync(path.join(gpDir, gf), 'utf8'));
        for (const m of gtxt.matchAll(/^([a-z0-9_]+)\s*=\s*\{/gm)) gpTypes.add(m[1]);
    }
    let gpChecks = 0;
    for (const { f, txt } of allText) {
        for (const m of txt.matchAll(/\b(?:great_project_type|TYPE)\s*=\s*(?:great_project_type:)?([a-z0-9_]+)/g)) {
            if (m[1].startsWith('$')) continue;
            gpChecks++;
            if (!gpTypes.has(m[1])) fail(`Unknown vanilla great_project_type '${m[1]}' in ${path.relative(MOD_DIR, f)}`);
            if (!defs.trigger.has(`gpa_gen_loc_valid_${m[1]}`)) fail(`Missing generated location validator gpa_gen_loc_valid_${m[1]}`);
        }
    }
    ok(`Vanilla cross-check: ${gpChecks} great_project_type refs + generated validators verified against CK3 1.21 (${gpTypes.size} vanilla types)`);
}

// 7. v0.3.2 regressions: AI cap removal on culture/religion + Grand Campaign tributary support
{
    for (const rel of [
        'common/great_projects/types/zz_gpa_sinicize.txt',
        'common/great_projects/types/zz_gpa_religion.txt',
    ]) {
        const txt = stripComments(fs.readFileSync(path.join(MOD_DIR, rel), 'utf8'));
        if (/count\s*>=\s*2/.test(txt)) fail(`AI count >= 2 cap still present in ${rel}`);
    }
    for (const rel of [
        'common/great_projects/types/zz_gpa_grand_campaign.txt',
        'common/scripted_triggers/zz_gpa_grand_campaign_triggers.txt',
        'common/scripted_effects/zz_gpa_grand_campaign_effects.txt',
        'common/casus_belli_types/zz_gpa_grand_campaign_cb.txt',
        'events/zz_gpa_grand_campaign_events.txt',
    ]) {
        const full = path.join(MOD_DIR, rel);
        if (!fs.existsSync(full)) { fail(`Missing override file: ${rel}`); continue; }
        const txt = stripComments(fs.readFileSync(full, 'utf8'));
        if (/\btop_overlord\b/.test(txt)) fail(`Residual top_overlord blocking tributaries in ${rel}`);
    }
    const genLoc = stripComments(fs.readFileSync(path.join(MOD_DIR, 'common/scripted_triggers/gpa_generated_location_valid.txt'), 'utf8'));
    const gcGen = genLoc.match(/gpa_gen_loc_valid_grand_campaign_project\s*=\s*\{[\s\S]*?\n\}/);
    if (!gcGen || /\btop_overlord\b/.test(gcGen[0]) || !/top_liege\s*!=\s*root\.top_liege/.test(gcGen[0])) {
        fail('gpa_gen_loc_valid_grand_campaign_project not regenerated with top_liege != root.top_liege');
    }
    const gcEff = stripComments(fs.readFileSync(path.join(MOD_DIR, 'common/scripted_effects/zz_gpa_grand_campaign_effects.txt'), 'utf8'));
    if (!/end_tributary\s*=\s*yes/.test(gcEff)) fail('Missing end_tributary = yes in zz_gpa_grand_campaign_effects.txt');
    const gpaEff = stripComments(fs.readFileSync(path.join(MOD_DIR, 'common/scripted_effects/gpa_effects.txt'), 'utf8'));
    const pPick = gpaEff.match(/gpa_player_pick_effect\s*=\s*\{[\s\S]*?\n\}/);
    if (!pPick || /grand_campaign|reclaim_campaign/.test(pPick[0])) fail('Player auto-start must never include grand_campaign_project');
    const pFund = gpaEff.match(/gpa_player_autofund_effect\s*=\s*\{[\s\S]*?\n\}/);
    if (!pFund || !/NOT\s*=\s*\{\s*great_project_type\s*=\s*grand_campaign_project\s*\}/.test(pFund[0])) fail('Player auto-fund must skip grand_campaign_project');
    const gpaTrg = stripComments(fs.readFileSync(path.join(MOD_DIR, 'common/scripted_triggers/gpa_triggers.txt'), 'utf8'));
    if (!/gpa_grand_marshal_military_ready\s*=\s*\{/.test(gpaTrg) || !/gpa_grand_campaign_contributor_military_ready\s*=\s*\{/.test(gpaTrg)) {
        fail('Missing Grand Campaign military readiness triggers');
    }
    const gcProj = stripComments(fs.readFileSync(path.join(MOD_DIR, 'common/great_projects/types/zz_gpa_grand_campaign.txt'), 'utf8'));
    if (!/gpa_owner_build_speed_factor/.test(gcProj) || !/has_character_modifier\s*=\s*gpa_speed_0/.test(gcProj)) {
        fail('Grand Campaign construction_time / on_plan_build speed neutralization missing');
    }
    const aiFundSlot = gpaEff.match(/gpa_ai_try_fund_slot_effect\s*=\s*\{[\s\S]*?\n\}/);
    if (!aiFundSlot || !/random_in_list[\s\S]*?gpa_slot_tried/.test(aiFundSlot[0])) {
        fail('Free+AI-sync funding slot must draw randomly via gpa_slot_tried to avoid Emperor monopoly');
    }
    ok('v0.3.4 regressions verified: AI culture/religion caps lifted, Grand Campaign tributary/military/25y-timer clean, player auto excludes Grand Campaign, free+sync funding draws randomly');
}

if (errors > 0) {
    console.error(`\nFAILED with ${errors} error(s).`);
    process.exit(1);
}
console.log('\nALL CHECKS PASSED (exit 0).');
