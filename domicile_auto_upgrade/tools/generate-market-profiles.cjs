// First-principles slim generator for CK3 1.21 land market & economy profiles (v0.17.0).
// - Market profiles: stateless live market checks (inputs, direct food, 2-hop food precursors, local shortages).
//   No virtual futures ledger, no per-item variable maps, no settling freezes.
// - Economy profiles: compact core 1.21 metrics (tax, supply_tax, tax_mult, control, opinion,
//   growth, prosperity, conditional prosperity, slots, days, and Lv1 max_core ceiling).
const key = (s) => /^[\w.-]+$/.test(s ?? '');
const get = (entries, field) => entries.find(([name]) => name === field)?.[1];
const sorts = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const stores = new Set(['trade_good', 'trade_good_category', 'amount', 'modifiers',
  'can_be_filled_multiple_times', 'skip_internal_fullfilment', 'skip_internal_fulfillment']);

function contains(entries, field) {
  return entries.some(([name, value]) => name === field || (Array.isArray(value) && contains(value, field)));
}

function amount(raw, constants, named) {
  const visited = new Set();
  while (typeof raw === 'string' && raw.startsWith('@') && !visited.has(raw)) {
    visited.add(raw);
    raw = constants.get(raw);
  }
  if (typeof raw !== 'string') return undefined;
  if (/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(raw)) return raw.replace(/^\+/, '');
  if (key(raw) && named.has(raw)) return raw;
  return undefined;
}

function guard(name, value) {
  if (!key(value)) return undefined;
  const terms = {
    culture_parameter: `county.culture = { has_cultural_parameter = ${value} }`,
    not_culture_parameter: `county.culture = { NOT = { has_cultural_parameter = ${value} } }`,
    rite_parameter: `county.rite = { rite_has_parameter = ${value} }`,
    not_rite_parameter: `county.rite = { NOT = { rite_has_parameter = ${value} } }`,
    government_flag: `scope:holder = { government_has_flag = ${value} }`,
    situation_parameter: `county = { has_situation_top_phase_parameter = ${value} }`,
    dynasty_perk: `scope:holder.dynasty = { has_dynasty_perk = ${value} }`,
    province_size: `province_size_level = ${value}`,
    terrain: `terrain = ${value}`,
    is_coastal: `is_coastal = ${value}`,
    is_riverside: `is_riverside_province = ${value}`,
    potential_trade_good: `county = { has_potential_for_trade_good = trade_good_type:${value} }`,
  };
  return terms[name];
}

function difference(current = [], previous = [], clamp = false) {
  const weights = new Map();
  for (const [list, sign] of [[current, 1], [previous, -1]]) {
    for (const term of list) {
      const serialized = JSON.stringify(term);
      weights.set(serialized, (weights.get(serialized) ?? 0) + sign);
    }
  }
  const lines = [];
  for (const [serialized, weight] of weights) {
    if (!weight) continue;
    const { size, times, test, mult } = JSON.parse(serialized);
    const count = Math.abs(weight);
    const parts = [`value = ${size}`];
    if (times !== undefined && times !== '1') parts.push(`multiply = ${times}`);
    if (mult !== undefined && mult !== 1) {
      const mStr = String(Number(Number(mult).toFixed(4)));
      if (mStr !== '1') parts.push(`multiply = ${mStr}`);
    }
    if (count !== 1) parts.push(`multiply = ${count}`);
    const value = parts.length === 1 ? size : `{ ${parts.join(' ')} }`;
    const line = `${weight > 0 ? 'add' : 'subtract'} = ${value}`;
    lines.push(test ? `if = { limit = { ${test} } ${line} }` : line);
  }
  return lines.length ? `{ value = 0 ${lines.join(' ')}${clamp ? ' min = 0' : ''} }` : '0';
}

function collectHoldingPrimaryChain(holdings, districts, definitions) {
  const set = new Set();
  for (const { data } of holdings.values()) {
    if (!Array.isArray(data)) continue;
    const district = districts.get(get(data, 'primary_district'))?.data;
    let cur = Array.isArray(district) ? get(district, 'primary_building') : undefined;
    while (cur && definitions.has(cur) && !set.has(cur)) {
      set.add(cur);
      const next = get(definitions.get(cur).data ?? [], 'next_building');
      cur = key(next) ? next : undefined;
    }
  }
  return set;
}

