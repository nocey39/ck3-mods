'use strict';
/**
 * Auto-generates `common/scripted_triggers/ama_generated_title_maa_rules.txt`
 * directly from CK3 vanilla `common/subject_contracts/` definitions.
 *
 * Scans:
 *   - `common/subject_contracts/groups/*.txt`    -> maps each contract -> subject contract group(s)
 *   - `common/subject_contracts/contracts/*.txt` -> extracts `is_shown` and every obligation level's
 *     exact 0-based index with `enable_title_maa = yes` / `enable_title_maa = no`.
 *
 * Usage:
 *   node army_auto/tools/gen_title_maa_rules.cjs [path/to/CK3/game]
 */
const fs = require('fs');
const path = require('path');

const GAME_DIR = process.argv[2] || 'D:\\steam\\steamapps\\common\\Crusader Kings III\\game';
const GROUPS_DIR = path.join(GAME_DIR, 'common', 'subject_contracts', 'groups');
const CONTRACTS_DIR = path.join(GAME_DIR, 'common', 'subject_contracts', 'contracts');
const OUT_FILE = path.resolve(__dirname, '..', 'common', 'scripted_triggers', 'ama_generated_title_maa_rules.txt');

function stripComment(line) {
  let inStr = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') inStr = !inStr;
    else if (ch === '#' && !inStr) return line.slice(0, i);
  }
  return line;
}

function readCleanText(filePath) {
  let txt = fs.readFileSync(filePath, 'utf8');
  if (txt.charCodeAt(0) === 0xfeff) txt = txt.slice(1);
  return txt;
}

