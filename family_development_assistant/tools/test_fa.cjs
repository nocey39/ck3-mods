// Automated Static Validator for family_development_assistant (v0.4.0)
const fs = require('fs');
const path = require('path');

const MOD_DIR = path.resolve(__dirname, '..');
const VANILLA_DIR = 'D:\\Steam\\steamapps\\common\\Crusader Kings III\\game';

let errors = 0;
function fail(msg) {
    console.error('[FAIL]', msg);
    errors++;
}
function ok(msg) {
    console.log('[OK]  ', msg);
}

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
        if (c === '"' && text[i - 1] !== '\\') {
            inStr = !inStr;
            out += c;
        } else if (c === '#' && !inStr) {
            while (i < text.length && text[i] !== '\n') i++;
            if (i < text.length) out += '\n';
        } else {
            out += c;
        }
    }
    return out;
}

// 1. Brace balance check
const scriptFiles = walk(MOD_DIR, ['.txt', '.gui', '.mod']);
for (const f of scriptFiles) {
    const txt = stripComments(fs.readFileSync(f, 'utf8'));
    let depth = 0;
    let inStr = false;
    for (let i = 0; i < txt.length; i++) {
        const c = txt[i];
        if (c === '"' && txt[i - 1] !== '\\') inStr = !inStr;
        if (inStr) continue;
        if (c === '{') depth++;
        else if (c === '}') depth--;
        if (depth < 0) {
            fail(`Negative brace depth in ${path.relative(MOD_DIR, f)}`);
            break;
        }
    }
    if (depth !== 0) fail(`Unbalanced braces (depth=${depth}) in ${path.relative(MOD_DIR, f)}`);
}
ok(`Checked brace balance across ${scriptFiles.length} files`);

// 2. Localization BOM + key parity
const ymlFiles = walk(path.join(MOD_DIR, 'localization'), ['.yml']);
const locMaps = {};
for (const f of ymlFiles) {
    const buf = fs.readFileSync(f);
    if (!(buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf)) {
        fail(`Missing UTF-8 BOM: ${path.relative(MOD_DIR, f)}`);
    }
    if (buf.length >= 6 && buf[3] === 0xef && buf[4] === 0xbb && buf[5] === 0xbf) {
        fail(`DOUBLE UTF-8 BOM detected: ${path.relative(MOD_DIR, f)}`);
    }
    const text = buf.slice(3).toString('utf8');
    const keys = new Set();
    for (const line of text.split(/\r?\n/)) {
        const m = line.match(/^\s+([A-Za-z0-9_.-]+):\d*\s+"(.*)"\s*$/);
        if (m) {
            if (keys.has(m[1])) fail(`Duplicate loc key ${m[1]} in ${path.relative(MOD_DIR, f)}`);
            keys.add(m[1]);
        }
    }
    locMaps[path.relative(MOD_DIR, f)] = keys;
}

const zhKeys = locMaps[path.join('localization', 'simp_chinese', 'fa_l_simp_chinese.yml')] || new Set();
const enKeys = locMaps[path.join('localization', 'english', 'fa_l_english.yml')] || new Set();
for (const k of zhKeys) if (!enKeys.has(k)) fail(`Missing EN key: ${k}`);
for (const k of enKeys) if (!zhKeys.has(k)) fail(`Missing ZH key: ${k}`);
ok(`Localization single-BOM & parity: ${zhKeys.size} zh / ${enKeys.size} en keys`);

// 3. Collect definitions across mod
const defs = {
    effect: new Set(),
    trigger: new Set(),
    value: new Set(),
    sgui: new Set(),
    on_action: new Set(),
    rule: new Set(),
    ruleOption: new Set(),
    ruleCategory: new Set(),
};