function generateMarkets(layers, named, destination, readDatabase) {
  const definitions = readDatabase(layers, 'common/buildings');
  const goods = readDatabase(layers, 'common/trade/trade_good_types');
  const categories = readDatabase(layers, 'common/trade/trade_good_categories');
  const districts = readDatabase(layers, 'common/districts');
  const holdings = readDatabase(layers, 'common/holdings');
  const holdingPrimaryChain = collectHoldingPrimaryChain(holdings, districts, definitions);
  const manualStarters = new Set([...districts.values()]
    .filter(({ data }) => get(data, 'type') === 'duchy_capital')
    .map(({ data }) => get(data, 'primary_building')));
  const resources = new Set([...goods.keys(), ...categories.keys()]);
  const foodGoods = new Set((get(categories.get('trade_category_food')?.data ?? [], 'trade_goods') ?? [])
    .map(([, good]) => good).filter(good => goods.has(good)));
  const foodNeeds = new Set(foodGoods);
  const group = new Map();
  for (const [category, { data }] of categories) {
    if (get(data, 'need') !== 'yes') continue;
    const members = (get(data, 'trade_goods') ?? []).map(([, good]) => good).filter(good => goods.has(good));
    for (const good of members) group.set(good, category);
    if (members.length && members.every(good => foodGoods.has(good))) foodNeeds.add(category);
  }

  // Pass 1: discover dietary food staples (including vegetarian trade_category_comforts on holdings)
  // and collect simple per-building input/output item sets + craft recipes.
  const food = new Set();
  const bldgIO = new Map(); // id -> { inputs: Set, outputs: Set, recipes: [{input, outputs}] }
  for (const [id, { data, constants }] of definitions) {
    if (!Array.isArray(data)) continue;
    const isHoldingPrimary = holdingPrimaryChain.has(id);
    const inputs = new Set(), outputs = new Set(), recipes = [];
    for (const [field, body] of data) {
      if (!Array.isArray(body)) continue;
      if (field === 'trade_good_need') {
        const item = get(body, 'trade_good') ?? get(body, 'trade_good_category');
        if (!resources.has(item)) continue;
        const external = get(body, 'skip_internal_fullfilment') === 'yes' ||
                         get(body, 'skip_internal_fulfillment') === 'yes';
        if (contains(body, 'food_supply_add')) {
          if (isHoldingPrimary) {
            foodNeeds.add(item);
            food.add(item);
          } else if (foodNeeds.has(item)) {
            food.add(item);
          }
        }
        // Holding primary buildings carry province-size food consumption (always expected, not craft input).
        if (!isHoldingPrimary && !external) {
          const conditions = body.filter(([name]) => !stores.has(name));
          // Only record unconditional inputs to keep checks ultra-compact and false-positive free.
          if (!conditions.length) inputs.add(item);
        }
        if (!external) {
          const effects = get(body, 'modifiers');
          const province = Array.isArray(effects) ? get(effects, 'province_modifier') : undefined;
          const produced = [];
          for (const [modifier, val] of province ?? []) {
            const m = /^(trade_good_.+)_production_(?:add|flat)$/.exec(modifier ?? '');
            const q = amount(val, constants, named);
            if (m && goods.has(m[1]) && q !== undefined && q !== '0') {
              outputs.add(m[1]);
              produced.push(m[1]);
            }
          }
          if (produced.length) recipes.push({ input: item, outputs: produced });
        }
      } else if (field === 'province_modifier') {
        for (const [modifier, val] of body) {
          const m = /^(trade_good_.+)_production_(?:add|flat)$/.exec(modifier ?? '');
          const q = amount(val, constants, named);
          if (m && goods.has(m[1]) && q !== undefined && q !== '0') outputs.add(m[1]);
        }
      }
    }
    bldgIO.set(id, { inputs, outputs, recipes });
  }

  // Automatic 2-hop food precursor discovery (e.g. cattle -> meat via butchery, salt -> comforts).
  const isFoodGood = (g) => food.has(g) || foodGoods.has(g) || (group.has(g) && food.has(group.get(g)));
  const foodPrecursors = new Map();
  for (const { recipes } of bldgIO.values()) {
    for (const { input, outputs } of recipes) {
      if (!resources.has(input)) continue;
      if (food.has(input) || (goods.has(input) && isFoodGood(input))) continue;
      for (const outGood of outputs) {
        if (!isFoodGood(outGood)) continue;
        const targets = [];
        if (food.has(outGood)) targets.push(outGood);
        const outCat = group.get(outGood);
        if (outCat && food.has(outCat)) targets.push(outCat);
        for (const t of targets) {
          if (!foodPrecursors.has(t)) foodPrecursors.set(t, new Set());
          foodPrecursors.get(t).add(input);
        }
      }
    }
  }

  // Pass 2: emit compact deduplicated stateless checks per building.
  const lines = [
    '# Generated slim live-market building profiles (v0.17.0).',
    '# Zero futures ledger: evaluates real-time market surplus & unfulfilled need directly.',
    'dau_market_building_profile_effect = {',
    '    switch = {',
    '        trigger = scope:dau_market_building',
  ];
  const shared = new Map();
  let modeled = 0;
  for (const id of [...bldgIO.keys()].sort(sorts)) {
    const { inputs, outputs } = bldgIO.get(id);
    const stmts = [];
    if (manualStarters.has(id)) stmts.push('set_variable = dau_market_manual_only');
    for (const item of [...inputs].sort(sorts)) {
      if (goods.has(item)) {
        stmts.push(`dau_market_check_in_good = { TYPE = trade_good_type:${item} }`);
      } else {
        stmts.push(`dau_market_check_in_cat = { TYPE = trade_good_category:${item} }`);
      }
    }
    const outCats = new Set();
    for (const good of [...outputs].sort(sorts)) {
      const cat = group.get(good);
      const exactFood = food.has(good) ? 'yes' : 'no';
      stmts.push(`dau_market_check_out_good = { TYPE = trade_good_type:${good} FOOD = ${exactFood} }`);
      if (cat) outCats.add(cat);
    }
    for (const cat of [...outCats].sort(sorts)) {
      const catFood = food.has(cat) ? 'yes' : 'no';
      stmts.push(`dau_market_check_out_cat = { TYPE = trade_good_category:${cat} FOOD = ${catFood} }`);
    }
    if (!stmts.length) continue;
    modeled++;
    const sig = stmts.join('\n');
    if (!shared.has(sig)) shared.set(sig, { stmts, ids: [] });
    shared.get(sig).ids.push(id);
  }
  const aliases = [];
  let aliasIdx = 0;
  for (const { stmts, ids } of shared.values()) {
    if (ids.length === 1) {
      lines.push(`        building_type:${ids[0]} = { ${stmts.join(' ')} }`);
    } else {
      const name = `dau_mkt_p_${++aliasIdx}_effect`;
      aliases.push(`${name} = {`, ...stmts.map(s => `    ${s}`), '}');
      for (const id of ids) lines.push(`        building_type:${id} = { ${name} = yes }`);
    }
  }
  lines.push('        fallback = { }', '    }', '}', '');

  // One-shot per-market food & 2-hop precursor snapshot (root = trade_market).
  lines.push('dau_market_food_snapshot_effect = {');
  for (const item of [...food].sort(sorts)) {
    const exact = goods.has(item);
    const prefix = exact ? 'trade_good' : 'trade_category';
    const type = exact ? 'trade_good_type' : 'trade_good_category';
    const reqList = exact ? 'dau_market_short_food_goods' : 'dau_market_short_food_cats';
    const tightList = exact ? 'dau_market_tight_food_goods' : 'dau_market_tight_food_cats';
    const needIter = exact ? 'any_trade_good_with_need' : 'any_trade_category_with_need';
    const isComforts = item === 'trade_category_comforts';
    lines.push('    if = {',
      `        limit = { ${prefix}_unfulfilled_need = { target = ${type}:${item} value > 0 } }`,
      '        scope:dau_market_anchor = {',
      ...(isComforts ? [] : ['            set_variable = dau_market_food_shortage']),
      `            add_to_variable_list = { name = ${isComforts ? tightList : reqList} target = ${type}:${item} }`,
      '        }',
      '    }');
    if (!isComforts) {
      lines.push('    else_if = {',
        `        limit = { ${needIter} = { this = ${type}:${item} } ${prefix}_surplus = { target = ${type}:${item} value < 12 } }`,
        '        scope:dau_market_anchor = {',
        '            set_variable = dau_market_food_tight',
        `            add_to_variable_list = { name = ${tightList} target = ${type}:${item} }`,
        '        }',
        '    }');
    }
  }
  for (const target of [...foodPrecursors.keys()].sort(sorts)) {
    const tExact = goods.has(target);
    const tType = tExact ? 'trade_good_type' : 'trade_good_category';
    const tReq = tExact ? 'dau_market_short_food_goods' : 'dau_market_short_food_cats';
    const tTight = tExact ? 'dau_market_tight_food_goods' : 'dau_market_tight_food_cats';
    const precursors = [...foodPrecursors.get(target)].sort(sorts);
    if (!precursors.length) continue;
    lines.push('    if = {',
      '        limit = {',
      '            scope:dau_market_anchor = {',
      '                OR = {',
      `                    is_target_in_variable_list = { name = ${tReq} target = ${tType}:${target} }`,
      `                    is_target_in_variable_list = { name = ${tTight} target = ${tType}:${target} }`,
      '                }',
      '            }',
      '        }');
    for (const p of precursors) {
      const pExact = goods.has(p);
      const pPrefix = pExact ? 'trade_good' : 'trade_category';
      const pType = pExact ? 'trade_good_type' : 'trade_good_category';
      const pList = pExact ? 'dau_market_food_precursor_goods' : 'dau_market_food_precursor_cats';
      lines.push('        if = {',
        `            limit = { ${pPrefix}_surplus = { target = ${pType}:${p} value < 30 } }`,
        `            scope:dau_market_anchor = { add_to_variable_list = { name = ${pList} target = ${pType}:${p} } }`,
        '        }');
    }
    lines.push('    }');
  }
  lines.push('}', '', ...aliases);
  return { destination, lines, modeled, unknown: 0, food: food.size };
}