// 1. Parse contract groups -> contractToGroups: Map<contractName, Set<groupName>>
function parseContractGroups() {
  const contractToGroups = new Map();
  const files = fs.readdirSync(GROUPS_DIR).filter((f) => f.endsWith('.txt')).sort();
  for (const file of files) {
    const lines = readCleanText(path.join(GROUPS_DIR, file)).split(/\r?\n/);
    let depth = 0;
    let groupName = null;
    let inContracts = false;
    let contractsDepth = -1;
    for (const raw of lines) {
      const line = stripComment(raw);
      if (depth === 0) {
        const m = line.match(/^\s*([a-zA-Z0-9_]+)\s*=\s*\{/);
        if (m) groupName = m[1];
      } else if (depth === 1 && groupName && /^\s*contracts\s*=\s*\{/.test(line)) {
        inContracts = true;
        contractsDepth = depth;
      } else if (inContracts && depth === contractsDepth + 1) {
        for (const tok of line.trim().split(/\s+/)) {
          if (/^[a-zA-Z0-9_]+$/.test(tok)) {
            if (!contractToGroups.has(tok)) contractToGroups.set(tok, new Set());
            contractToGroups.get(tok).add(groupName);
          }
        }
      }
      for (const ch of line) {
        if (ch === '{') depth++;
        else if (ch === '}') {
          depth--;
          if (inContracts && depth === contractsDepth) inContracts = false;
          if (depth === 0) groupName = null;
        }
      }
    }
  }
  return contractToGroups;
}

// 2. Parse contracts -> array of { name, groups, isShownLines, enableYes: [{idx, name}], enableNo: [{idx, name}] }
function parseContracts(contractToGroups) {
  const results = [];
  const files = fs.readdirSync(CONTRACTS_DIR).filter((f) => f.endsWith('.txt')).sort();
  for (const file of files) {
    const lines = readCleanText(path.join(CONTRACTS_DIR, file)).split(/\r?\n/);
    let depth = 0;
    let cur = null;
    let inShown = false;
    let shownDepth = -1;
    let shownRaw = [];
    let inOblLevels = false;
    let oblDepth = -1;
    let levelIdx = 0;
    let curLevel = null;

    for (const raw of lines) {
      const line = stripComment(raw);
      if (depth === 0) {
        const m = line.match(/^\s*([a-zA-Z0-9_]+)\s*=\s*\{/);
        if (m) {
          cur = {
            name: m[1],
            file,
            groups: [...(contractToGroups.get(m[1]) || [])].sort(),
            isShownLines: [],
            enableYes: [],
            enableNo: [],
          };
        }
      } else if (cur && depth === 1) {
        if (/^\s*is_shown\s*=\s*\{/.test(line)) {
          inShown = true;
          shownDepth = depth;
          shownRaw = [];
        } else if (/^\s*obligation_levels\s*=\s*\{/.test(line)) {
          inOblLevels = true;
          oblDepth = depth;
          levelIdx = 0;
        }
      } else if (cur && inOblLevels && depth === oblDepth + 1) {
        const m = line.match(/^\s*([a-zA-Z0-9_]+)\s*=\s*\{/);
        if (m) {
          curLevel = { idx: levelIdx++, name: m[1], enable: null };
        }
      } else if (cur && curLevel && depth === oblDepth + 2) {
        const em = line.match(/^\s*enable_title_maa\s*=\s*(yes|no)\b/);
        if (em) curLevel.enable = em[1];
      }

      if (inShown) shownRaw.push(line);

      for (const ch of line) {
        if (ch === '{') depth++;
        else if (ch === '}') {
          depth--;
          if (inShown && depth === shownDepth) {
            cur.isShownLines = extractBlockBody(shownRaw);
            inShown = false;
          }
          if (inOblLevels && curLevel && depth === oblDepth + 1) {
            if (curLevel.enable === 'yes') cur.enableYes.push(curLevel);
            else if (curLevel.enable === 'no') cur.enableNo.push(curLevel);
            curLevel = null;
          }
          if (inOblLevels && depth === oblDepth) {
            inOblLevels = false;
          }
          if (depth === 0 && cur) {
            if (cur.enableYes.length > 0 || cur.enableNo.length > 0) {
              results.push(cur);
            }
            cur = null;
          }
        }
      }
    }
  }
  return results;
}

function extractBlockBody(rawLines) {
  // Strip outer `is_shown = {` and closing `}` while preserving relative indentation.
  const joined = rawLines.join('\n');
  const openIdx = joined.indexOf('{');
  const closeIdx = joined.lastIndexOf('}');
  if (openIdx < 0 || closeIdx <= openIdx) return [];
  const inner = joined.slice(openIdx + 1, closeIdx).split('\n');
  const nonEmpty = inner.filter((l) => l.trim().length > 0);
  if (nonEmpty.length === 0) return [];
  const expanded = nonEmpty.map((l) => l.replace(/\t/g, '    '));
  const minIndent = Math.min(...expanded.map((l) => l.match(/^ */)[0].length));
  return expanded.map((l) => l.slice(minIndent).trimEnd());
}

function formatClause(contract, levels, indent) {
  const out = [];
  out.push(`${indent}AND = {`);
  const ind = indent + '    ';
  if (contract.groups.length === 1) {
    out.push(`${ind}has_subject_contract_group = ${contract.groups[0]}`);
  } else if (contract.groups.length > 1) {
    out.push(`${ind}OR = {`);
    for (const g of contract.groups) out.push(`${ind}    has_subject_contract_group = ${g}`);
    out.push(`${ind}}`);
  }
  for (const l of contract.isShownLines) {
    out.push(`${ind}${l}`);
  }
  if (levels.length === 1) {
    out.push(`${ind}vassal_contract_obligation_level:${contract.name} = ${levels[0].idx} # ${levels[0].name}`);
  } else {
    out.push(`${ind}OR = {`);
    for (const lv of levels) {
      out.push(`${ind}    vassal_contract_obligation_level:${contract.name} = ${lv.idx} # ${lv.name}`);
    }
    out.push(`${ind}}`);
  }
  out.push(`${indent}}`);
  return out;
}

function buildTrigger(name, contracts, mode, extraGuardLines) {
  const active = contracts.filter((c) => (mode === 'yes' ? c.enableYes : c.enableNo).length > 0);
  const out = [];
  out.push(`${name} = {`);
  if (active.length === 0) {
    out.push('    always = no');
    out.push('}');
    return out;
  }
  out.push('    is_independent_ruler = no');
  out.push('    exists = liege');
  for (const g of extraGuardLines) out.push(`    ${g}`);

  const shownBlob = active.map((c) => c.isShownLines.join('\n')).join('\n');
  if (/\bscope:subject\b/.test(shownBlob)) {
    out.push('    save_temporary_scope_as = subject');
  }
  if (/\bscope:liege\b/.test(shownBlob)) {
    out.push('    liege = { save_temporary_scope_as = liege }');
  }

  if (active.length === 1) {
    const c = active[0];
    const levels = mode === 'yes' ? c.enableYes : c.enableNo;
    // Inline single clause cleanly without redundant outer OR
    const clause = formatClause(c, levels, '    ');
    // Unwrap outer AND = { ... } since trigger root is already implicit AND
    out.push(...clause.slice(1, -1).map((l) => l.slice(4)));
  } else {
    out.push('    OR = {');
    for (const c of active) {
      const levels = mode === 'yes' ? c.enableYes : c.enableNo;
      out.push(...formatClause(c, levels, '        '));
    }
    out.push('    }');
  }
  out.push('}');
  return out;
}

const contractToGroups = parseContractGroups();
const contracts = parseContracts(contractToGroups);

const lines = [
  '# ==============================================================================',
  '# AUTO-GENERATED from CK3 common/subject_contracts/ by tools/gen_title_maa_rules.cjs',
  '# DO NOT HAND-EDIT. Re-run `node army_auto/tools/gen_title_maa_rules.cjs` after game updates.',
  '# ==============================================================================',
  '',
  '# Character scope: YES if any active, shown subject contract level sets `enable_title_maa = yes`.',
  ...buildTrigger('ama_gen_contract_enables_title_maa_trigger', contracts, 'yes', []),
  '',
  '# Character scope: YES if any active, shown subject contract level sets `enable_title_maa = no`',
  '# and no active, shown level overrides it with `enable_title_maa = yes`.',
  ...buildTrigger('ama_gen_contract_disables_title_maa_trigger', contracts, 'no', [
    'ama_gen_contract_enables_title_maa_trigger = no',
  ]),
  '',
];

const content = '\ufeff' + lines.join('\r\n');
fs.writeFileSync(OUT_FILE, content, 'utf8');

console.log(`Generated ${path.relative(process.cwd(), OUT_FILE)} from ${contracts.length} vanilla contracts:`);
for (const c of contracts) {
  console.log(
    `  - ${c.name} (groups: ${c.groups.join(', ')}) | yes=[${c.enableYes.map((x) => `${x.idx}:${x.name}`).join(', ')}] | no=[${c.enableNo.map((x) => `${x.idx}:${x.name}`).join(', ')}]`
  );
}
