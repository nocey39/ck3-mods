'use strict';
const fs = require('fs');
const path = require('path');

const MOD_DIR = path.resolve(__dirname, '..');
const CAT_NAMES = {
  1: 'archer_cavalry',
  2: 'archers',
  3: 'camel_cavalry',
  4: 'elephant_cavalry',
  5: 'gunpowder',
  6: 'heavy_cavalry',
  7: 'heavy_infantry',
  8: 'light_cavalry',
  9: 'pikemen',
  10: 'siege_weapon',
  11: 'skirmishers',
};

// 1. Extract the exact verified 103-unit catalog & vanilla cost/upkeep macros from v0.12.0 git HEAD
const { execSync } = require('child_process');
function gitShow(relPath) {
  return execSync(`git show HEAD:army_auto/${relPath}`, {
    cwd: path.resolve(MOD_DIR, '..'),
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
  });
}

const headTx = gitShow('common/scripted_effects/ama_transactions.txt');
const headVal = gitShow('common/script_values/ama_values.txt');

const units = [];
{
  const rx = /if = \{ limit = \{ var:ama_candidate = (\d+) \}\s+ama_quote_\1_effect = yes[\s\S]*?var:ama_candidate_category = (\d+)[\s\S]*?men_at_arms:([a-z0-9_]+) = \{/g;
  let m;
  while ((m = rx.exec(headTx)) !== null) {
    const id = Number(m[1]);
    const cat = Number(m[2]);
    const key = m[3];
    units.push({ id, cat, catName: CAT_NAMES[cat], key, isSiege: cat === 10 });
  }
}

if (units.length !== 103) {
  throw new Error(`Expected 103 MAA units from HEAD, got ${units.length}`);
}

// Extract exact base cost and upkeep value definitions from HEAD ama_values.txt
const baseDefs = new Map();
for (const line of headVal.split(/\r?\n/)) {
  const m = line.match(/^(ama_(?:base_[a-z0-9_]+_(?:gold|prestige|piety|barter_goods|treasury)|pick_upkeep_[a-z0-9_]+)_value)\s*=\s*(.+)$/);
  if (m) baseDefs.set(m[1], m[2].trim());
}

for (const u of units) {
  for (const cur of ['gold', 'prestige', 'piety', 'barter_goods', 'treasury']) {
    const k = `ama_base_${u.key}_${cur}_value`;
    if (!baseDefs.has(k)) throw new Error(`Missing base def: ${k}`);
  }
  const uk = `ama_pick_upkeep_${u.key}_value`;
  if (!baseDefs.has(uk)) throw new Error(`Missing upkeep def: ${uk}`);
}

const siegeUnits = units.filter((u) => u.isSiege);
const combatUnits = units.filter((u) => !u.isSiege);

console.log(`Catalog verified: ${units.length} total (${siegeUnits.length} siege, ${combatUnits.length} combat)`);

// ============================================================================
// 2. Generate common/script_values/ama_values.txt
// ============================================================================
function buildValues() {
  const out = [];
  out.push('# ==============================================================================');
  out.push('# Army Development Assistant v0.14.0 - Smart Script Values');
  out.push('# Generated cleanly from verified 103-unit CK3 1.21 catalog');
  out.push('# ==============================================================================');
  out.push('');

  // Category personal & title counts
  for (let c = 1; c <= 11; c++) {
    const cn = CAT_NAMES[c];
    out.push(`ama_count_${cn}_value = { value = 0 every_maa_regiment = { limit = { ama_regular_trigger = yes is_unit_type = ${cn} } add = 1 } }`);
  }
  out.push('');
  for (let c = 1; c <= 11; c++) {
    const cn = CAT_NAMES[c];
    out.push(`ama_total_cat_${c}_value = {`);
    out.push(`    value = ama_count_${cn}_value`);
    out.push(`    every_held_title = {`);
    out.push(`        limit = { tier >= tier_county }`);
    out.push(`        every_owned_title_maa_regiment = {`);
    out.push(`            limit = { ama_title_regular_trigger = yes exists = regiment_owning_title exists = regiment_controlling_title regiment_owning_title = regiment_controlling_title is_unit_type = ${cn} }`);
    out.push(`            add = 1`);
    out.push(`        }`);
    out.push(`    }`);
    out.push(`}`);
  }
  out.push('');

  // Diversity multipliers (anti-monoculture without forcing weak units)
  for (let c = 1; c <= 11; c++) {
    out.push(`ama_cat_mult_${c}_value = {`);
    out.push(`    value = 1`);
    out.push(`    if = { limit = { has_variable = ama_cat_owned_${c} var:ama_cat_owned_${c} >= 4 } value = 0.70 }`);
    out.push(`    else_if = { limit = { has_variable = ama_cat_owned_${c} var:ama_cat_owned_${c} >= 2 } value = 0.80 }`);
    out.push(`}`);
  }
  out.push('');

  // Title MAA cap & total counts
  out.push('ama_rule_base_value = {');
  out.push('    value = -1');
  out.push('    if = { limit = { tier = tier_barony } value = 1 }');
  out.push('    if = { limit = { tier = tier_county } value = 2 }');
  out.push('    if = { limit = { tier = tier_duchy } value = 3 }');
  out.push('    if = { limit = { tier = tier_kingdom } value = 4 }');
  out.push('    if = { limit = { tier = tier_empire } value = 5 }');
  out.push('    if = { limit = { tier = tier_hegemony } value = 6 }');
  out.push('}');
  out.push('ama_rule_owned_count_value = { value = 0 every_owned_title_maa_regiment = { add = 1 } }');
  out.push('ama_title_cap_modifier_value = { value = "modifier_value(men_at_arms_title_cap)" }');
  out.push('ama_size_next_level_value = { value = maa_size add = 1 }');
  out.push('ama_tc_cap_value = {');
  out.push('    value = -1');
  out.push('    if = {');
  out.push('        limit = { exists = holder ama_rule_base_value >= 0 }');
  out.push('        value = ama_rule_base_value');
  out.push('        add = holder.ama_title_cap_modifier_value');
  out.push('        min = 0');
  out.push('        floor = yes');
  out.push('    }');
  out.push('}');
  out.push('ama_title_free_slots_value = { value = ama_tc_cap_value subtract = ama_rule_owned_count_value min = 0 }');
  out.push('');
  out.push('ama_title_total_used_value = {');
  out.push('    value = 0');
  out.push('    every_held_title = {');
  out.push('        limit = { tier >= tier_county }');
  out.push('        every_owned_title_maa_regiment = {');
  out.push('            limit = { ama_title_regular_trigger = yes exists = regiment_owning_title exists = regiment_controlling_title regiment_owning_title = regiment_controlling_title }');
  out.push('            add = 1');
  out.push('        }');
  out.push('    }');
  out.push('}');
  out.push('ama_title_total_cap_value = {');
  out.push('    value = 0');
  out.push('    every_held_title = {');
  out.push('        limit = { tier >= tier_county ama_rule_title_candidate_trigger = yes ama_tc_cap_value > 0 }');
  out.push('        add = ama_tc_cap_value');
  out.push('    }');
  out.push('}');
  out.push('ama_total_siege_count_value = { value = ama_total_cat_10_value }');
  out.push('ama_total_slots_value = { value = maa_regiments_max_count add = ama_title_total_cap_value }');
  out.push('ama_siege_target_value = {');
  out.push('    value = 1');
  out.push('    if = { limit = { OR = { maa_regiments_max_count >= 5 ama_total_slots_value >= 6 } } value = 2 }');
  out.push('}');
  out.push('');

  // Smart reserves & economy thresholds
  out.push('ama_effective_reserve_gold_value = {');
  out.push('    if = {');
  out.push('        limit = { var:ama_reserve_auto ?= 1 }');
  out.push('        value = monthly_character_income');
  out.push('        multiply = 3');
  out.push('        min = 100');
  out.push('        floor = yes');
  out.push('    }');
  out.push('    else = { value = var:ama_reserve_gold min = 0 }');
  out.push('}');
  out.push('ama_effective_reserve_treasury_value = {');
  out.push('    if = {');
  out.push('        limit = { var:ama_reserve_auto ?= 1 }');
  out.push('        value = monthly_character_treasury_income');
  out.push('        multiply = 3');
  out.push('        min = 100');
  out.push('        floor = yes');
  out.push('    }');
  out.push('    else = { value = var:ama_reserve_treasury min = 0 }');
  out.push('}');
  out.push('ama_needed_gold_value = { value = var:ama_pay_gold add = ama_effective_reserve_gold_value }');
  out.push('ama_needed_treasury_value = { value = var:ama_pay_treasury add = ama_effective_reserve_treasury_value }');
  out.push('ama_needed_prestige_value = { value = var:ama_pay_prestige add = var:ama_reserve_prestige }');
  out.push('ama_needed_piety_value = { value = var:ama_pay_piety add = var:ama_reserve_piety }');
  out.push('ama_needed_barter_goods_value = { value = var:ama_pay_barter_goods add = var:ama_reserve_barter_goods }');
  out.push('');
  out.push('ama_gold_save_cap_value = { value = monthly_character_income multiply = 12 min = 300 }');
  out.push('ama_treasury_save_cap_value = { value = monthly_character_treasury_income multiply = 12 min = 300 }');
  out.push('ama_gold_tight_cash_value = { value = ama_effective_reserve_gold_value add = 300 }');
  out.push('ama_treasury_tight_cash_value = { value = ama_effective_reserve_treasury_value add = 300 }');
  out.push('');
  out.push('ama_upkeep_limit_value = { value = var:ama_upkeep_percent divide = 100 }');
  out.push('ama_upkeep_budget_gold_value = { value = monthly_character_income multiply = ama_upkeep_limit_value }');
  out.push('ama_upkeep_budget_treasury_value = { value = monthly_character_treasury_income multiply = ama_upkeep_limit_value }');
  out.push('ama_upkeep_budget_gold_mid_value = { value = ama_upkeep_budget_gold_value multiply = 0.5 }');
  out.push('ama_upkeep_budget_gold_tight_value = { value = ama_upkeep_budget_gold_value multiply = 0.7 }');
  out.push('ama_upkeep_budget_gold_high_value = { value = ama_upkeep_budget_gold_value multiply = 0.85 }');
  out.push('ama_upkeep_budget_treasury_mid_value = { value = ama_upkeep_budget_treasury_value multiply = 0.5 }');
  out.push('ama_upkeep_budget_treasury_tight_value = { value = ama_upkeep_budget_treasury_value multiply = 0.7 }');
  out.push('ama_upkeep_budget_treasury_high_value = { value = ama_upkeep_budget_treasury_value multiply = 0.85 }');
  out.push('ama_upkeep_limit_mid_value = { value = ama_upkeep_limit_value multiply = 0.5 }');
  out.push('ama_upkeep_limit_tight_value = { value = ama_upkeep_limit_value multiply = 0.7 }');
  out.push('ama_upkeep_limit_high_value = { value = ama_upkeep_limit_value multiply = 0.85 }');
  out.push('');
  out.push('ama_upkeep_gold_pct_value = {');
  out.push('    value = 0');
  out.push('    if = {');
  out.push('        limit = { monthly_character_men_at_arms_expense_gold > 0 monthly_character_income > 0.1 }');
  out.push('        value = monthly_character_men_at_arms_expense_gold');
  out.push('        divide = monthly_character_income');
  out.push('        multiply = 100');
  out.push('        floor = yes');
  out.push('    }');
  out.push('}');
  out.push('ama_upkeep_treasury_pct_value = {');
  out.push('    value = 0');
  out.push('    if = {');
  out.push('        limit = { monthly_character_men_at_arms_expense_treasury > 0 monthly_character_treasury_income > 0.1 }');
  out.push('        value = monthly_character_men_at_arms_expense_treasury');
  out.push('        divide = monthly_character_treasury_income');
  out.push('        multiply = 100');
  out.push('        floor = yes');
  out.push('    }');
  out.push('}');
  out.push('ama_upkeep_pct_display_value = {');
  out.push('    value = ama_upkeep_gold_pct_value');
  out.push('    if = { limit = { ama_upkeep_treasury_pct_value > ama_upkeep_gold_pct_value } value = ama_upkeep_treasury_pct_value }');
  out.push('}');
  out.push('');
  out.push('ama_sync_day_limit_value = {');
  out.push('    if = {');
  out.push('        limit = { OR = { NOT = { government_allows = use_maa_maintenance } var:ama_upkeep_percent = 0 } }');
  out.push('        value = 9999');
  out.push('    }');
  out.push('    else_if = {');
  out.push('        limit = {');
  out.push('            OR = { monthly_character_men_at_arms_expense_gold <= 0 monthly_character_men_at_arms_expense_gold < ama_upkeep_budget_gold_mid_value }');
  out.push('            OR = { monthly_character_men_at_arms_expense_treasury <= 0 monthly_character_men_at_arms_expense_treasury < ama_upkeep_budget_treasury_mid_value }');
  out.push('            OR = { monthly_character_men_at_arms_expense_prestige <= 0 character_men_at_arms_expense_prestige_relative < ama_upkeep_limit_mid_value }');
  out.push('        }');
  out.push('        value = 12');
  out.push('    }');
  out.push('    else_if = {');
  out.push('        limit = {');
  out.push('            OR = { monthly_character_men_at_arms_expense_gold <= 0 monthly_character_men_at_arms_expense_gold < ama_upkeep_budget_gold_high_value }');
  out.push('            OR = { monthly_character_men_at_arms_expense_treasury <= 0 monthly_character_men_at_arms_expense_treasury < ama_upkeep_budget_treasury_high_value }');
  out.push('            OR = { monthly_character_men_at_arms_expense_prestige <= 0 character_men_at_arms_expense_prestige_relative < ama_upkeep_limit_high_value }');
  out.push('        }');
  out.push('        value = 4');
  out.push('    }');
  out.push('    else = { value = 1 }');
  out.push('}');
  out.push('ama_monthly_remaining_value = {');
  out.push('    if = {');
  out.push('        limit = { has_variable = ama_monthly_cap var:ama_monthly_cap > 0 }');
  out.push('        value = var:ama_monthly_cap');
  out.push('        subtract = var:ama_month_done');
  out.push('        min = 0');
  out.push('    }');
  out.push('    else = { value = 9999 }');
  out.push('}');
  out.push('ama_pick_cost_value = { value = 0 add = var:ama_pay_gold add = var:ama_pay_treasury add = var:ama_pay_prestige add = var:ama_pay_piety add = var:ama_pay_barter_goods }');
  out.push('ama_expand_rank_value = {');
  out.push('    value = maa_size');
  out.push('    multiply = 10');
  out.push('    if = { limit = { is_unit_type = siege_weapon } subtract = 3 }');
  out.push('    else_if = { limit = { exists = regiment_station } subtract = 1 }');
  out.push('}');
  out.push('ama_swap_power_threshold_value = { value = var:ama_swap_old_power multiply = 1.25 }');
  out.push('');

  // Per-unit counts, base costs, upkeep, combat power, and budget value
  for (const u of units) {
    out.push(`ama_count_type_${u.key}_value = { value = 0 every_maa_regiment = { limit = { ama_regular_trigger = yes is_maa_type = ${u.key} } add = 1 } }`);
    out.push(`ama_title_count_type_${u.key}_value = { value = 0 every_owned_title_maa_regiment = { limit = { ama_title_regular_trigger = yes is_maa_type = ${u.key} } add = 1 } }`);
    for (const cur of ['gold', 'prestige', 'piety', 'barter_goods', 'treasury']) {
      const k = `ama_base_${u.key}_${cur}_value`;
      out.push(`${k} = ${baseDefs.get(k)}`);
    }
    const uk = `ama_pick_upkeep_${u.key}_value`;
    out.push(`${uk} = ${baseDefs.get(uk)}`);
    out.push(`ama_power_${u.key}_value = {`);
    out.push(`    value = 0`);
    out.push(`    if = { limit = { has_variable = ama_rt_q_${u.id} }`);
    out.push(`        value = var:ama_rt_q_${u.id}`);
    out.push(`        if = { limit = { has_variable = ama_rt_pursuit_${u.id} } add = { value = var:ama_rt_pursuit_${u.id} multiply = 0.05 } }`);
    out.push(`        if = { limit = { has_variable = ama_rt_screen_${u.id} } add = { value = var:ama_rt_screen_${u.id} multiply = 0.02 } }`);
    out.push(`    }`);
    out.push(`}`);
    out.push(`ama_smart_val_${u.key}_value = { value = ama_power_${u.key}_value divide = { value = ama_pick_cost_value add = { value = ${uk} multiply = 48 } min = 1 pow = 0.5 } }`);
  }

  return out.join('\r\n') + '\r\n';
}

// ============================================================================
// 3. Generate common/scripted_effects/ama_settings.txt
// ============================================================================
function buildSettings() {
  const out = [];
  out.push('# ==============================================================================');
  out.push('# Army Development Assistant v0.14.0 - Core Lifecycle, Summary & Smart Picker');
  out.push('# ==============================================================================');
  out.push('');
  out.push('ama_initialize_effect = {');
  out.push('    if = { limit = { NOT = { has_variable = ama_rt_ticket } } set_variable = { name = ama_rt_ticket value = 0 } }');
  out.push('    if = { limit = { NOT = { has_variable = ama_rt_phase } } set_variable = { name = ama_rt_phase value = 0 } }');
  out.push('    if = { limit = { NOT = { has_variable = ama_fee_percent } } set_variable = { name = ama_fee_percent value = 100 } }');
  out.push('    if = { limit = { NOT = { has_variable = ama_wallet } } set_variable = { name = ama_wallet value = 0 } }');
  out.push('    if = { limit = { NOT = { has_variable = ama_upkeep_percent } } set_variable = { name = ama_upkeep_percent value = 50 } }');
  out.push('    if = { limit = { NOT = { has_variable = ama_check_interval } } set_variable = { name = ama_check_interval value = 3 } }');
  out.push('    if = { limit = { NOT = { has_variable = ama_monthly_cap } } set_variable = { name = ama_monthly_cap value = 0 } }');
  out.push('    if = { limit = { NOT = { has_variable = ama_upkeep_ops_done } } set_variable = { name = ama_upkeep_ops_done value = 0 } }');
  out.push('    if = { limit = { NOT = { has_variable = ama_generation } } set_variable = { name = ama_generation value = 0 } }');
  out.push('    if = { limit = { NOT = { has_variable = ama_tx_sequence } } set_variable = { name = ama_tx_sequence value = 0 } }');
  out.push('    if = { limit = { NOT = { has_variable = ama_status } } set_variable = { name = ama_status value = 0 } }');
  out.push('    if = { limit = { NOT = { has_variable = ama_remaining } } set_variable = { name = ama_remaining value = 0 } }');
  out.push('    if = { limit = { NOT = { has_variable = ama_month_done } } set_variable = { name = ama_month_done value = 0 } }');
  out.push('    if = { limit = { NOT = { has_variable = ama_last_type } } set_variable = { name = ama_last_type value = 0 } }');
  out.push('    if = { limit = { NOT = { has_variable = ama_last_mode } } set_variable = { name = ama_last_mode value = 0 } }');
  out.push('    if = { limit = { NOT = { has_variable = ama_origin_cursor } } set_variable = { name = ama_origin_cursor value = 0 } }');
  out.push('    if = { limit = { NOT = { has_variable = ama_size_ticket } } set_variable = { name = ama_size_ticket value = 0 } }');
  out.push('    if = { limit = { NOT = { has_variable = ama_size_phase } } set_variable = { name = ama_size_phase value = 0 } }');
  out.push('    if = { limit = { NOT = { has_variable = ama_size_attempts } } set_variable = { name = ama_size_attempts value = 0 } }');
  out.push('    if = { limit = { NOT = { has_variable = ama_size_skips } } set_variable = { name = ama_size_skips value = 0 } }');
  out.push('    if = { limit = { NOT = { has_variable = ama_size_retry } } set_variable = { name = ama_size_retry value = 0 } }');
  out.push('    if = { limit = { NOT = { has_variable = ama_size_timeouts } } set_variable = { name = ama_size_timeouts value = 0 } }');
  out.push('    if = { limit = { NOT = { has_variable = ama_repl_done } } set_variable = { name = ama_repl_done value = 0 } }');
  out.push('    if = { limit = { NOT = { has_variable = ama_reserve_gold } } set_variable = { name = ama_reserve_gold value = 500 } }');
  out.push('    if = { limit = { NOT = { has_variable = ama_reserve_treasury } } set_variable = { name = ama_reserve_treasury value = 500 } }');
  out.push('    if = { limit = { NOT = { has_variable = ama_reserve_prestige } } set_variable = { name = ama_reserve_prestige value = 0 } }');
  out.push('    if = { limit = { NOT = { has_variable = ama_reserve_piety } } set_variable = { name = ama_reserve_piety value = 0 } }');
  out.push('    if = { limit = { NOT = { has_variable = ama_reserve_barter_goods } } set_variable = { name = ama_reserve_barter_goods value = 0 } }');
  out.push('    # New characters default to Auto 3-month reserve & Safe Swap; old saves keep their saved choices.');
  out.push('    if = { limit = { NOT = { has_variable = ama_reserve_auto } }');
  out.push('        if = { limit = { has_variable = ama_configured } set_variable = { name = ama_reserve_auto value = 0 } }');
  out.push('        else = { set_variable = { name = ama_reserve_auto value = 1 } }');
  out.push('    }');
  out.push('    if = { limit = { NOT = { has_variable = ama_replace_enabled } }');
  out.push('        if = { limit = { has_variable = ama_configured } set_variable = { name = ama_replace_enabled value = 0 } }');
  out.push('        else = { set_variable = { name = ama_replace_enabled value = 1 } }');
  out.push('    }');
  out.push('    if = { limit = { NOT = { has_variable = ama_modes_initialized } }');
  out.push('        set_variable = { name = ama_create_enabled value = 0 }');
  out.push('        set_variable = { name = ama_expand_enabled value = 0 }');
  out.push('        set_variable = { name = ama_title_enabled value = 0 }');
  out.push('        set_variable = { name = ama_title_create_enabled value = 0 }');
  out.push('        set_variable = { name = ama_title_expand_enabled value = 0 }');
  out.push('        if = { limit = { has_variable = ama_enabled }');
  out.push('            set_variable = { name = ama_create_enabled value = 1 }');
  out.push('            set_variable = { name = ama_expand_enabled value = 1 }');
  out.push('        }');
  out.push('        set_variable = ama_modes_initialized');
  out.push('        set_variable = ama_sources_initialized');
  out.push('    }');
  out.push('    if = { limit = { NOT = { has_variable = ama_sources_initialized } }');
  out.push('        set_variable = { name = ama_title_create_enabled value = 0 }');
  out.push('        set_variable = { name = ama_title_expand_enabled value = 0 }');
  out.push('        if = { limit = { var:ama_title_enabled = 1 }');
  out.push('            set_variable = { name = ama_title_create_enabled value = var:ama_create_enabled }');
  out.push('            set_variable = { name = ama_title_expand_enabled value = var:ama_expand_enabled }');
  out.push('        }');
  out.push('        set_variable = ama_sources_initialized');
  out.push('    }');
  out.push('    ama_knight_initialize_effect = yes');
  out.push('    ama_refresh_modes_effect = yes');
  out.push('    set_variable = ama_configured');
  out.push('    ama_refresh_title_availability_effect = yes');
  out.push('    ama_recalculate_plan_effect = yes');
  out.push('}');
  out.push('');
  out.push('ama_refresh_modes_effect = {');
  out.push('    if = {');
  out.push('        limit = {');
  out.push('            OR = {');
  out.push('                var:ama_create_enabled = 1');
  out.push('                var:ama_expand_enabled = 1');
  out.push('                AND = { var:ama_title_expand_enabled = 1 ama_title_expand_available_trigger = yes }');
  out.push('                AND = { var:ama_title_create_enabled = 1 ama_title_create_available_trigger = yes }');
  out.push('            }');
  out.push('        }');
  out.push('        set_variable = ama_enabled');
  out.push('    }');
  out.push('    else = { remove_variable = ama_enabled }');
  out.push('    set_variable = { name = ama_title_enabled value = 0 }');
  out.push('    if = { limit = { OR = { var:ama_title_create_enabled = 1 var:ama_title_expand_enabled = 1 } }');
  out.push('        set_variable = { name = ama_title_enabled value = 1 }');
  out.push('    }');
  out.push('}');
  out.push('');
  out.push('ama_open_effect = {');
  out.push('    if = { limit = { ama_player_trigger = yes }');
  out.push('        ama_initialize_effect = yes');
  out.push('        set_variable = ama_panel_open');
  out.push('        ama_schedule_effect = yes');
  out.push('    }');
  out.push('}');
  out.push('');
  out.push('ama_schedule_review_effect = {');
  out.push('    if = { limit = { NOT = { has_variable = ama_check_interval } } set_variable = { name = ama_check_interval value = 3 } }');
  out.push('    if = { limit = { var:ama_check_interval = 1 } trigger_event = { on_action = ama_weekly_review days = 1 } }');
  out.push('    else_if = { limit = { var:ama_check_interval = 3 } trigger_event = { on_action = ama_weekly_review days = 3 } }');
  out.push('    else_if = { limit = { var:ama_check_interval = 7 } trigger_event = { on_action = ama_weekly_review days = 7 } }');
  out.push('    else_if = { limit = { var:ama_knight_enabled ?= 1 } trigger_event = { on_action = ama_weekly_review days = 7 } }');
  out.push('}');
  out.push('');
  out.push('ama_queue_continue_effect = {');
  out.push('    if = {');
  out.push('        limit = { ama_active_trigger = yes NOT = { has_variable = ama_continue_pending } }');
  out.push('        set_variable = ama_continue_pending');
  out.push('        save_scope_value_as = { name = ama_continue_ticket value = var:ama_generation }');
  out.push('        trigger_event = { on_action = ama_upkeep_continue days = 1 }');
  out.push('    }');
  out.push('}');
  out.push('');
  out.push('ama_schedule_effect = {');
  out.push('    if = { limit = { ama_clock_needed_trigger = yes NOT = { has_variable = ama_clock_pending } }');
  out.push('        change_variable = { name = ama_generation add = 1 }');
  out.push('        set_variable = ama_clock_pending');
  out.push('        save_scope_value_as = { name = ama_clock_ticket value = var:ama_generation }');
  out.push('        trigger_event = { on_action = ama_monthly_check months = 1 }');
  out.push('        ama_schedule_review_effect = yes');
  out.push('    }');
  out.push('}');
  out.push('');
  out.push('ama_restart_effect = {');
  out.push('    ama_size_cancel_effect = yes');
  out.push('    if = { limit = { has_variable = ama_clock_pending } remove_variable = ama_clock_pending }');
  out.push('    if = { limit = { has_variable = ama_continue_pending } remove_variable = ama_continue_pending }');
  out.push('    change_variable = { name = ama_generation add = 1 }');
  out.push('    ama_schedule_effect = yes');
  out.push('}');
  out.push('');
  out.push('ama_begin_effect = {');
  out.push('    if = { limit = { ama_can_check_trigger = yes }');
  out.push('        clear_variable_list = ama_size_blocked');
  out.push('        set_variable = { name = ama_size_attempts value = 0 }');
  out.push('        set_variable = { name = ama_size_skips value = 0 }');
  out.push('        set_variable = { name = ama_size_timeouts value = 0 }');
  out.push('        if = { limit = { NOT = { has_variable = ama_month_done } } set_variable = { name = ama_month_done value = 0 } }');
  out.push('        set_variable = { name = ama_remaining value = ama_monthly_remaining_value }');
  out.push('        set_variable = { name = ama_upkeep_ops_done value = 0 }');
  out.push('        set_variable = { name = ama_repl_done value = 0 }');
  out.push('        ama_recalculate_plan_effect = yes');
  out.push('        if = { limit = { var:ama_remaining > 0 } ama_step_effect = yes }');
  out.push('        else = { set_variable = { name = ama_status value = 12 } }');
  out.push('    }');
  out.push('}');
  out.push('');
  out.push('ama_inherit_effect = {');
  out.push('    ama_initialize_effect = yes');
  out.push('    set_variable = { name = ama_fee_percent value = scope:previous_player_character.var:ama_fee_percent }');
  out.push('    set_variable = { name = ama_wallet value = scope:previous_player_character.var:ama_wallet }');
  out.push('    set_variable = { name = ama_upkeep_percent value = scope:previous_player_character.var:ama_upkeep_percent }');
  out.push('    if = { limit = { scope:previous_player_character = { has_variable = ama_check_interval } }');
  out.push('        set_variable = { name = ama_check_interval value = scope:previous_player_character.var:ama_check_interval }');
  out.push('    }');
  out.push('    if = { limit = { scope:previous_player_character = { has_variable = ama_monthly_cap } }');
  out.push('        set_variable = { name = ama_monthly_cap value = scope:previous_player_character.var:ama_monthly_cap }');
  out.push('    }');
  out.push('    set_variable = { name = ama_replace_enabled value = scope:previous_player_character.var:ama_replace_enabled }');
  out.push('    if = { limit = { scope:previous_player_character = { has_variable = ama_reserve_auto } }');
  out.push('        set_variable = { name = ama_reserve_auto value = scope:previous_player_character.var:ama_reserve_auto }');
  out.push('    }');
  out.push('    set_variable = { name = ama_reserve_gold value = scope:previous_player_character.var:ama_reserve_gold }');
  out.push('    set_variable = { name = ama_reserve_treasury value = scope:previous_player_character.var:ama_reserve_treasury }');
  out.push('    set_variable = { name = ama_reserve_prestige value = scope:previous_player_character.var:ama_reserve_prestige }');
  out.push('    set_variable = { name = ama_reserve_piety value = scope:previous_player_character.var:ama_reserve_piety }');
  out.push('    set_variable = { name = ama_reserve_barter_goods value = scope:previous_player_character.var:ama_reserve_barter_goods }');
  out.push('    if = { limit = { scope:previous_player_character = { has_variable = ama_origin_cursor } }');
  out.push('        set_variable = { name = ama_origin_cursor value = scope:previous_player_character.var:ama_origin_cursor }');
  out.push('    }');
  out.push('    set_variable = { name = ama_title_create_enabled value = 0 }');
  out.push('    set_variable = { name = ama_title_expand_enabled value = 0 }');
  out.push('    if = { limit = { scope:previous_player_character = { has_variable = ama_modes_initialized } }');
  out.push('        set_variable = { name = ama_create_enabled value = scope:previous_player_character.var:ama_create_enabled }');
  out.push('        set_variable = { name = ama_expand_enabled value = scope:previous_player_character.var:ama_expand_enabled }');
  out.push('        set_variable = { name = ama_title_enabled value = scope:previous_player_character.var:ama_title_enabled }');
  out.push('        if = { limit = { scope:previous_player_character = { has_variable = ama_sources_initialized } }');
  out.push('            set_variable = { name = ama_title_create_enabled value = scope:previous_player_character.var:ama_title_create_enabled }');
  out.push('            set_variable = { name = ama_title_expand_enabled value = scope:previous_player_character.var:ama_title_expand_enabled }');
  out.push('        }');
  out.push('        else_if = { limit = { var:ama_title_enabled = 1 }');
  out.push('            set_variable = { name = ama_title_create_enabled value = var:ama_create_enabled }');
  out.push('            set_variable = { name = ama_title_expand_enabled value = var:ama_expand_enabled }');
  out.push('        }');
  out.push('    }');
  out.push('    else = {');
  out.push('        set_variable = { name = ama_create_enabled value = 0 }');
  out.push('        set_variable = { name = ama_expand_enabled value = 0 }');
  out.push('        set_variable = { name = ama_title_enabled value = 0 }');
  out.push('        if = { limit = { scope:previous_player_character = { has_variable = ama_enabled } }');
  out.push('            set_variable = { name = ama_create_enabled value = 1 }');
  out.push('            set_variable = { name = ama_expand_enabled value = 1 }');
  out.push('        }');
  out.push('    }');
  out.push('    ama_knight_inherit_effect = yes');
  out.push('    ama_refresh_modes_effect = yes');
  out.push('    ama_recalculate_plan_effect = yes');
  out.push('    ama_restart_effect = yes');
  out.push('}');
  out.push('');
  out.push('# Refresh UI summary stats and per-category owned counts for smart diversity.');
  out.push('ama_recalculate_plan_effect = {');
  out.push('    set_variable = { name = ama_plan_limit value = maa_regiments_max_count }');
  out.push('    set_variable = { name = ama_plan_used value = maa_regiments_count }');
  out.push('    set_variable = { name = ama_plan_title_used value = ama_title_total_used_value }');
  out.push('    set_variable = { name = ama_plan_title_limit value = ama_title_total_cap_value }');
  out.push('    set_variable = { name = ama_plan_siege value = ama_total_siege_count_value }');
  out.push('    set_variable = { name = ama_plan_siege_target value = ama_siege_target_value }');
  out.push('    set_variable = { name = ama_plan_upkeep_pct value = ama_upkeep_pct_display_value }');
  out.push('    set_variable = { name = ama_quote_source value = 0 }');
  out.push('    if = { limit = { ama_smart_economy_tight_trigger = yes } set_variable = { name = ama_plan_econ_mode value = 1 } }');
  out.push('    else = { set_variable = { name = ama_plan_econ_mode value = 0 } }');
  for (let c = 1; c <= 11; c++) {
    out.push(`    set_variable = { name = ama_cat_owned_${c} value = ama_total_cat_${c}_value }`);
  }
  out.push('}');
  out.push('');
  out.push('ama_pick_reset_effect = {');
  out.push('    set_variable = { name = ama_pick_best_score value = -1 }');
  out.push('    set_variable = { name = ama_pick_best_type value = 0 }');
  out.push('    set_variable = { name = ama_pick_best_cat value = 0 }');
  out.push('    set_variable = { name = ama_pick_best_cost value = 999999 }');
  out.push('    set_variable = { name = ama_pick_best_raw_power value = 0 }');
  out.push('    set_variable = { name = ama_pick_best_siege value = 0 }');
  out.push('    set_variable = { name = ama_pick_best_affordable value = 0 }');
  out.push('}');
  out.push('');
  out.push('# Unified smart evaluator for unit candidate:');
  out.push('# ama_pick_mode: 0 = create combat, 1 = create/swap siege, 2 = swap combat (strictly affordable)');
  out.push('ama_pick_commit_candidate_effect = {');
  out.push('    if = {');
  out.push('        limit = { ama_smart_pick_better_trigger = yes }');
  out.push('        set_variable = { name = ama_pick_best_type value = var:ama_pick_cand_type }');
  out.push('        set_variable = { name = ama_pick_best_cat value = var:ama_pick_cand_cat }');
  out.push('        set_variable = { name = ama_pick_best_score value = var:ama_pick_score }');
  out.push('        set_variable = { name = ama_pick_best_raw_power value = var:ama_pick_raw_power }');
  out.push('        set_variable = { name = ama_pick_best_siege value = var:ama_pick_siege }');
  out.push('        set_variable = { name = ama_pick_best_cost value = var:ama_pick_cost }');
  out.push('        set_variable = { name = ama_pick_best_affordable value = 0 }');
  out.push('        if = { limit = { ama_affordable_trigger = yes } set_variable = { name = ama_pick_best_affordable value = 1 } }');
  out.push('    }');
  out.push('}');
  out.push('');

  for (const u of units) {
    out.push(`ama_pick_${u.id}_effect = {`);
    out.push(`    ama_quote_${u.id}_effect = yes`);
    if (u.isSiege) {
      out.push(`    if = {`);
      out.push(`        limit = {`);
      out.push(`            has_variable = ama_rt_siege_${u.id}`);
      out.push(`            var:ama_rt_siege_${u.id} > 0`);
      out.push(`            OR = {`);
      out.push(`                ama_affordable_trigger = yes`);
      out.push(`                AND = { var:ama_pick_require_affordable = 0 ama_smart_reachable_trigger = yes }`);
      out.push(`            }`);
      out.push(`        }`);
      out.push(`        set_variable = { name = ama_pick_cand_type value = ${u.id} }`);
      out.push(`        set_variable = { name = ama_pick_cand_cat value = ${u.cat} }`);
      out.push(`        set_variable = { name = ama_pick_siege value = var:ama_rt_siege_${u.id} }`);
      out.push(`        set_variable = { name = ama_pick_raw_power value = ama_power_${u.key}_value }`);
      out.push(`        set_variable = { name = ama_pick_cost value = ama_pick_cost_value }`);
      out.push(`        set_variable = { name = ama_pick_score value = var:ama_rt_siege_${u.id} }`);
      out.push(`        ama_pick_commit_candidate_effect = yes`);
      out.push(`    }`);
    } else {
      out.push(`    if = {`);
      out.push(`        limit = {`);
      out.push(`            OR = {`);
      out.push(`                ama_affordable_trigger = yes`);
      out.push(`                AND = { var:ama_pick_require_affordable = 0 var:ama_pick_tight = 0 ama_smart_reachable_trigger = yes }`);
      out.push(`            }`);
      out.push(`        }`);
      out.push(`        set_variable = { name = ama_pick_cand_type value = ${u.id} }`);
      out.push(`        set_variable = { name = ama_pick_cand_cat value = ${u.cat} }`);
      out.push(`        set_variable = { name = ama_pick_raw_power value = ama_power_${u.key}_value }`);
      out.push(`        set_variable = { name = ama_pick_siege value = 0 }`);
      out.push(`        if = { limit = { has_variable = ama_rt_siege_${u.id} } set_variable = { name = ama_pick_siege value = var:ama_rt_siege_${u.id} } }`);
      out.push(`        set_variable = { name = ama_pick_cost value = ama_pick_cost_value }`);
      out.push(`        if = {`);
      out.push(`            limit = { var:ama_pick_mode = 0 var:ama_pick_tight = 1 }`);
      out.push(`            set_variable = { name = ama_pick_score value = ama_smart_val_${u.key}_value }`);
      out.push(`        }`);
      out.push(`        else = {`);
      out.push(`            set_variable = { name = ama_pick_score value = var:ama_pick_raw_power }`);
      out.push(`        }`);
      out.push(`        change_variable = { name = ama_pick_score multiply = ama_cat_mult_${u.cat}_value }`);
      out.push(`        ama_pick_commit_candidate_effect = yes`);
      out.push(`    }`);
    }
    out.push(`}`);
  }

  return out.join('\r\n') + '\r\n';
}

// ============================================================================
// 4. Generate common/scripted_effects/ama_selection.txt
// ============================================================================
function buildSelection() {
  const out = [];
  out.push('# ==============================================================================');
  out.push('# Army Development Assistant v0.14.0 - Smart Selection, Expansion & Swap');
  out.push('# ==============================================================================');
  out.push('');
  out.push('ama_clear_candidate_effect = {');
  out.push('    remove_variable = ama_candidate');
  out.push('    remove_variable = ama_candidate_regiment');
  out.push('    remove_variable = ama_candidate_title');
  out.push('    set_variable = { name = ama_candidate_source value = 0 }');
  out.push('    set_variable = { name = ama_quote_source value = 0 }');
  out.push('    set_variable = { name = ama_best_rank value = 999999 }');
  out.push('}');
  out.push('');

  // Identify regiment helper (sets ama_id_type, ama_id_cat, ama_id_power, ama_id_siege + runs quote)
  out.push('# Character scope; expects scope:ama_id_reg and var:ama_quote_source to be set.');
  out.push('ama_identify_and_quote_regiment_effect = {');
  out.push('    set_variable = { name = ama_id_type value = 0 }');
  out.push('    set_variable = { name = ama_id_cat value = 0 }');
  out.push('    set_variable = { name = ama_id_power value = 0 }');
  out.push('    set_variable = { name = ama_id_siege value = 0 }');
  for (let i = 0; i < units.length; i++) {
    const u = units[i];
    const kw = i === 0 ? 'if' : 'else_if';
    out.push(`    ${kw} = { limit = { scope:ama_id_reg = { is_maa_type = ${u.key} } }`);
    out.push(`        set_variable = { name = ama_id_type value = ${u.id} }`);
    out.push(`        set_variable = { name = ama_id_cat value = ${u.cat} }`);
    out.push(`        set_variable = { name = ama_id_power value = ama_power_${u.key}_value }`);
    if (u.isSiege) {
      out.push(`        if = { limit = { has_variable = ama_rt_siege_${u.id} } set_variable = { name = ama_id_siege value = var:ama_rt_siege_${u.id} } }`);
    }
    out.push(`        ama_quote_${u.id}_effect = yes`);
    out.push(`    }`);
  }
  out.push('}');
  out.push('');

  // Personal siege picker
  out.push('ama_pick_all_siege_personal_effect = {');
  out.push('    ama_pick_reset_effect = yes');
  out.push('    set_variable = { name = ama_quote_source value = 0 }');
  out.push('    set_variable = { name = ama_pick_mode value = 1 }');
  for (const u of siegeUnits) {
    out.push(`    if = { limit = { can_create_maa = ${u.key} } ama_pick_${u.id}_effect = yes }`);
  }
  out.push('}');
  out.push('');

  // Personal combat picker
  out.push('ama_pick_all_combat_personal_effect = {');
  out.push('    ama_pick_reset_effect = yes');
  out.push('    set_variable = { name = ama_quote_source value = 0 }');
  for (const u of combatUnits) {
    out.push(`    if = { limit = { can_create_maa = ${u.key} } ama_pick_${u.id}_effect = yes }`);
  }
  out.push('}');
  out.push('');

  // Title siege picker (expects scope:ama_scanned_title)
  out.push('ama_pick_all_siege_title_effect = {');
  out.push('    ama_pick_reset_effect = yes');
  out.push('    set_variable = { name = ama_quote_source value = 1 }');
  out.push('    set_variable = { name = ama_pick_mode value = 1 }');
  for (const u of siegeUnits) {
    out.push(`    if = { limit = { scope:ama_scanned_title = { can_create_title_maa = ${u.key} } } ama_pick_${u.id}_effect = yes }`);
  }
  out.push('}');
  out.push('');

  // Title combat picker (expects scope:ama_scanned_title)
  out.push('ama_pick_all_combat_title_effect = {');
  out.push('    ama_pick_reset_effect = yes');
  out.push('    set_variable = { name = ama_quote_source value = 1 }');
  for (const u of combatUnits) {
    out.push(`    if = { limit = { scope:ama_scanned_title = { can_create_title_maa = ${u.key} } } ama_pick_${u.id}_effect = yes }`);
  }
  out.push('}');
  out.push('');

  // Smart Personal Create
  out.push('ama_find_create_effect = {');
  out.push('    if = {');
  out.push('        limit = { maa_regiments_count < maa_regiments_max_count }');
  out.push('        ama_recalculate_plan_effect = yes');
  out.push('        set_variable = { name = ama_quote_source value = 0 }');
  out.push('        set_variable = { name = ama_pick_tight value = 0 }');
  out.push('        if = { limit = { ama_smart_economy_tight_trigger = yes } set_variable = { name = ama_pick_tight value = 1 } }');
  out.push('        set_variable = { name = ama_hold_for_siege value = 0 }');
  out.push('        # Step 1: Guarantee siege quota (1 early, 2 when cap >= 5 or total slots >= 6)');
  out.push('        if = {');
  out.push('            limit = { var:ama_plan_siege < var:ama_plan_siege_target }');
  out.push('            if = { limit = { var:ama_plan_siege = 0 } set_variable = { name = ama_pick_require_affordable value = 0 } }');
  out.push('            else = { set_variable = { name = ama_pick_require_affordable value = 1 } }');
  out.push('            ama_pick_all_siege_personal_effect = yes');
  out.push('            if = {');
  out.push('                limit = { var:ama_pick_best_type > 0 var:ama_pick_best_affordable = 1 }');
  out.push('                set_variable = { name = ama_candidate value = var:ama_pick_best_type }');
  out.push('                set_variable = { name = ama_candidate_mode value = 1 }');
  out.push('                set_variable = { name = ama_candidate_category value = 10 }');
  out.push('                set_variable = { name = ama_candidate_source value = 0 }');
  out.push('            }');
  out.push('            else_if = {');
  out.push('                limit = { var:ama_plan_siege = 0 var:ama_pick_best_type > 0 }');
  out.push('                # Wait briefly for first unlocked siege regiment instead of burning the slot');
  out.push('                set_variable = { name = ama_hold_for_siege value = 1 }');
  out.push('            }');
  out.push('        }');
  out.push('        # Step 2: Best adaptive combat regiment across all 10 combat categories');
  out.push('        if = {');
  out.push('            limit = { NOT = { has_variable = ama_candidate } var:ama_hold_for_siege = 0 }');
  out.push('            set_variable = { name = ama_pick_mode value = 0 }');
  out.push('            set_variable = { name = ama_pick_require_affordable value = 0 }');
  out.push('            ama_pick_all_combat_personal_effect = yes');
  out.push('            if = {');
  out.push('                limit = { var:ama_pick_best_type > 0 var:ama_pick_best_affordable = 1 }');
  out.push('                set_variable = { name = ama_candidate value = var:ama_pick_best_type }');
  out.push('                set_variable = { name = ama_candidate_mode value = 1 }');
  out.push('                set_variable = { name = ama_candidate_category value = var:ama_pick_best_cat }');
  out.push('                set_variable = { name = ama_candidate_source value = 0 }');
  out.push('            }');
  out.push('        }');
  out.push('    }');
  out.push('}');
  out.push('');

  // Smart Title Create
  out.push('ama_find_title_create_effect = {');
  out.push('    save_scope_as = ama_owner');
  out.push('    ama_recalculate_plan_effect = yes');
  out.push('    set_variable = { name = ama_title_best_free value = 0 }');
  out.push('    every_held_title = {');
  out.push('        limit = { ama_title_capacity_safe_trigger = yes ama_rule_title_candidate_trigger = yes }');
  out.push('        save_scope_as = ama_scanned_title');
  out.push('        save_scope_value_as = { name = ama_scanned_free value = ama_title_free_slots_value }');
  out.push('        scope:ama_owner = {');
  out.push('            if = {');
  out.push('                limit = { scope:ama_scanned_free > var:ama_title_best_free }');
  out.push('                set_variable = { name = ama_quote_source value = 1 }');
  out.push('                set_variable = { name = ama_pick_tight value = 0 }');
  out.push('                if = { limit = { ama_smart_economy_tight_trigger = yes } set_variable = { name = ama_pick_tight value = 1 } }');
  out.push('                # Only recruit siege on a title if empire has 0 siege AND personal create cannot provide it.');
  out.push('                if = {');
  out.push('                    limit = {');
  out.push('                        var:ama_plan_siege = 0');
  out.push('                        OR = { var:ama_create_enabled = 0 maa_regiments_count >= maa_regiments_max_count }');
  out.push('                    }');
  out.push('                    set_variable = { name = ama_pick_require_affordable value = 1 }');
  out.push('                    ama_pick_all_siege_title_effect = yes');
  out.push('                    if = {');
  out.push('                        limit = { var:ama_pick_best_type > 0 var:ama_pick_best_affordable = 1 }');
  out.push('                        set_variable = { name = ama_title_best_free value = scope:ama_scanned_free }');
  out.push('                        set_variable = { name = ama_candidate value = var:ama_pick_best_type }');
  out.push('                        set_variable = { name = ama_candidate_mode value = 1 }');
  out.push('                        set_variable = { name = ama_candidate_category value = 10 }');
  out.push('                        set_variable = { name = ama_candidate_source value = 1 }');
  out.push('                        set_variable = { name = ama_candidate_title value = scope:ama_scanned_title }');
  out.push('                    }');
  out.push('                }');
  out.push('                if = {');
  out.push('                    limit = { scope:ama_scanned_free > var:ama_title_best_free }');
  out.push('                    set_variable = { name = ama_pick_mode value = 0 }');
  out.push('                    set_variable = { name = ama_pick_require_affordable value = 0 }');
  out.push('                    ama_pick_all_combat_title_effect = yes');
  out.push('                    if = {');
  out.push('                        limit = { var:ama_pick_best_type > 0 var:ama_pick_best_affordable = 1 }');
  out.push('                        set_variable = { name = ama_title_best_free value = scope:ama_scanned_free }');
  out.push('                        set_variable = { name = ama_candidate value = var:ama_pick_best_type }');
  out.push('                        set_variable = { name = ama_candidate_mode value = 1 }');
  out.push('                        set_variable = { name = ama_candidate_category value = var:ama_pick_best_cat }');
  out.push('                        set_variable = { name = ama_candidate_source value = 1 }');
  out.push('                        set_variable = { name = ama_candidate_title value = scope:ama_scanned_title }');
  out.push('                    }');
  out.push('                }');
  out.push('            }');
  out.push('        }');
  out.push('    }');
  out.push('}');
  out.push('');

  // Smart Personal Expand (single pass over owned regular regiments, stepped lowest-rank first!)
  out.push('ama_find_expand_effect = {');
  out.push('    set_variable = { name = ama_quote_source value = 0 }');
  out.push('    save_scope_as = ama_owner');
  out.push('    every_maa_regiment = {');
  out.push('        limit = { ama_regular_trigger = yes ama_size_not_blocked_trigger = yes can_upgrade_maa = yes is_raised = no is_maa_in_combat = no }');
  out.push('        save_scope_as = ama_id_reg');
  out.push('        save_scope_value_as = { name = ama_scanned_rank value = ama_expand_rank_value }');
  out.push('        scope:ama_owner = {');
  out.push('            if = {');
  out.push('                limit = { scope:ama_scanned_rank < var:ama_best_rank }');
  out.push('                set_variable = { name = ama_quote_source value = 0 }');
  out.push('                ama_identify_and_quote_regiment_effect = yes');
  out.push('                if = {');
  out.push('                    limit = { var:ama_id_type > 0 ama_affordable_trigger = yes }');
  out.push('                    set_variable = { name = ama_best_rank value = scope:ama_scanned_rank }');
  out.push('                    set_variable = { name = ama_candidate value = var:ama_id_type }');
  out.push('                    set_variable = { name = ama_candidate_mode value = 2 }');
  out.push('                    set_variable = { name = ama_candidate_category value = var:ama_id_cat }');
  out.push('                    set_variable = { name = ama_candidate_source value = 0 }');
  out.push('                    set_variable = { name = ama_candidate_regiment value = scope:ama_id_reg }');
  out.push('                }');
  out.push('            }');
  out.push('        }');
  out.push('    }');
  out.push('}');
  out.push('');

  // Smart Title Expand (single pass over owned-and-controlled title regiments!)
  out.push('ama_find_title_expand_effect = {');
  out.push('    save_scope_as = ama_owner');
  out.push('    every_held_title = {');
  out.push('        limit = { ama_title_owned_trigger = yes }');
  out.push('        save_scope_as = ama_scanned_title');
  out.push('        every_owned_title_maa_regiment = {');
  out.push('            limit = { ama_title_expandable_trigger = yes }');
  out.push('            save_scope_as = ama_id_reg');
  out.push('            save_scope_value_as = { name = ama_scanned_rank value = ama_expand_rank_value }');
  out.push('            scope:ama_owner = {');
  out.push('                if = {');
  out.push('                    limit = { scope:ama_scanned_rank < var:ama_best_rank }');
  out.push('                    set_variable = { name = ama_quote_source value = 1 }');
  out.push('                    ama_identify_and_quote_regiment_effect = yes');
  out.push('                    if = {');
  out.push('                        limit = { var:ama_id_type > 0 ama_affordable_trigger = yes }');
  out.push('                        set_variable = { name = ama_best_rank value = scope:ama_scanned_rank }');
  out.push('                        set_variable = { name = ama_candidate value = var:ama_id_type }');
  out.push('                        set_variable = { name = ama_candidate_mode value = 2 }');
  out.push('                        set_variable = { name = ama_candidate_category value = var:ama_id_cat }');
  out.push('                        set_variable = { name = ama_candidate_source value = 1 }');
  out.push('                        set_variable = { name = ama_candidate_title value = scope:ama_scanned_title }');
  out.push('                        set_variable = { name = ama_candidate_regiment value = scope:ama_id_reg }');
  out.push('                    }');
  out.push('                }');
  out.push('            }');
  out.push('        }');
  out.push('    }');
  out.push('}');
  out.push('');

  // Helper to temporarily adjust ama_cat_owned_<c> during swap evaluation
  out.push('ama_cat_owned_adjust_effect = {');
  for (let c = 1; c <= 11; c++) {
    const kw = c === 1 ? 'if' : 'else_if';
    out.push(`    ${kw} = { limit = { $CAT_VAR$ = ${c} has_variable = ama_cat_owned_${c} } change_variable = { name = ama_cat_owned_${c} add = $DELTA$ } }`);
  }
  out.push('}');
  out.push('');

  // Smart Swap: Find an outdated regiment worth upgrading (Mode 1 = Safe, Mode 2 = Full)
  out.push('ama_smart_swap_eval_one_effect = {');
  out.push('    # Expects scope:ama_id_reg, var:ama_swap_cand_source (0/1), and scope:ama_scanned_title if source=1');
  out.push('    set_variable = { name = ama_quote_source value = var:ama_swap_cand_source }');
  out.push('    ama_identify_and_quote_regiment_effect = yes');
  out.push('    if = {');
  out.push('        limit = { var:ama_id_type > 0 }');
  out.push('        set_variable = { name = ama_swap_old_type value = var:ama_id_type }');
  out.push('        set_variable = { name = ama_swap_old_cat value = var:ama_id_cat }');
  out.push('        set_variable = { name = ama_swap_old_power value = var:ama_id_power }');
  out.push('        set_variable = { name = ama_swap_old_siege value = var:ama_id_siege }');
  out.push('        if = {');
  out.push('            limit = { var:ama_swap_old_cat = 10 }');
  out.push('            # Siege swap: always upgrade to strictly higher siege value when affordable');
  out.push('            set_variable = { name = ama_pick_require_affordable value = 1 }');
  out.push('            set_variable = { name = ama_pick_tight value = 0 }');
  out.push('            if = { limit = { var:ama_swap_cand_source = 0 } ama_pick_all_siege_personal_effect = yes }');
  out.push('            else = { ama_pick_all_siege_title_effect = yes }');
  out.push('            if = {');
  out.push('                limit = {');
  out.push('                    var:ama_pick_best_type > 0');
  out.push('                    var:ama_pick_best_type != var:ama_swap_old_type');
  out.push('                    var:ama_pick_best_affordable = 1');
  out.push('                    var:ama_pick_best_siege > var:ama_swap_old_siege');
  out.push('                }');
  out.push('                set_variable = { name = ama_swap_found value = 1 }');
  out.push('                set_variable = { name = ama_swap_old_reg value = scope:ama_id_reg }');
  out.push('                set_variable = { name = ama_swap_source value = var:ama_swap_cand_source }');
  out.push('                set_variable = { name = ama_swap_new_type value = var:ama_pick_best_type }');
  out.push('                set_variable = { name = ama_swap_new_cat value = 10 }');
  out.push('                if = { limit = { var:ama_swap_cand_source = 1 } set_variable = { name = ama_swap_title value = scope:ama_scanned_title } }');
  out.push('            }');
  out.push('        }');
  out.push('        else_if = {');
  out.push('            limit = {');
  out.push('                ama_smart_economy_tight_trigger = no');
  out.push('                OR = {');
  out.push('                    var:ama_replace_enabled = 2');
  out.push('                    scope:ama_id_reg = { NOT = { exists = regiment_station } }');
  out.push('                }');
  out.push('            }');
  out.push('            # Combat swap: require >= 25% generational power leap & affordable (exclude old reg from its category count)');
  out.push('            ama_cat_owned_adjust_effect = { CAT_VAR = var:ama_swap_old_cat DELTA = -1 }');
  out.push('            set_variable = { name = ama_pick_mode value = 2 }');
  out.push('            set_variable = { name = ama_pick_require_affordable value = 1 }');
  out.push('            set_variable = { name = ama_pick_tight value = 0 }');
  out.push('            if = { limit = { var:ama_swap_cand_source = 0 } ama_pick_all_combat_personal_effect = yes }');
  out.push('            else = { ama_pick_all_combat_title_effect = yes }');
  out.push('            ama_cat_owned_adjust_effect = { CAT_VAR = var:ama_swap_old_cat DELTA = 1 }');
  out.push('            if = {');
  out.push('                limit = {');
  out.push('                    var:ama_pick_best_type > 0');
  out.push('                    var:ama_pick_best_type != var:ama_swap_old_type');
  out.push('                    var:ama_pick_best_affordable = 1');
  out.push('                    var:ama_pick_best_raw_power >= ama_swap_power_threshold_value');
  out.push('                }');
  out.push('                set_variable = { name = ama_swap_found value = 1 }');
  out.push('                set_variable = { name = ama_swap_old_reg value = scope:ama_id_reg }');
  out.push('                set_variable = { name = ama_swap_source value = var:ama_swap_cand_source }');
  out.push('                set_variable = { name = ama_swap_new_type value = var:ama_pick_best_type }');
  out.push('                set_variable = { name = ama_swap_new_cat value = var:ama_pick_best_cat }');
  out.push('                if = { limit = { var:ama_swap_cand_source = 1 } set_variable = { name = ama_swap_title value = scope:ama_scanned_title } }');
  out.push('            }');
  out.push('        }');
  out.push('    }');
  out.push('}');
  out.push('');

  out.push('ama_smart_swap_find_effect = {');
  out.push('    set_variable = { name = ama_swap_found value = 0 }');
  out.push('    remove_variable = ama_swap_old_reg');
  out.push('    remove_variable = ama_swap_title');
  out.push('    if = {');
  out.push('        limit = { ama_swap_allowed_trigger = yes var:ama_repl_done = 0 }');
  out.push('        save_scope_as = ama_owner');
  out.push('        ama_recalculate_plan_effect = yes');
  out.push('        if = {');
  out.push('            limit = { var:ama_create_enabled = 1 }');
  out.push('            every_maa_regiment = {');
  out.push('                limit = {');
  out.push('                    ama_regular_trigger = yes is_raised = no is_maa_in_combat = no maa_size > 0');
  out.push('                    scope:ama_owner = { var:ama_swap_found = 0 }');
  out.push('                }');
  out.push('                save_scope_as = ama_id_reg');
  out.push('                scope:ama_owner = {');
  out.push('                    set_variable = { name = ama_swap_cand_source value = 0 }');
  out.push('                    ama_smart_swap_eval_one_effect = yes');
  out.push('                }');
  out.push('            }');
  out.push('        }');
  out.push('        if = {');
  out.push('            limit = { var:ama_title_create_enabled = 1 var:ama_swap_found = 0 }');
  out.push('            every_held_title = {');
  out.push('                limit = { ama_title_owned_trigger = yes tier >= tier_county }');
  out.push('                save_scope_as = ama_scanned_title');
  out.push('                every_owned_title_maa_regiment = {');
  out.push('                    limit = {');
  out.push('                        ama_title_regular_trigger = yes is_regular_maa_regiment = yes');
  out.push('                        exists = regiment_owning_title exists = regiment_controlling_title');
  out.push('                        regiment_owning_title = regiment_controlling_title');
  out.push('                        regiment_owning_title = scope:ama_scanned_title');
  out.push('                        is_raised = no is_maa_in_combat = no maa_size > 0');
  out.push('                        scope:ama_owner = { var:ama_swap_found = 0 }');
  out.push('                    }');
  out.push('                    save_scope_as = ama_id_reg');
  out.push('                    scope:ama_owner = {');
  out.push('                        set_variable = { name = ama_swap_cand_source value = 1 }');
  out.push('                        ama_smart_swap_eval_one_effect = yes');
  out.push('                    }');
  out.push('                }');
  out.push('            }');
  out.push('        }');
  out.push('    }');
  out.push('}');
  out.push('');

  out.push('ama_smart_swap_commit_effect = {');
  out.push('    if = {');
  out.push('        limit = { var:ama_swap_found = 1 exists = var:ama_swap_old_reg }');
  out.push('        save_scope_as = ama_owner');
  out.push('        set_variable = { name = ama_repl_done value = 1 }');
  out.push('        var:ama_swap_old_reg = { destroy_maa_regiment = yes }');
  out.push('        if = {');
  out.push('            limit = { ama_swap_old_retired_trigger = yes }');
  out.push('            set_variable = { name = ama_candidate value = var:ama_swap_new_type }');
  out.push('            set_variable = { name = ama_candidate_mode value = 1 }');
  out.push('            set_variable = { name = ama_candidate_category value = var:ama_swap_new_cat }');
  out.push('            set_variable = { name = ama_candidate_source value = var:ama_swap_source }');
  out.push('            remove_variable = ama_candidate_title');
  out.push('            if = { limit = { var:ama_swap_source = 1 exists = var:ama_swap_title }');
  out.push('                set_variable = { name = ama_candidate_title value = var:ama_swap_title }');
  out.push('            }');
  out.push('            ama_commit_effect = yes');
  out.push('            if = { limit = { has_variable = ama_sync_ok } set_variable = { name = ama_last_mode value = 3 } }');
  out.push('        }');
  out.push('        else = {');
  out.push('            # Slot will free next tick; continue tomorrow without charging.');
  out.push('            ama_queue_continue_effect = yes');
  out.push('        }');
  out.push('        remove_variable = ama_swap_old_reg');
  out.push('        remove_variable = ama_swap_title');
  out.push('        set_variable = { name = ama_swap_found value = 0 }');
  out.push('    }');
  out.push('}');
  out.push('');

  out.push('ama_refresh_title_availability_effect = {');
  out.push('    save_scope_as = ama_owner');
  out.push('    set_variable = { name = ama_titles_available value = 0 }');
  out.push('    if = {');
  out.push('        limit = {');
  out.push('            any_held_title = {');
  out.push('                ama_title_owned_trigger = yes');
  out.push('                tier >= tier_county');
  out.push('                ama_rule_title_candidate_trigger = yes');
  out.push('            }');
  out.push('        }');
  out.push('        set_variable = { name = ama_titles_available value = 1 }');
  out.push('    }');
  out.push('}');

  return out.join('\r\n') + '\r\n';
}

// ============================================================================
// 5. Generate common/scripted_effects/ama_transactions.txt
// ============================================================================
function buildTransactions() {
  const out = [];
  out.push('# ==============================================================================');
  out.push('# Army Development Assistant v0.14.0 - Transactions, Smart Loop & Size Reader');
  out.push('# ==============================================================================');
  out.push('');
  out.push('ama_pay_effect = {');
  out.push('    set_variable = { name = ama_paid_gold value = var:ama_pay_gold }');
  out.push('    if = { limit = { var:ama_paid_gold > 0 } remove_short_term_gold = var:ama_paid_gold }');
  out.push('    set_variable = { name = ama_paid_treasury value = var:ama_pay_treasury }');
  out.push('    if = { limit = { var:ama_paid_treasury > 0 } remove_treasury = var:ama_paid_treasury }');
  out.push('    set_variable = { name = ama_paid_prestige value = var:ama_pay_prestige }');
  out.push('    if = { limit = { var:ama_paid_prestige > 0 } add_prestige_no_experience = { value = var:ama_paid_prestige multiply = -1 } }');
  out.push('    set_variable = { name = ama_paid_piety value = var:ama_pay_piety }');
  out.push('    if = { limit = { var:ama_paid_piety > 0 } add_piety_no_experience = { value = var:ama_paid_piety multiply = -1 } }');
  out.push('    set_variable = { name = ama_paid_barter_goods value = var:ama_pay_barter_goods }');
  out.push('    if = { limit = { var:ama_paid_barter_goods > 0 } remove_barter_goods = var:ama_paid_barter_goods }');
  out.push('}');
  out.push('ama_refund_effect = {');
  out.push('    if = { limit = { var:ama_paid_gold > 0 } add_gold = var:ama_paid_gold }');
  out.push('    if = { limit = { var:ama_paid_treasury > 0 } add_treasury = var:ama_paid_treasury }');
  out.push('    if = { limit = { var:ama_paid_prestige > 0 } add_prestige_no_experience = var:ama_paid_prestige }');
  out.push('    if = { limit = { var:ama_paid_piety > 0 } add_piety_no_experience = var:ama_paid_piety }');
  out.push('    if = { limit = { var:ama_paid_barter_goods > 0 } add_barter_goods = var:ama_paid_barter_goods }');
  out.push('}');
  out.push('ama_queue_confirmation_effect = {');
  out.push('    save_scope_value_as = { name = ama_transaction_ticket value = var:ama_tx_sequence }');
  out.push('    trigger_event = { on_action = ama_confirm_transaction days = 1 }');
  out.push('}');
  out.push('ama_create_scoped_regiment_effect = {');
  out.push('    if = { limit = { $SOURCE$ = 1 }');
  out.push('        create_maa_regiment = { type = scope:ama_recruit_type size = 1 check_can_recruit = yes title = $TITLE$ }');
  out.push('    }');
  out.push('    else = { create_maa_regiment = { type = scope:ama_recruit_type size = 1 check_can_recruit = yes } }');
  out.push('}');
  out.push('');
  out.push('ama_commit_selected_effect = {');
  out.push('    if = { limit = { has_variable = ama_sync_ok } remove_variable = ama_sync_ok }');
  out.push('    if = { limit = { NOT = { has_variable = ama_upkeep_ops_done } } set_variable = { name = ama_upkeep_ops_done value = 0 } }');
  out.push('    set_variable = { name = ama_tx_type value = var:ama_candidate }');
  out.push('    set_variable = { name = ama_tx_mode value = var:ama_candidate_mode }');
  out.push('    set_variable = { name = ama_tx_wait value = 3 }');
  out.push('    change_variable = { name = ama_tx_sequence add = 1 }');
  out.push('    if = { limit = { var:ama_candidate_mode = 1 }');
  out.push('        if = { limit = { var:ama_candidate_source = 1 exists = var:ama_candidate_title }');
  out.push('            var:ama_candidate_title = { save_scope_value_as = { name = ama_sync_before value = ama_rule_owned_count_value } }');
  out.push('        }');
  out.push('        else = { save_scope_value_as = { name = ama_sync_before value = maa_regiments_count } }');
  out.push('        ama_create_scoped_regiment_effect = { SOURCE = var:ama_candidate_source TITLE = var:ama_candidate_title }');
  out.push('        if = { limit = { var:ama_candidate_source = 1 exists = var:ama_candidate_title }');
  out.push('            var:ama_candidate_title = { save_scope_value_as = { name = ama_sync_after value = ama_rule_owned_count_value } }');
  out.push('        }');
  out.push('        else = { save_scope_value_as = { name = ama_sync_after value = maa_regiments_count } }');
  out.push('        if = { limit = { scope:ama_sync_after > scope:ama_sync_before }');
  out.push('            ama_pay_effect = yes');
  out.push('            set_variable = { name = ama_last_type value = var:ama_tx_type }');
  out.push('            set_variable = { name = ama_last_mode value = var:ama_tx_mode }');
  out.push('            set_variable = { name = ama_origin_cursor value = var:ama_tx_source }');
  out.push('            set_variable = { name = ama_status value = 2 }');
  out.push('            change_variable = { name = ama_upkeep_ops_done add = 1 }');
  out.push('            change_variable = { name = ama_month_done add = 1 }');
  out.push('            set_variable = { name = ama_remaining value = ama_monthly_remaining_value }');
  out.push('            ama_recalculate_plan_effect = yes');
  out.push('            set_variable = ama_sync_ok');
  out.push('        }');
  out.push('        else = {');
  out.push('            set_variable = ama_tx_pending');
  out.push('            ama_pay_effect = yes');
  out.push('            set_variable = { name = ama_status value = 1 }');
  out.push('            ama_queue_confirmation_effect = yes');
  out.push('        }');
  out.push('    }');
  out.push('    else = {');
  out.push('        set_variable = { name = ama_tx_regiment value = var:ama_candidate_regiment }');
  out.push('        var:ama_tx_regiment = {');
  out.push('            save_scope_value_as = { name = ama_size_before value = maa_size }');
  out.push('            change_maa_regiment_size = { size = 1 }');
  out.push('        }');
  out.push('        set_variable = { name = ama_before_size value = scope:ama_size_before }');
  out.push('        if = { limit = { var:ama_tx_regiment = { maa_size > scope:ama_size_before } }');
  out.push('            # Stepped expansion (+1 per cycle step so all regiments level up evenly)');
  out.push('            ama_pay_effect = yes');
  out.push('            set_variable = { name = ama_last_type value = var:ama_tx_type }');
  out.push('            set_variable = { name = ama_last_mode value = var:ama_tx_mode }');
  out.push('            set_variable = { name = ama_origin_cursor value = var:ama_tx_source }');
  out.push('            set_variable = { name = ama_status value = 2 }');
  out.push('            change_variable = { name = ama_upkeep_ops_done add = 1 }');
  out.push('            change_variable = { name = ama_month_done add = 1 }');
  out.push('            set_variable = { name = ama_remaining value = ama_monthly_remaining_value }');
  out.push('            set_variable = ama_sync_ok');
  out.push('        }');
  out.push('        else = {');
  out.push('            set_variable = ama_tx_pending');
  out.push('            ama_pay_effect = yes');
  out.push('            set_variable = { name = ama_status value = 1 }');
  out.push('            ama_queue_confirmation_effect = yes');
  out.push('        }');
  out.push('    }');
  out.push('}');
  out.push('');

  // Clean 103-unit ama_commit_effect (NO obsolete ama_target_* or ama_tc_plan_* blockers!)
  out.push('ama_commit_effect = {');
  out.push('    if = { limit = { ama_can_check_trigger = yes has_variable = ama_candidate }');
  out.push('        save_scope_as = ama_owner');
  out.push('        set_variable = { name = ama_quote_source value = var:ama_candidate_source }');
  for (let i = 0; i < units.length; i++) {
    const u = units[i];
    const kw = i === 0 ? 'if' : 'else_if';
    out.push(`        ${kw} = { limit = { var:ama_candidate = ${u.id} }`);
    out.push(`            ama_quote_${u.id}_effect = yes`);
    out.push(`            if = {`);
    out.push(`                limit = {`);
    out.push(`                    ama_affordable_trigger = yes`);
    out.push(`                    OR = {`);
    out.push(`                        AND = {`);
    out.push(`                            var:ama_candidate_mode = 1`);
    out.push(`                            OR = {`);
    out.push(`                                AND = { var:ama_candidate_source = 0 var:ama_create_enabled = 1 can_create_maa = ${u.key} maa_regiments_count < maa_regiments_max_count }`);
    out.push(`                                AND = {`);
    out.push(`                                    var:ama_candidate_source = 1 var:ama_title_create_enabled = 1`);
    out.push(`                                    ama_title_create_available_trigger = yes exists = var:ama_candidate_title`);
    out.push(`                                    var:ama_candidate_title = { holder = scope:ama_owner ama_title_capacity_safe_trigger = yes can_create_title_maa = ${u.key} }`);
    out.push(`                                }`);
    out.push(`                            }`);
    out.push(`                        }`);
    out.push(`                        AND = {`);
    out.push(`                            var:ama_candidate_mode = 2 exists = var:ama_candidate_regiment ama_size_grant_trigger = yes`);
    out.push(`                            var:ama_candidate_regiment = {`);
    out.push(`                                is_maa_type = ${u.key} can_upgrade_maa = yes is_raised = no is_maa_in_combat = no`);
    out.push(`                                OR = {`);
    out.push(`                                    AND = { scope:ama_owner = { var:ama_candidate_source = 0 var:ama_expand_enabled = 1 any_maa_regiment = { this = scope:ama_size_object } } ama_regular_trigger = yes }`);
    out.push(`                                    AND = { scope:ama_owner = { var:ama_candidate_source = 1 var:ama_title_expand_enabled = 1 } ama_title_expandable_trigger = yes regiment_owning_title = scope:ama_owner.var:ama_candidate_title }`);
    out.push(`                                }`);
    out.push(`                            }`);
    out.push(`                        }`);
    out.push(`                    }`);
    out.push(`                }`);
    out.push(`                set_variable = { name = ama_before_count value = ama_count_type_${u.key}_value }`);
    out.push(`                set_variable = { name = ama_tx_source value = var:ama_candidate_source }`);
    out.push(`                remove_variable = ama_tx_title`);
    out.push(`                if = { limit = { var:ama_candidate_source = 1 }`);
    out.push(`                    set_variable = { name = ama_tx_title value = var:ama_candidate_title }`);
    out.push(`                    var:ama_candidate_title = { save_scope_value_as = { name = ama_title_before_count value = ama_title_count_type_${u.key}_value } }`);
    out.push(`                    set_variable = { name = ama_before_count value = scope:ama_title_before_count }`);
    out.push(`                }`);
    out.push(`                men_at_arms:${u.key} = { save_scope_as = ama_recruit_type }`);
    out.push(`                ama_commit_selected_effect = yes`);
    out.push(`                clear_saved_scope = ama_recruit_type`);
    out.push(`            }`);
    out.push(`        }`);
  }
  out.push('    }');
  out.push('}');
  out.push('');

  // Clean 103-unit ama_confirm_effect (fallback async confirmation & refund safety)
  out.push('ama_confirm_effect = {');
  out.push('    if = { limit = { has_variable = ama_tx_pending exists = scope:ama_transaction_ticket scope:ama_transaction_ticket = var:ama_tx_sequence }');
  out.push('        if = { limit = { ama_player_trigger = no }');
  out.push('            remove_variable = ama_tx_pending');
  out.push('            set_variable = { name = ama_status value = 6 }');
  out.push('            set_variable = { name = ama_remaining value = 0 }');
  out.push('        }');
  out.push('        else = {');
  out.push('            set_variable = { name = ama_tx_confirmed value = 0 }');
  out.push('            if = { limit = { var:ama_tx_mode = 1 }');
  out.push('                set_variable = { name = ama_after_count value = 0 }');
  for (let i = 0; i < units.length; i++) {
    const u = units[i];
    const kw = i === 0 ? 'if' : 'else_if';
    out.push(`                ${kw} = { limit = { var:ama_tx_type = ${u.id} }`);
    out.push(`                    if = { limit = { var:ama_tx_source = 1 exists = var:ama_tx_title }`);
    out.push(`                        var:ama_tx_title = { save_scope_value_as = { name = ama_title_after_count value = ama_title_count_type_${u.key}_value } }`);
    out.push(`                        set_variable = { name = ama_after_count value = scope:ama_title_after_count }`);
    out.push(`                    }`);
    out.push(`                    else = { set_variable = { name = ama_after_count value = ama_count_type_${u.key}_value } }`);
    out.push(`                }`);
  }
  out.push('                if = { limit = { var:ama_after_count > var:ama_before_count } set_variable = { name = ama_tx_confirmed value = 1 } }');
  out.push('            }');
  out.push('            else_if = { limit = { var:ama_tx_mode = 2 exists = var:ama_tx_regiment var:ama_tx_regiment = { maa_size > root.var:ama_before_size } }');
  out.push('                set_variable = { name = ama_tx_confirmed value = 1 }');
  out.push('            }');
  out.push('            if = { limit = { var:ama_tx_confirmed = 1 }');
  out.push('                remove_variable = ama_tx_pending');
  out.push('                set_variable = { name = ama_last_type value = var:ama_tx_type }');
  out.push('                set_variable = { name = ama_last_mode value = var:ama_tx_mode }');
  out.push('                set_variable = { name = ama_origin_cursor value = var:ama_tx_source }');
  out.push('                set_variable = { name = ama_status value = 2 }');
  out.push('                change_variable = { name = ama_upkeep_ops_done add = 1 }');
  out.push('                change_variable = { name = ama_month_done add = 1 }');
  out.push('                set_variable = { name = ama_remaining value = ama_monthly_remaining_value }');
  out.push('                ama_recalculate_plan_effect = yes');
  out.push('                if = { limit = { ama_active_trigger = yes var:ama_remaining > 0 } ama_step_effect = yes }');
  out.push('                else_if = { limit = { var:ama_remaining <= 0 } set_variable = { name = ama_status value = 12 } }');
  out.push('            }');
  out.push('            else_if = { limit = { var:ama_tx_wait > 1 }');
  out.push('                change_variable = { name = ama_tx_wait subtract = 1 }');
  out.push('                ama_queue_confirmation_effect = yes');
  out.push('            }');
  out.push('            else = {');
  out.push('                remove_variable = ama_tx_pending');
  out.push('                ama_refund_effect = yes');
  out.push('                set_variable = { name = ama_status value = 5 }');
  out.push('                set_variable = { name = ama_remaining value = 0 }');
  out.push('            }');
  out.push('        }');
  out.push('    }');
  out.push('}');
  out.push('');

  // Main Smart Orchestration Loop
  out.push('ama_step_scored_effect = {');
  out.push('    if = { limit = { NOT = { has_variable = ama_upkeep_ops_done } } set_variable = { name = ama_upkeep_ops_done value = 0 } }');
  out.push('    if = { limit = { has_variable = ama_batch_stop } remove_variable = ama_batch_stop }');
  out.push('    while = {');
  out.push('        count = 32');
  out.push('        limit = {');
  out.push('            NOT = { has_variable = ama_batch_stop }');
  out.push('            ama_can_check_trigger = yes');
  out.push('            var:ama_remaining > 0');
  out.push('        }');
  out.push('        if = { limit = { has_variable = ama_sync_ok } remove_variable = ama_sync_ok }');
  out.push('        if = {');
  out.push('            limit = { ama_upkeep_ok_trigger = no }');
  out.push('            set_variable = { name = ama_remaining value = 0 }');
  out.push('            set_variable = { name = ama_status value = 4 }');
  out.push('            set_variable = ama_batch_stop');
  out.push('        }');
  out.push('        else_if = {');
  out.push('            limit = { var:ama_upkeep_ops_done >= ama_sync_day_limit_value }');
  out.push('            set_variable = { name = ama_remaining value = 0 }');
  out.push('            ama_queue_continue_effect = yes');
  out.push('            set_variable = ama_batch_stop');
  out.push('        }');
  out.push('        else = {');
  out.push('            ama_clear_candidate_effect = yes');
  out.push('            # Phase 1: Smart Swap (max 1 per cycle, peace only, siege or >=25% power leap)');
  out.push('            ama_smart_swap_find_effect = yes');
  out.push('            if = {');
  out.push('                limit = { var:ama_swap_found = 1 }');
  out.push('                ama_smart_swap_commit_effect = yes');
  out.push('            }');
  out.push('            else = {');
  out.push('                # Phase 2: Smart Create (siege quota -> adaptive elite/value combat)');
  out.push('                if = {');
  out.push('                    limit = { OR = { var:ama_create_enabled = 1 AND = { var:ama_title_create_enabled = 1 ama_title_create_available_trigger = yes } } }');
  out.push('                    if = { limit = { var:ama_title_create_enabled = 1 ama_title_create_available_trigger = yes var:ama_origin_cursor = 0 }');
  out.push('                        ama_find_title_create_effect = yes');
  out.push('                    }');
  out.push('                    if = { limit = { var:ama_create_enabled = 1 NOT = { has_variable = ama_candidate } }');
  out.push('                        ama_find_create_effect = yes');
  out.push('                    }');
  out.push('                    if = { limit = { var:ama_title_create_enabled = 1 ama_title_create_available_trigger = yes NOT = { has_variable = ama_candidate } }');
  out.push('                        ama_find_title_create_effect = yes');
  out.push('                    }');
  out.push('                }');
  out.push('                # Phase 3: Smart Stepped Expand (all regular regiments, smallest first)');
  out.push('                if = {');
  out.push('                    limit = { OR = { var:ama_expand_enabled = 1 var:ama_title_expand_enabled = 1 } NOT = { has_variable = ama_candidate } }');
  out.push('                    if = { limit = { var:ama_title_expand_enabled = 1 var:ama_origin_cursor = 0 }');
  out.push('                        ama_find_title_expand_effect = yes');
  out.push('                    }');
  out.push('                    if = { limit = { var:ama_expand_enabled = 1 NOT = { has_variable = ama_candidate } }');
  out.push('                        ama_find_expand_effect = yes');
  out.push('                    }');
  out.push('                    if = { limit = { var:ama_title_expand_enabled = 1 NOT = { has_variable = ama_candidate } }');
  out.push('                        ama_find_title_expand_effect = yes');
  out.push('                    }');
  out.push('                }');
  out.push('                if = { limit = { has_variable = ama_candidate } ama_request_effect = yes }');
  out.push('            }');
  out.push('            if = {');
  out.push('                limit = { has_variable = ama_sync_ok }');
  out.push('                remove_variable = ama_sync_ok');
  out.push('                if = {');
  out.push('                    limit = { var:ama_remaining <= 0 }');
  out.push('                    set_variable = { name = ama_status value = 12 }');
  out.push('                    set_variable = ama_batch_stop');
  out.push('                }');
  out.push('                else_if = {');
  out.push('                    limit = { var:ama_upkeep_ops_done >= ama_sync_day_limit_value }');
  out.push('                    set_variable = { name = ama_remaining value = 0 }');
  out.push('                    ama_queue_continue_effect = yes');
  out.push('                    set_variable = ama_batch_stop');
  out.push('                }');
  out.push('            }');
  out.push('            else_if = {');
  out.push('                limit = { OR = { has_variable = ama_tx_pending has_variable = ama_size_pending has_variable = ama_continue_pending var:ama_status = 10 } }');
  out.push('                set_variable = ama_batch_stop');
  out.push('            }');
  out.push('            else = {');
  out.push('                set_variable = { name = ama_remaining value = 0 }');
  out.push('                set_variable = { name = ama_status value = 3 }');
  out.push('                set_variable = ama_batch_stop');
  out.push('            }');
  out.push('        }');
  out.push('    }');
  out.push('    if = {');
  out.push('        limit = { NOT = { has_variable = ama_batch_stop } ama_can_check_trigger = yes var:ama_remaining > 0 }');
  out.push('        ama_queue_continue_effect = yes');
  out.push('    }');
  out.push('    if = { limit = { has_variable = ama_batch_stop } remove_variable = ama_batch_stop }');
  out.push('}');
  out.push('');

  // Size reader pipeline (preserved from v0.12.0, with smooth next-day continuation on 200-step cap)
  out.push('ama_size_clear_request_effect = {');
  out.push('    remove_variable = ama_size_pending');
  out.push('    clear_variable_list = ama_size_requests_0');
  out.push('    clear_variable_list = ama_size_requests_1');
  out.push('}');
  out.push('ama_size_publish_request_effect = {');
  out.push('    set_variable = ama_size_pending');
  out.push('    clear_variable_list = ama_size_requests_0');
  out.push('    clear_variable_list = ama_size_requests_1');
  out.push('    if = { limit = { var:ama_size_phase = 0 } set_variable = { name = ama_size_phase value = 1 } }');
  out.push('    else = { set_variable = { name = ama_size_phase value = 0 } }');
  out.push('    save_scope_value_as = { name = ama_size_request_ticket value = var:ama_size_ticket }');
  out.push('    if = { limit = { var:ama_size_phase = 0 }');
  out.push('        add_to_variable_list = { name = ama_size_requests_0 target = scope:ama_size_request_ticket }');
  out.push('    }');
  out.push('    else = { add_to_variable_list = { name = ama_size_requests_1 target = scope:ama_size_request_ticket } }');
  out.push('}');
  out.push('ama_size_cancel_effect = {');
  out.push('    if = { limit = { has_variable = ama_size_pending }');
  out.push('        change_variable = { name = ama_size_ticket add = 1 }');
  out.push('        set_variable = { name = ama_remaining value = 0 }');
  out.push('    }');
  out.push('    ama_size_clear_request_effect = yes');
  out.push('}');
  out.push('ama_size_queue_effect = {');
  out.push('    if = { limit = { ama_can_check_trigger = yes var:ama_candidate_mode = 2 exists = var:ama_candidate_regiment }');
  out.push('        if = { limit = { var:ama_size_skips < 120 var:ama_size_attempts < 200 }');
  out.push('            change_variable = { name = ama_size_ticket add = 1 }');
  out.push('            change_variable = { name = ama_size_attempts add = 1 }');
  out.push('            set_variable = { name = ama_size_unit value = var:ama_candidate_regiment }');
  out.push('            set_variable = { name = ama_size_type value = var:ama_candidate }');
  out.push('            set_variable = { name = ama_size_source value = var:ama_candidate_source }');
  out.push('            set_variable = { name = ama_size_category value = var:ama_candidate_category }');
  out.push('            remove_variable = ama_size_title');
  out.push('            if = { limit = { var:ama_candidate_source = 1 exists = var:ama_candidate_title }');
  out.push('                set_variable = { name = ama_size_title value = var:ama_candidate_title }');
  out.push('            }');
  out.push('            set_variable = { name = ama_size_retry value = 0 }');
  out.push('            set_variable = { name = ama_status value = 8 }');
  out.push('            ama_size_publish_request_effect = yes');
  out.push('        }');
  out.push('        else_if = { limit = { var:ama_size_skips < 120 }');
  out.push('            set_variable = { name = ama_remaining value = 0 }');
  out.push('            ama_queue_continue_effect = yes');
  out.push('        }');
  out.push('        else = {');
  out.push('            set_variable = { name = ama_status value = 10 }');
  out.push('            set_variable = { name = ama_remaining value = 0 }');
  out.push('        }');
  out.push('    }');
  out.push('}');
  out.push('ama_request_effect = {');
  out.push('    if = { limit = { ama_can_check_trigger = yes has_variable = ama_candidate }');
  out.push('        if = { limit = { var:ama_candidate_mode = 2 } ama_size_queue_effect = yes }');
  out.push('        else = { ama_commit_effect = yes }');
  out.push('    }');
  out.push('}');
  out.push('ama_size_receive_effect = {');
  out.push('    if = { limit = { ama_size_receive_trigger = yes }');
  out.push('        ama_size_clear_request_effect = yes');
  out.push('        if = { limit = { has_variable = ama_sync_ok } remove_variable = ama_sync_ok }');
  out.push('        if = { limit = { scope:ama_size_current = scope:ama_size_object.maa_size scope:ama_size_max > 0 scope:ama_size_object.ama_size_next_level_value <= scope:ama_size_max }');
  out.push('            set_variable = ama_size_authorized');
  out.push('            ama_commit_effect = yes');
  out.push('            remove_variable = ama_size_authorized');
  out.push('        }');
  out.push('        if = { limit = { has_variable = ama_sync_ok }');
  out.push('            remove_variable = ama_sync_ok');
  out.push('            if = { limit = { var:ama_remaining <= 0 } set_variable = { name = ama_status value = 12 } }');
  out.push('            else_if = { limit = { ama_upkeep_ok_trigger = no }');
  out.push('                set_variable = { name = ama_remaining value = 0 }');
  out.push('                set_variable = { name = ama_status value = 4 }');
  out.push('            }');
  out.push('            else_if = { limit = { var:ama_upkeep_ops_done >= ama_sync_day_limit_value }');
  out.push('                set_variable = { name = ama_remaining value = 0 }');
  out.push('                ama_queue_continue_effect = yes');
  out.push('            }');
  out.push('            else = {');
  out.push('                if = { limit = { OR = { scope:ama_size_object.maa_size >= scope:ama_size_max ama_affordable_trigger = no } }');
  out.push('                    add_to_variable_list = { name = ama_size_blocked target = scope:ama_size_object }');
  out.push('                }');
  out.push('                if = { limit = { ama_active_trigger = yes var:ama_remaining > 0 } ama_step_effect = yes }');
  out.push('            }');
  out.push('        }');
  out.push('        else_if = { limit = { NOT = { has_variable = ama_tx_pending } }');
  out.push('            add_to_variable_list = { name = ama_size_blocked target = scope:ama_size_object }');
  out.push('            change_variable = { name = ama_size_skips add = 1 }');
  out.push('            if = { limit = { ama_active_trigger = yes var:ama_remaining > 0 } ama_step_effect = yes }');
  out.push('        }');
  out.push('    }');
  out.push('}');
  out.push('ama_size_timeout_effect = {');
  out.push('    if = { limit = { ama_player_trigger = yes has_variable = ama_size_pending exists = scope:ama_size_timeout_ticket scope:ama_size_timeout_ticket = var:ama_size_ticket }');
  out.push('        ama_size_clear_request_effect = yes');
  out.push('        change_variable = { name = ama_size_ticket add = 1 }');
  out.push('        if = { limit = { var:ama_size_retry < 1 }');
  out.push('            change_variable = { name = ama_size_retry add = 1 }');
  out.push('            set_variable = { name = ama_status value = 8 }');
  out.push('            ama_size_publish_request_effect = yes');
  out.push('        }');
  out.push('        else = {');
  out.push('            if = { limit = { exists = var:ama_size_unit }');
  out.push('                add_to_variable_list = { name = ama_size_blocked target = var:ama_size_unit }');
  out.push('            }');
  out.push('            change_variable = { name = ama_size_skips add = 1 }');
  out.push('            change_variable = { name = ama_size_timeouts add = 1 }');
  out.push('            if = { limit = { var:ama_size_timeouts >= 3 }');
  out.push('                set_variable = { name = ama_status value = 9 }');
  out.push('                set_variable = { name = ama_remaining value = 0 }');
  out.push('            }');
  out.push('            else = {');
  out.push('                set_variable = { name = ama_status value = 11 }');
  out.push('                if = { limit = { ama_active_trigger = yes var:ama_remaining > 0 } ama_step_effect = yes }');
  out.push('            }');
  out.push('        }');
  out.push('    }');
  out.push('}');

  return out.join('\r\n') + '\r\n';
}

fs.writeFileSync(path.join(MOD_DIR, 'common/script_values/ama_values.txt'), buildValues(), 'utf8');
fs.writeFileSync(path.join(MOD_DIR, 'common/scripted_effects/ama_settings.txt'), buildSettings(), 'utf8');
fs.writeFileSync(path.join(MOD_DIR, 'common/scripted_effects/ama_selection.txt'), buildSelection(), 'utf8');
fs.writeFileSync(path.join(MOD_DIR, 'common/scripted_effects/ama_transactions.txt'), buildTransactions(), 'utf8');
console.log('Generated ama_values.txt, ama_settings.txt, ama_selection.txt, ama_transactions.txt successfully!');