const taxClasses = [
  'agricultural', 'artisan', 'civic', 'commerce', 'generic', 'maritime',
  'mining', 'religious', 'tribal', 'urban', 'woodland',
];
const localTaxes = new Set(taxClasses.map(type => `monthly_${type}_tax`));
const localTaxMultipliers = new Set(taxClasses.map(type => `${type}_tax_mult`));

const coreModifiers = new Map([
  ['control_baseline_add', ['control', 1]],
  ['popular_opinion_add', ['opinion', 1]],
  ['province_size_baseline_add', ['growth', 1]],
  ['prosperity_growth', ['prosp', 1]],
  ['prosperity_growth_factor', ['prosp', 0.25]],
  ['prosperity_per_province_size_level', ['prosp_hi', 1]],
  ['inverted_prosperity_per_province_size_level', ['prosp_lo', 1]],
  ['building_slots_for_host_district', ['slots', 1]],
  ['district_slot_add', ['slots', 2]],
]);

const economicFields = [
  'tax', 'supply_tax', 'tax_mult',
  'control', 'opinion', 'growth',
  'prosp', 'prosp_hi', 'prosp_lo', 'slots',
];

function economyModifierGuard(kind, entries) {
  if (!kind) return '';
  const scopeChecks = {
    culture: ['county.culture', 'has_cultural_parameter'],
    rite: ['county.rite', 'rite_has_parameter'],
    government: ['county.holder', 'government_has_flag'],
    terrain: ['county.culture', 'has_cultural_parameter'],
    situation: ['county', 'has_situation_top_phase_parameter'],
  };
  if (kind === 'potential_trade_good') {
    const commodity = get(entries, 'trade_good');
    return commodity && guard('potential_trade_good', commodity);
  }
  if (kind === 'dynasty') {
    const perk = get(entries, 'county_holder_dynasty_perk');
    return key(perk) ? `county.holder.dynasty ?= { has_dynasty_perk = ${perk} }` : undefined;
  }
  if (!Object.hasOwn(scopeChecks, kind)) return undefined;
  const [scope, trigger] = scopeChecks[kind];
  const tests = [];
  for (const field of ['parameter', 'not_parameter']) {
    const param = get(entries, field);
    if (param === undefined) continue;
    if (!key(param)) return undefined;
    const test = `${trigger} = ${param}`;
    tests.push(`${scope} ?= { ${field === 'parameter' ? test : `NOT = { ${test} }`} }`);
  }
  if (kind === 'terrain') {
    for (const field of ['terrain', 'is_coastal', 'is_riverside']) {
      const criterion = get(entries, field);
      if (criterion === undefined) continue;
      const test = guard(field, criterion);
      if (!test) return undefined;
      tests.push(test);
    }
  }
  if (!tests.length && kind !== 'terrain') return undefined;
  return tests.sort(sorts).join(' ');
}