function collectTopLevel(dir, targetSet, kind) {
    for (const f of walk(dir, ['.txt'])) {
        const txt = stripComments(fs.readFileSync(f, 'utf8'));
        const re = /^([A-Za-z0-9_]+)\s*=\s*\{/gm;
        let m;
        while ((m = re.exec(txt))) {
            const name = m[1];
            if (name.startsWith('fa_') && targetSet.has(name)) {
                fail(`Duplicate ${kind} definition: ${name} in ${path.relative(MOD_DIR, f)}`);
            }
            targetSet.add(name);
        }
    }
}

collectTopLevel(path.join(MOD_DIR, 'common', 'scripted_effects'), defs.effect, 'scripted_effect');
collectTopLevel(path.join(MOD_DIR, 'common', 'scripted_triggers'), defs.trigger, 'scripted_trigger');
collectTopLevel(path.join(MOD_DIR, 'common', 'script_values'), defs.value, 'script_value');
collectTopLevel(path.join(MOD_DIR, 'common', 'scripted_guis'), defs.sgui, 'scripted_gui');
collectTopLevel(path.join(MOD_DIR, 'common', 'on_action'), defs.on_action, 'on_action');

// Game rules & options
for (const f of walk(path.join(MOD_DIR, 'common', 'game_rules'), ['.txt'])) {
    const txt = stripComments(fs.readFileSync(f, 'utf8'));
    const ruleRe = /^(fa_rule_[A-Za-z0-9_]+)\s*=\s*\{([\s\S]*?)^\}/gm;
    let m;
    while ((m = ruleRe.exec(txt))) {
        const ruleName = m[1];
        const body = m[2];
        defs.rule.add(ruleName);
        const catM = body.match(/categories\s*=\s*\{([^}]+)\}/);
        if (catM) {
            for (const c of catM[1].trim().split(/\s+/)) {
                if (c.startsWith('fa_')) defs.ruleCategory.add(c);
            }
        }
        const optRe = /^\s+(fa_rule_[A-Za-z0-9_]+)\s*=\s*\{/gm;
        let om;
        while ((om = optRe.exec(body))) {
            defs.ruleOption.add(om[1]);
        }
    }
}

// Verify all game rule loc keys exist
for (const c of defs.ruleCategory) {
    if (!zhKeys.has(`game_rule_category_${c}`)) fail(`Missing loc key: game_rule_category_${c}`);
}
for (const r of defs.rule) {
    if (!zhKeys.has(`rule_${r}`)) fail(`Missing loc key: rule_${r}`);
}
for (const o of defs.ruleOption) {
    if (!zhKeys.has(`setting_${o}`)) fail(`Missing loc key: setting_${o}`);
    if (!zhKeys.has(`setting_${o}_desc`)) fail(`Missing loc key: setting_${o}_desc`);
}
ok(`Game rules verified: ${defs.rule.size} rules / ${defs.ruleOption.size} options`);

// 4. Verify GUI references (ScriptedGui + loc keys)
const guiText = stripComments(fs.readFileSync(path.join(MOD_DIR, 'gui', 'fa_settings.gui'), 'utf8'));
for (const m of guiText.matchAll(/GetScriptedGui\('([^']+)'\)/g)) {
    if (!defs.sgui.has(m[1])) fail(`Unresolved ScriptedGui in GUI: ${m[1]}`);
}
for (const m of guiText.matchAll(/\b(?:text|tooltip)\s*=\s*"(fa_[A-Za-z0-9_]+)"/g)) {
    if (!zhKeys.has(m[1])) fail(`Missing GUI loc key: ${m[1]}`);
}
for (const m of guiText.matchAll(/'(fa_[A-Za-z0-9_]+)'/g)) {
    if (!m[1].endsWith('_gui') && !defs.sgui.has(m[1]) && !zhKeys.has(m[1])) {
        fail(`Missing quoted GUI loc key: ${m[1]}`);
    }
}
ok('GUI ScriptedGui & localization references verified');

// 5. Verify internal fa_* references & write-only variables
const allCommonFiles = walk(path.join(MOD_DIR, 'common'), ['.txt']).concat(walk(path.join(MOD_DIR, 'events'), ['.txt']));
const allAllText = allCommonFiles.map(f => ({ f, txt: stripComments(fs.readFileSync(f, 'utf8')) }));
const combinedLocText = ymlFiles.map(f => fs.readFileSync(f, 'utf8')).join('\n');

const writtenVars = new Set();
const readVars = new Set();

for (const { f, txt } of allAllText) {
    // Check internal effect/trigger/on_action calls
    for (const m of txt.matchAll(/\b(fa_[A-Za-z0-9_]+_effect)\s*=/g)) {
        if (!defs.effect.has(m[1])) fail(`Unresolved effect ${m[1]} in ${path.relative(MOD_DIR, f)}`);
    }
    for (const m of txt.matchAll(/\b(fa_[A-Za-z0-9_]+_trigger)\s*=/g)) {
        if (!defs.trigger.has(m[1])) fail(`Unresolved trigger ${m[1]} in ${path.relative(MOD_DIR, f)}`);
    }
    for (const m of txt.matchAll(/on_action\s*=\s*(fa_[A-Za-z0-9_]+)/g)) {
        if (!defs.on_action.has(m[1])) fail(`Unresolved on_action ${m[1]} in ${path.relative(MOD_DIR, f)}`);
    }
    for (const m of txt.matchAll(/has_game_rule\s*=\s*(fa_rule_[A-Za-z0-9_]+)/g)) {
        if (!defs.ruleOption.has(m[1])) fail(`Unresolved game_rule option ${m[1]} in ${path.relative(MOD_DIR, f)}`);
    }

    // Track variable writes
    for (const m of txt.matchAll(/(?:set_variable|change_variable)\s*=\s*\{\s*name\s*=\s*(fa_[A-Za-z0-9_]+)/g)) {
        writtenVars.add(m[1]);
    }
    for (const m of txt.matchAll(/set_variable\s*=\s*(fa_[A-Za-z0-9_]+)/g)) {
        writtenVars.add(m[1]);
    }
    // Track variable reads
    for (const m of txt.matchAll(/(?:has_variable\s*=\s*|var:)(fa_[A-Za-z0-9_]+)/g)) {
        readVars.add(m[1]);
    }
}
// Also track Var('fa_...') reads in GUI and localization
for (const m of (guiText + '\n' + combinedLocText).matchAll(/Var\('(fa_[A-Za-z0-9_]+)'\)/g)) {
    readVars.add(m[1]);
}

let writeOnly = 0;
for (const v of writtenVars) {
    if (!readVars.has(v)) {
        fail(`Write-only variable: ${v}`);
        writeOnly++;
    }
}
ok(`Variable audit: ${writtenVars.size} written vars, ${writeOnly} write-only`);

// 6. Verify traits & perks against vanilla CK3 1.21
if (fs.existsSync(VANILLA_DIR)) {
    const vanillaTraits = new Set();
    const traitTxt = stripComments(fs.readFileSync(path.join(VANILLA_DIR, 'common', 'traits', '00_traits.txt'), 'utf8'));
    for (const m of traitTxt.matchAll(/^([a-z0-9_]+)\s*=\s*\{/gm)) vanillaTraits.add(m[1]);
    for (const m of traitTxt.matchAll(/\b(?:group|group_equivalence)\s*=\s*([a-z0-9_]+)/g)) vanillaTraits.add(m[1]);

    const vanillaPerks = new Set();
    const perkDir = path.join(VANILLA_DIR, 'common', 'lifestyle_perks');
    for (const pf of fs.readdirSync(perkDir)) {
        if (!pf.endsWith('.txt')) continue;
        const ptxt = stripComments(fs.readFileSync(path.join(perkDir, pf), 'utf8'));
        for (const m of ptxt.matchAll(/^([a-z0-9_]+_perk)\s*=\s*\{/gm)) vanillaPerks.add(m[1]);
    }

    let traitChecks = 0;
    let perkChecks = 0;
    for (const { f, txt } of allAllText) {
        for (const m of txt.matchAll(/\b(?:has_trait|has_inactive_trait)\s*=\s*([a-z0-9_]+)/g)) {
            traitChecks++;
            if (!vanillaTraits.has(m[1])) fail(`Unknown vanilla trait '${m[1]}' in ${path.relative(MOD_DIR, f)}`);
        }
        for (const m of txt.matchAll(/\b(?:has_perk|add_perk|PERK)\s*=\s*([a-z0-9_]+_perk)/g)) {
            perkChecks++;
            if (!vanillaPerks.has(m[1])) fail(`Unknown vanilla perk '${m[1]}' in ${path.relative(MOD_DIR, f)}`);
        }
    }
    ok(`Vanilla cross-check: ${traitChecks} trait refs & ${perkChecks} perk refs verified against CK3 1.21`);
}

// 7. Cross-court 4-gen & Two-Stage Breeding regression guards
const effMarriage = stripComments(fs.readFileSync(path.join(MOD_DIR, 'common', 'scripted_effects', 'fa_marriage.txt'), 'utf8'));
const trgMarriage = stripComments(fs.readFileSync(path.join(MOD_DIR, 'common', 'scripted_triggers', 'fa_marriage.txt'), 'utf8'));
const valPairs = stripComments(fs.readFileSync(path.join(MOD_DIR, 'common', 'script_values', 'fa_genetic_pairs.txt'), 'utf8'));
const valMarriage = stripComments(fs.readFileSync(path.join(MOD_DIR, 'common', 'script_values', 'fa_marriage_values.txt'), 'utf8'));

const deadBridgeCount = (effMarriage.match(/even_if_dead\s*=\s*yes/g) || []).length;
if (deadBridgeCount < 3) fail(`Expected >=3 even_if_dead=yes for 4-gen scan, found ${deadBridgeCount}`);
if (!effMarriage.includes('fa_marriage_direct_line')) fail('Missing fa_marriage_direct_line list in fa_marriage effect');
if (!effMarriage.includes('fa_marriage_kin_pool') || !effMarriage.includes('remove_from_list = fa_marriage_kin_pool')) {
    fail('Missing Stage-1 fa_marriage_kin_pool fast-path or cleanup');
}
if (!effMarriage.includes('remove_from_list = fa_concubine_pool')) fail('Missing fa_concubine_pool cleanup');
if (!effMarriage.includes('max = 6')) fail('Expected monthly batch max = 6 in fa_marriage_check_effect');
if (/fa_pool_has_(?:int3|phy3|bea3|pure)\s+value\s*=\s*(?:yes|no)/.test(effMarriage)) {
    fail('fa_pool_has_* flags must use numeric 0/1 instead of yes/no');
}
if (!effMarriage.includes('name = fa_kin_score') || !effMarriage.includes('name = fa_ext_score')) {
    fail('Expected explicit fa_kin_score / fa_ext_score comparison');
}
if (!trgMarriage.includes('fa_marriage_age_ready_trigger')) fail('Missing fa_marriage_age_ready_trigger');
if (!trgMarriage.includes('fa_marriage_kin_candidate_trigger')) fail('Missing fa_marriage_kin_candidate_trigger');
if (!trgMarriage.includes('scope:fa_marriage_subject.matchmaker')) fail('Missing cross-court subject.matchmaker acceptance check');
if (trgMarriage.includes('fa_child_max_match_age') || valMarriage.includes('fa_child_max_match_age')) {
    fail('Obsolete age-0 fa_child_max_match_age still present');
}
if (!valPairs.includes('fa_genetic_reinforce_bonus')) fail('Missing fa_genetic_reinforce_bonus');
if (!valPairs.includes('fa_genetic_complement_bonus') || !valPairs.includes('any_consort')) {
    fail('Missing fa_genetic_complement_bonus / any_consort synergy');
}
if (!valPairs.includes('multiply = 2.6') || !valPairs.includes('add = 35')) {
    fail('Missing Mode-3 kin concentration (2.6) or dual pure-blooded lock (+35)');
}
ok('Cross-court 4-gen & Two-Stage Breeding regression guards passed');

if (errors > 0) {
    console.error(`\nFAILED with ${errors} error(s).`);
    process.exit(1);
}
console.log('\nALL CHECKS PASSED (exit 0).');