function collectSupplyTerms(entries, constants, named, { goods, categories }, fields) {
  const good = get(entries, 'trade_good');
  const category = get(entries, 'trade_good_category');
  const hasNative = good === undefined ? categories.has(category) : category === undefined && goods.has(good);
  if (!hasNative || get(entries, 'skip_internal_fullfilment') === 'yes' ||
      get(entries, 'skip_internal_fulfillment') === 'yes') return;
  const need = amount(get(entries, 'amount') ?? '1', constants, named);
  const times = amount(get(entries, 'can_be_filled_multiple_times') ?? '1', constants, named);
  if (need === undefined || times === undefined || Number(need) <= 0 || Number(times) <= 0) return;
  const conditions = entries.filter(([name]) => !stores.has(name)).map(([name, value]) => guard(name, value));
  if (!conditions.every(Boolean)) return;
  const test = conditions.sort(sorts).join(' ');
  const modifiers = get(entries, 'modifiers');
  if (!Array.isArray(modifiers)) return;
  for (const [field, block] of modifiers) {
    if ((field !== 'province_modifier' && field !== 'county_modifier') || !Array.isArray(block)) continue;
    for (const [name, raw] of block) {
      const size = amount(raw, constants, named);
      if (size === undefined || Number(size) === 0) continue;
      if (field === 'province_modifier' && localTaxes.has(name)) {
        fields.supply_tax.push({ size, times, test });
      } else if (name === 'prosperity_growth') {
        fields.prosp.push({ size, times, test, mult: 0.7 });
      } else if (name === 'prosperity_growth_factor') {
        fields.prosp.push({ size, times, test, mult: 0.15 });
      } else if (name === 'control_baseline_add') {
        fields.control.push({ size, times, test, mult: 0.6 });
      } else if (name === 'popular_opinion_add') {
        fields.opinion.push({ size, times, test, mult: 0.6 });
      } else if (name === 'province_size_baseline_add') {
        fields.growth.push({ size, times, test, mult: 0.6 });
      }
    }
  }
}

function localEconomyProfile({ data, constants }, named, trade) {
  const fields = Object.fromEntries(economicFields.map(field => [field, []]));
  for (const [field, entries] of data) {
    if (!Array.isArray(entries)) continue;
    if (field === 'trade_good_need') {
      collectSupplyTerms(entries, constants, named, trade, fields);
      continue;
    }
    let scope, kind;
    if (field === 'duchy_capital_county_modifier') {
      scope = 'county';
      kind = undefined;
    } else {
      const modifier = /^(province|county)(?:_([a-z_]+))?_modifier$/.exec(field);
      if (!modifier) continue;
      [, scope, kind] = modifier;
    }
    const test = economyModifierGuard(kind, entries);
    if (test === undefined) continue;
    for (const [name, raw] of entries) {
      const size = amount(raw, constants, named);
      if (size === undefined || Number(size) === 0) continue;
      if (scope === 'province' && localTaxes.has(name)) {
        fields.tax.push({ size, times: '1', test, mult: test ? 0.7 : 1 });
      } else if (name === 'all_tax_mult') {
        fields.tax_mult.push({ size, times: '1', test, mult: 1 });
      } else if (localTaxMultipliers.has(name)) {
        fields.tax_mult.push({ size, times: '1', test, mult: 0.35 });
      } else {
        const mapped = coreModifiers.get(name);
        if (mapped) {
          const [target, mult] = mapped;
          fields[target].push({ size, times: '1', test, mult });
        }
      }
    }
  }
  const days = amount(get(data, 'construction_time'), constants, named);
  return { fields, days };
}

function generateEconomyProfiles(layers, named, destination, readDatabase) {
  const buildings = readDatabase(layers, 'common/buildings');
  const trade = {
    goods: readDatabase(layers, 'common/trade/trade_good_types'),
    categories: readDatabase(layers, 'common/trade/trade_good_categories'),
  };
  const previous = new Map(), nextMap = new Map(), profiles = new Map(), shared = new Map();
  for (const [id, definition] of buildings) {
    if (!Array.isArray(definition.data)) continue;
    const next = get(definition.data, 'next_building');
    if (key(next)) {
      previous.set(next, id);
      nextMap.set(id, next);
    }
    profiles.set(id, localEconomyProfile(definition, named, trade));
  }
  const terminalOf = (id) => {
    let cur = id;
    const seen = new Set([id]);
    while (nextMap.has(cur) && profiles.has(nextMap.get(cur)) && !seen.has(nextMap.get(cur))) {
      cur = nextMap.get(cur);
      seen.add(cur);
    }
    return cur;
  };

  const lines = [
    '# Generated slim first-principles economy profiles (v0.17.0).',
    '# Province scope. Only core 1.21 fields + Lv1 chain ceiling (max_core).',
    'dau_economy_apply_building_profile_effect = {',
    ...[...economicFields, 'max_core', 'days'].map(f => `    set_variable = { name = dau_econ_${f} value = 0 }`),
    '    if = {',
    '        limit = { exists = scope:dau_economy_building }',
    '        switch = {',
    '            trigger = scope:dau_economy_building',
  ];
  let withTax = 0, withSupplyTax = 0, withDays = 0;
  for (const id of [...profiles.keys()].sort(sorts)) {
    const { fields, days } = profiles.get(id);
    const prevId = previous.get(id);
    const baseline = profiles.get(prevId)?.fields ?? {};
    const changes = economicFields.map(f => [f, difference(fields[f], baseline[f], false)]);
    if (changes.some(([f, d]) => (f === 'tax' || f === 'supply_tax') && d !== '0')) withTax++;
    if (changes.some(([f, d]) => f === 'supply_tax' && d !== '0')) withSupplyTax++;
    if (!prevId) {
      const tipId = terminalOf(id);
      if (tipId !== id) {
        const tf = profiles.get(tipId).fields;
        const maxCore = difference([
          ...tf.growth.map(t => ({ ...t, mult: (t.mult ?? 1) * 0.1 })),
          ...tf.prosp.map(t => ({ ...t, mult: (t.mult ?? 1) * 15 })),
          ...tf.prosp_hi.map(t => ({ ...t, mult: (t.mult ?? 1) * 40 })),
          ...tf.prosp_lo.map(t => ({ ...t, mult: (t.mult ?? 1) * 20 })),
          ...tf.control.map(t => ({ ...t, mult: (t.mult ?? 1) * 0.25 })),
          ...tf.opinion.map(t => ({ ...t, mult: (t.mult ?? 1) * 0.2 })),
          ...tf.tax.map(t => ({ ...t, mult: (t.mult ?? 1) * 1.5 })),
          ...tf.supply_tax.map(t => ({ ...t, mult: (t.mult ?? 1) * 0.9 })),
        ], [], false);
        if (maxCore !== '0') changes.push(['max_core', maxCore]);
      }
    }
    if (days !== undefined) {
      changes.push(['days', days]);
      withDays++;
    }
    const assignments = changes
      .filter(([, d]) => d !== '0')
      .map(([f, d]) => `set_variable = { name = dau_econ_${f} value = ${d} }`);
    const sig = assignments.join('\n');
    if (!shared.has(sig)) shared.set(sig, { assignments, ids: [] });
    shared.get(sig).ids.push(id);
  }
  const effects = [];
  let aliases = 0;
  for (const { ids, assignments } of shared.values()) {
    if (!assignments.length) continue;
    if (ids.length === 1) {
      lines.push(`            building_type:${ids[0]} = {`, ...assignments.map(a => `                ${a}`), '            }');
    } else {
      const alias = `dau_econ_p_${++aliases}_effect`;
      effects.push(`${alias} = {`, ...assignments.map(a => `    ${a}`), '}');
      for (const id of ids) lines.push(`            building_type:${id} = { ${alias} = yes }`);
    }
  }
  lines.push('            fallback = { }', '        }', '    }', '}', '', ...effects);
  return { destination, lines, modeled: profiles.size, withTax, withSupplyTax, withDays, linkedHoldings: 0 };
}

module.exports = { generateMarkets, generateEconomyProfiles };
