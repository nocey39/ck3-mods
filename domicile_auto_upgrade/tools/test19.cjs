// Static checks and a small interpreter for comparators, scan cursors and food scoring.
const fs=require('fs'),assert=require('assert'),root=process.argv[2]||require('path').resolve(__dirname,'..')
const read=k=>fs.readFileSync(root+'/common/scripted_effects/dau_'+k+'.txt','utf8').replaceAll('\r','')
const land=read('upgrade_core'),selection=read('generated_selection'),native=read('domicile_native')
const ranks=new Map([...native.matchAll(/flag:(\w+) = \{ change_variable = \{ name = dau_c_score add = (\d+)/g)].map(m=>[m[1],+m[2]]))
assert(ranks.size>1000)
function block(text,key){
 const start=text.indexOf(key+' = {');assert(start>=0,key)
 let n=0
 for(let i=text.indexOf('{',start);i<text.length;i++){if(text[i]=='{')n++;if(text[i]=='}'&&!--n)return text.slice(text.indexOf('{',start)+1,i)}
 throw Error(key)
}
const rate=block(land,'dau_upgrade_rate_candidate_effect')
assert(!/cost|_percent|dau_econ_days(?!\s*$)/m.test(rate.replace(/#.*/g,'').replace('remove_variable = dau_econ_days','')))
assert(!/dau_up_(route_mode|guard_mode|build_order)|dau_up_best_cost|dau_tp_cand_gold </.test(land))
assert(!block(land,'dau_upgrade_consider_candidate_effect').includes('affordable_trigger'))
const exec=block(land,'dau_upgrade_execute_effect')
assert(exec.includes('has_variable = dau_land_q_valid')&&exec.includes('dau_upgrade_affordable_trigger = yes'))
assert(land.includes('NOT = { has_variable = dau_tp_unpriced }'))
const names=[...selection.matchAll(/dau_compare_residence_effect = \{ BUILDING = (\w+) MAIN = (\d) NATIVE = no/g)]
assert.equal(names.length,1855)
for(const [,key] of names)assert(block(selection,'dau_consider_'+key).includes('BUILDING = '+key+' '))
function parse(txt){
 const tok=txt.replace(/#.*/g,'').match(/\{|\}|<=|>=|[=<>]|[^\s{}=<>]+/g);let i=0
 function body(){let b=[];while(i<tok.length&&tok[i]!=='}'){let k=tok[i++],op=tok[i++],v=tok[i++];if(v==='{')v=body();b.push([k,op,v])}i++;return b}
 return body()
}
function run(code,s,vars={}){
 const sub=x=>x.replace(/\$(\w+)\$/g,(_,k)=>{assert(k in vars);return vars[k]})
 function val(x){
 if(Array.isArray(x)){
  let n
  function apply(nodes){let matched=false;for(const [key,,arg] of nodes){
   if(key==='if'||key==='else_if'){
    if(key==='if')matched=false
    if(!matched&&ok(arg[0][2])){apply(arg.slice(1));matched=true}
    continue
   }
   if(key==='else'){
    if(!matched){apply(arg);matched=true}
    continue
   }
   const a=val(arg)
   if(key==='value')n=a
   else if(key==='add')n+=a
   else if(key==='subtract')n-=a
   else if(key==='multiply')n*=a
   else if(key==='divide')n/=a
   else if(key==='floor')n=Math.floor(n)
   else if(key==='min')n=Math.max(n,a)
   else if(key==='max')n=Math.min(n,a)
   else throw Error(key)
  }}
  apply(x)
  return n
 }
 if(x==='prev')return vars.prev
 if(x.startsWith('local_var:'))return s[x]
 x=sub(x);if(x.startsWith('county.')||x.startsWith('province_size')||x.startsWith('define:')||x==='total_monthly_tax_income')return s[x];if(x.startsWith('scope:'))return s[x];if(x.startsWith('var:'))return s[x.slice(4)];return isNaN(x)?x:+x}
 function ok(nodes){return nodes.every(([k,o,v])=>{
 if(s.conditions&&k in s.conditions)return s.conditions[k]===v
 if(k==='exists'&&v==='scope:dau_up_ticket')return v in s
 // Scope transitions are mocked for the isolated single-market fixtures below.
 if(k==='dau_land_uses_treasury_trigger')return s.useTreasury
 if(k==='rite')return !!s.noMeat
 if(k==='exists')return v==='county'||((v==='barony.trade_market.trade_market_owner'||v==='barony.trade_market'||v==='scope:dau_market'||v==='scope:dau_market_anchor')&&s.hasMarket!==false)
 if(k==='scope:dau_land_payer'||k==='scope:dau_native_building'&&Array.isArray(v))return ok(v)
 if(k==='scope:dau_native_building')return s.building===v
 if(k==='has_province_modifier')return !!s.local
 if(k==='barony.trade_market.trade_market_owner')return ok(v)
 if(k==='free_building_slots')return s.slots<=+v
 if(k==='free_district_slots')return (s.districtSlots??0)<=+v
 if(k==='trigger_if')return !ok(v[0][2])||ok(v.slice(1))
 if(k==='province_has_district')return s.district===v||!!s[v]
 if(['has_holding','is_district_type','has_stationed_regiment','is_at_war','ai_urban_push_trigger'].includes(k))return v==='no'?!s[k]:!!s[k]
 if(k.startsWith('dau_upgrade_'))return ok(parse(block(triggers,k)))
 if(k.startsWith('county.'))return s[k]<+v
 if(k==='scope:dau_market_anchor'||k==='scope:dau_market'||k==='scope:dau_up_payer')return ok(v)
 if(k==='metropolitan_type_district_trigger')return false
 if(k==='is_target_in_variable_list')return !!s[v[0][2]]?.includes(sub(v[1][2]))
 if(k.startsWith('any_trade_'))return s.need===v[0][2]
 if(k.startsWith('trade_')){
  const target=sub(v[0][2]),[,op,rhs]=v[1]
  const amount=k.endsWith('unfulfilled_need')?Number(s.short===target):(s.supply[target]??100)
  assert(['<','<=','>','>='].includes(op))
  return op==='>='?amount>=+rhs:op==='<'?amount<+rhs:op==='<='?amount<=+rhs:amount>+rhs
 }
 if(k==='AND')return ok(v)
 if(k==='OR')return v.some(t=>ok([t]))
 if(k==='NOT')return !ok(v)
 if(k==='always')return sub(v)==='yes'
 if(k==='has_variable')return sub(v) in s
 if(k==='dau_native_domicile_affordable_trigger')return s.funds>=s.price
 assert(k.startsWith('local_var:')||k.startsWith('var:')||k.startsWith('scope:')||k.startsWith('province_size'),k)
 return o==='>='?val(k)>=val(v):o==='<='?val(k)<=val(v):o==='='?val(k)===val(v):o==='<'?val(k)<val(v):val(k)>val(v)
 })}
 let hit=false
 for(let [k,o,v] of code){
 if(k==='if'||k==='else_if'){if(k==='if')hit=false;if(!hit&&ok(v[0][2])){hit=true;run(v.slice(1),s,vars)}}
 else if(k==='else'){if(!hit)run(v,s,vars)}
 else if(s.effects&&k in s.effects)s.effects[k](v)
 else if(k==='save_scope_value_as'||k==='set_local_variable')s[(k==='save_scope_value_as'?'scope:':'local_var:')+v[0][2]]=val(v[1][2])
 else if(k==='dau_local_food_effect'){
  if(localFood.includes('building_type:'+s.id+' = {'))run(parse(block(localFood,'building_type:'+s.id)),s)
 }
 else if(k==='scope:dau_market_anchor'||k==='scope:dau_up_payer')run(v,s,vars)
 else if(k==='every_in_list'){
  const [[field,,list],...body]=v
  assert.equal(field,'variable')
  for(const prev of s[sub(list)])run(body,s,{...vars,prev})
 }
 else if(k==='remove_list_variable'){
  const list=s[sub(v[0][2])],i=list.indexOf(val(v[1][2]))
  assert(i>=0,'removed a title outside the current pool')
  list.splice(i,1)
 }
 else if(k==='dau_upgrade_compute_paid_cost_effect')run(paidCost,s,vars)
 else if(k==='add_to_variable_list')(s[v[0][2]]??=[]).push(v[1][2])
 else if(k.startsWith('dau_market_check_'))run(parse(block(market,k)),s,Object.fromEntries(v.map(([name,,x])=>[name,x])))
 else if(k==='remove_variable')delete s[sub(v)]
 else if(k==='set_variable'||k==='change_variable'){
 if(typeof v==='string'){s[sub(v)]=true;continue}
 const name=sub(v[0][2]),raw=v[1][2]
 const x=val(raw)
 assert.notEqual(x,undefined,name)
 s[name]=k==='set_variable'?x:s[name]+x
 }else if(k==='dau_residence_benefit_effect')s.dau_c_score+=ranks.get(s.dau_rank_key.slice(5))||0
 else if(k==='dau_native_domicile_record_price_effect')s.recorded=s.price
 else if(k==='dau_upgrade_store_candidate_effect'){s.dau_up_candidate=true;s.dau_up_best_tier=s['scope:dau_land_province.var:dau_up_cand_tier'];s.dau_up_best_score=s['scope:dau_land_province.var:dau_up_cand_score'];s.winner=s.name}
 else if(k==='scope:dau_land_province')assert.equal(v[0][0],'dau_upgrade_compute_cost_effect')
 else throw Error(k)
 }
}
const home=parse(block(native,'\ndau_compare_residence_effect'))
const cmp=parse(block(land.slice(land.indexOf('# Rank before budgeting')),'scope:dau_land_payer'))
let cases=0
for(let pct of [0,10,25,50,75,100])for(let time of [0,10,25,50,75,100])for(let funds of [0,40,1000])for(let order of [[0,1],[1,0]])for(let nat of ['yes','no']){
 const s={funds,dau_best_score:0,percent:pct,time}
 for(let i of order){
 s.name=['cheap','best'][i];s.price=[10,500][i]*pct/100
 s['scope:dau_land_province.var:dau_up_cand_tier']=10
 s['scope:dau_land_province.var:dau_up_cand_score']=[1,8][i]
 run(cmp,s)
 run(home,s,{MAIN:0,BUILDING:['garden_leisure_04','garden_fruit_04'][i],NATIVE:i?nat:nat==='no'?'yes':'no'})
 }
 assert.equal(s.winner,'best')
 if(funds>=5*pct){assert.equal(s.dau_candidate,'flag:garden_fruit_04');assert.equal(!!s.dau_native_domicile_selected,nat==='yes');if(nat==='no')assert.equal(s.recorded,5*pct)}
 else assert(!s.dau_candidate)
 cases++
}
console.log(cases+' price/time/order/balance/catalog cases passed')
const [start,next,end]=['begin_slice','next_position','end_slice'].map(k=>parse(block(land,'dau_'+k+'_effect')))
for(const [,LANE,n] of land.matchAll(/dau_begin_slice_effect = \{ LANE = (\w+) LIMIT = (\d+)/g)){
 const vars={LANE,LIMIT:n}
 for(const max of [1,5,20])for(let busy of [false,true]){
 const seen=new Set(),s={dau_up_batch:max}
 for(let tick=0;tick<260&&seen.size<251;tick++){
 s.dau_up_last_count=0;run(start,s,vars)
 for(let j=0;j<251&&s.dau_up_last_count<max;j++){
 run(next,s,vars)
 if(s.dau_visit_position){s.dau_slice_used++;seen.add(j);if(busy)s.dau_up_last_count++}
 }
 assert(s.dau_slice_used<=Math.max(+n,max));run(end,s,vars)
 }
 assert.equal(seen.size,251)
 }
 console.log(LANE,n,'scan limit and cursor coverage OK')
}

// A delayed tick can still carry a title that the previous tick already removed.
// Exercise the script's actual selection and removal, including a partially scanned head.
const pickHead=parse(block(land,'dau_upgrade_select_pool_head_effect'))
assert(!land.includes('scope:dau_up_next_'))
for(const POOL of ['kingdom','duchy','orphan']){
 const list='dau_up_'+POOL+'_pool',cur='dau_up_cur_'+POOL
 const caller=block(land,POOL==='kingdom'?'dau_upgrade_advance_kingdom_effect':'dau_upgrade_scan_vassal_pool_effect')
 assert(caller.includes('dau_upgrade_select_pool_head_effect = { POOL = '+POOL+' }'))
 const pop=parse(caller.split('\n').find(line=>line.includes('remove_list_variable = { name = '+list+' ')))
 const s={[list]:['next','last'],[cur]:'old',['scope:dau_up_next_'+POOL]:'old'}
 for(const expected of ['next','last']){
  run(pickHead,s,{POOL})
  assert.equal(s[cur],expected)
  run(pickHead,s,{POOL})
  assert.equal(s[cur],expected)
  run(pop,s)
 }
 run(pickHead,s,{POOL})
 assert(!(cur in s))
}
console.log('Kingdom, duchy and orphan queues ignore inherited targets and resume at the live head')

// Stale charges must be cleared in free mode. Paid mode keeps the normal treasury split.
const computeCost=parse(block(land,'dau_upgrade_compute_cost_effect'))
const paidCost=parse(block(land,'dau_upgrade_compute_paid_cost_effect'))
const currencies=['gold','treasury','prestige','piety','influence']
for(const pct of [0,10,25,50,75,100])for(const useTreasury of [false,true]){
 const s={useTreasury,dau_up_cost_percent:pct}
 for(const c of currencies)s['dau_land_c_'+c]=999
 if(pct){
  const payer='scope:dau_land_payer.'
  s[payer+'var:dau_up_cost_percent']=pct
  for(const c of [...currencies,'flex_gold'])s[payer+'var:dau_land_q_'+c]=100
  s[payer+'dau_land_gold_mod_factor']=0.5
  s[payer+'dau_land_prestige_mod_factor']=0.75
  s[payer+'dau_land_piety_mod_factor']=1.25
 }
 run(computeCost,s)
 const expected=useTreasury?[0,1.5,0.75,1.25,1]:[1,0.5,0.75,1.25,1]
 assert.deepStrictEqual(currencies.map(c=>s['dau_land_c_'+c]),expected.map(x=>x*pct))
}
console.log('Free and paid costs OK for both treasury modes')

// Run the actual pool transition statements between consecutive queues.
const pool=parse(block(land,'dau_upgrade_scan_vassal_pool_effect'))
function transition(nodes,queue){
 for(const [i,[k,,v]] of nodes.entries()){
  if(k==='remove_list_variable'&&v[0][2]==='dau_up_'+queue+'_pool')return nodes.slice(1,i)
  if(Array.isArray(v)){const child=transition(v,queue);if(child)return child}
 }
}
const lane={LANE:'vassal',LIMIT:16}
for(const queue of ['duchy','orphan']){
 const reset=transition(pool,queue);assert(reset?.length,queue)
 for(const busy of [true,false]){
  const s={dau_up_batch:5},seen=[],sizes=[2,23,1,6]
  let q=0
  for(let tick=0;tick<20&&q<sizes.length;tick++){
   s.dau_up_last_count=0;run(start,s,lane)
   while(q<sizes.length){
    for(let j=0;j<sizes[q]&&s.dau_up_last_count<5;j++){
     run(next,s,lane)
     if(s.dau_visit_position){
      assert(Number.isFinite(s.dau_cursor_vassal),queue+' cursor invalid on queue '+q)
      seen.push([q,j]);s.dau_slice_used++;if(busy)s.dau_up_last_count++
     }
    }
    if(s.dau_slice_full||s.dau_up_last_count===5)break
    run(reset,s,lane);q++
   }
   assert(s.dau_slice_used<=16);run(end,s,lane)
  }
  assert.deepStrictEqual(seen,sizes.flatMap((n,i)=>Array.from({length:n},(_,j)=>[i,j])))
 }
 console.log(queue,'transition and resume OK')
}

// Run the real quota, day-splitting and continuation scripts with mocked province work.
const hooks=fs.readFileSync(root+'/common/on_action/dau_upgrade_hooks.txt','utf8')
const cont=block(hooks,'dau_upgrade_continue_tick')
const resume=parse('if = { limit = { '+block(cont,'trigger')+' } '+block(cont,'effect')+' }')
const check=parse(block(land,'dau_upgrade_check_effect'))
const finish=parse(block(land,'dau_upgrade_finish_pass_effect'))
const vassal=parse(block(land,'dau_run_vassal_effect'))
const limits=pool.slice(0,pool.findIndex(([key])=>key==='else')+1)
const main=block(hooks,'dau_upgrade_tick')
assert(main.includes('dau_upgrade_start_effect = yes')&&main.indexOf('dau_upgrade_start_effect = yes')<main.indexOf('dau_upgrade_check_effect = yes'))
function cycle(batch,own,mode,manual=false,interrupt={}){
 const caps=[],duchies=[]
 const conditions={is_alive:'yes',is_landed:'yes',is_ai:'no',dau_upgrade_any_scope_enabled_trigger:'yes',dau_upgrade_budget_ready_trigger:'yes'}
 const s={conditions,dau_up_enabled:1,dau_up_batch:batch,dau_up_interval:3,dau_up_cost_percent:0,
  dau_up_group_1:1,dau_up_group_2:1,dau_up_group_3:1,dau_up_respect_market:1,
  dau_up_pending:1,dau_up_generation:8,'scope:dau_up_ticket':8,dau_cursor_turn:0}
 if(manual){s.dau_up_bypass_cd=1;delete s.dau_up_pending}
 let queued=false,ownPasses=0
 s.effects={
  dau_upgrade_defaults_effect(){},dau_upgrade_sync_global_profile_effect(){},
  dau_upgrade_clear_candidate_effect(){},dau_upgrade_clear_target_effect(){},save_scope_as(){},
  dau_market_prepare_effect(){assert(!s.dau_market_batch);s.dau_market_batch=1},
  dau_market_finish_effect(){delete s.dau_market_batch},
  dau_run_own_lanes_effect(){
   ownPasses++
   const n=Math.min(own,s.dau_up_batch-s.dau_up_last_count)
   own-=n;s.dau_up_last_count+=n
  },
  dau_upgrade_finish_pass_effect(){run(finish,s)},dau_run_vassal_effect(){run(vassal,s)},
  dau_begin_slice_effect(){run(start,s,lane)},dau_end_slice_effect(){run(end,s,lane)},
  dau_upgrade_scan_vassal_pool_effect(){
   run(limits,s)
   caps.push(s.dau_slice_limit);duchies.push(s['local_var:dau_duchy_limit'])
   if(mode==='full')s.dau_up_last_count+=Math.min(s.dau_slice_limit,batch-s.dau_up_last_count)
   if(mode==='empty')s.dau_up_pool_break=1
  },
  trigger_event(v){
   assert(!queued);assert.deepStrictEqual(v,[['on_action','=','dau_upgrade_continue_tick'],['days','=','1']])
   queued=true
  }
 }
 run(check,s)
 while(queued){
  assert(caps.length<3);assert(!s.dau_market_batch)
  queued=false
  for(const k of Object.keys(s))if(k.startsWith('local_var:'))delete s[k]
  Object.assign(s,interrupt)
  run(resume,s)
 }
 assert(!s.dau_market_batch)
 return {caps,duchies,count:s.dau_up_last_count,turn:s.dau_cursor_turn,ownPasses}
}
for(const batch of [3,5,10,20]){
 const full=cycle(batch,0,'full'),idle=cycle(batch,0,'idle'),manual=cycle(batch,0,'idle',true)
 assert.equal(full.count,batch)
 assert.deepStrictEqual(idle.caps,batch===20?[7,7,6]:batch===10?[8,8]:[16])
 assert.equal(idle.duchies.reduce((a,b)=>a+b),batch===20?12:batch===10?8:4)
 assert.equal(idle.turn,1);assert.equal(idle.ownPasses,1)
 assert.deepStrictEqual(manual.caps,[Math.max(16,batch)])
 assert.equal(cycle(batch,0,'empty').caps.length,1)
 for(let own=0;own<=batch;own++){
  const a=cycle(batch,own,'full'),b=cycle(batch,own,'idle')
  assert.equal(a.count,batch);assert.equal(b.count,own)
  assert.equal(a.ownPasses,1);assert(b.ownPasses<=2)
  assert.equal(a.turn,1);assert.equal(b.turn,1)
 }
}
for(const stop of [{dau_up_enabled:0},{dau_up_generation:9},{dau_up_batch:5},{dau_up_group_3:0},
 {dau_up_cost_percent:100},{conditions:{is_ai:'yes'}},{conditions:{is_ai:'no',is_alive:'yes',is_landed:'yes',dau_upgrade_budget_ready_trigger:'no'}}]){
 const interrupted=cycle(20,0,'full',false,stop)
 assert.deepStrictEqual(interrupted.caps,[7]);assert.equal(interrupted.turn,1)
}
console.log('Daily scan limits, shared quotas, manual pass and stale continuation guards OK')

// Feed mocked market data through the snapshot, profile and T1 scoring code.
const market=read('market_planning'),profiles=read('market_profiles')
const snapshot=parse(block(profiles,'dau_market_food_snapshot_effect'))
const triggers=fs.readFileSync(root+'/common/scripted_triggers/dau_upgrade_triggers.txt','utf8')
const localFood=read('local_food')
const t1=parse(rate.slice(rate.indexOf('# Food first')))
const visit=block(land,'dau_upgrade_province_effect')
const signals=parse(visit.slice(visit.indexOf('# Re-evaluate'),visit.indexOf('dau_upgrade_scan_all_effect')))
function rank(extra){return evaluate(extra).dau_up_cand_tier}
function evaluate(extra){
 const s={province_size:300,province_size_level:3,province_size_baseline:300,
 'define:NProvince|MAX_PROVINCE_SIZE_VALUE':1000,'define:NProvince|PROVINCE_SIZE_LEVEL_STEP':100,slots:2,supply:{},dau_up_respect_market:1,dau_market_batch:true,dau_up_eval_kind:1,
 'county.base_popular_opinion':80,'county.county_control_baseline':80,'scope:dau_size_lead':0,
 has_holding:true,total_monthly_tax_income:0,
 dau_econ_tax:0,dau_econ_supply_tax:0,dau_econ_tax_mult:0,dau_econ_prosp:0,dau_econ_prosp_hi:0,dau_econ_prosp_lo:0,
 dau_econ_opinion:0,dau_econ_control:0,dau_econ_growth:0,dau_econ_slots:0,dau_econ_max_core:0,...extra}
 run(signals,s);run(t1,s);return s
}
const meat='trade_good_category:trade_category_meat',grain='trade_good_category:trade_category_cereals',cow='trade_good_type:trade_good_cattle'
function checkFood(building,short,expected,supply={},need=null,noMeat=false){
 const s={short,need,supply,noMeat,dau_up_respect_market:1,dau_market_batch:true,dau_econ_growth:0}
 run(snapshot,s)
 const profile=block(profiles,'building_type:'+building).trim().split(' ')[0]
 run(parse(block(profiles,profile)),s)
 const tier=rank(s)
 assert.equal(tier,expected,building+' '+JSON.stringify(s))
 run(parse(block(market,'dau_market_clear_candidate_effect')),s)
 assert(!s.dau_market_helps_food&&!s.dau_market_blocked)
}
checkFood('rice_resource_building_1',grain,8)
checkFood('rice_resource_building_1',null,7,{[grain]:5},grain)
checkFood('rice_resource_building_1',null,2)
checkFood('fishing_villages_1',meat,8)
checkFood('butchery_1',meat,8)
checkFood('butchery_1',meat,2,{[cow]:0})
checkFood('cattle_resource_building_1',meat,8,{[cow]:0})
checkFood('cattle_resource_building_1',meat,7,{[cow]:0},null,true)
checkFood('cattle_resource_building_2',meat,8,{[grain]:0})
checkFood('minor_grazing_1',meat,7,{[cow]:0})
for(let i=1;i<=10;i++)checkFood('fish_resource_building_'+i,meat,8)
checkFood('fish_resource_building_1','trade_good_type:trade_good_fish',8)
checkFood('guild_butchery_1',meat,8,{[cow]:30,'trade_good_type:trade_good_salt':0})
checkFood('guild_butchery_1',meat,2,{[cow]:29})
checkFood('village_butcher_1',meat,8,{[cow]:10})
checkFood('village_hunter_1','trade_good_type:trade_good_meat',8)
checkFood('smokehouse_1',meat,8,{'trade_good_type:trade_good_furs':10,'trade_good_type:trade_good_salt':0})
assert(native.indexOf('dau_residence_benefit_effect = {')>=0 && native.indexOf('dau_residence_benefit_effect = {')<native.indexOf('dau_residence_benefit_effect = yes'))
assert(!selection.includes('dau_residence_benefit_effect = {'))
console.log('26 market snapshot, food ranking and candidate cleanup cases OK')

// Scoring fixtures use real priority branches, with engine-provided values mocked.
// Tiers: 0=veto/local-starve-defer, 1=mkt-short-growth-fallback, 2=econ/mil, 3=ahead-size, 4=steady-gov, 5=step-size, 6=crisis-gov/slot-unlock, 7=food-prep/precursor, 8=famine-relief
const checks=[
 // Local starvation vs market-only shortage separation
 [{local:true,id:'terrace_gardens_1'},8],
 [{local:false,id:'terrace_gardens_1'},2],
 [{local:false,dau_market_food_shortage:true,id:'terrace_gardens_1'},2],
 [{local:true,id:'preserved_fruit_workshops_1',supply:{'trade_good_type:trade_good_fruit':9}},2],
 [{local:true,id:'preserved_fruit_workshops_1',supply:{'trade_good_type:trade_good_fruit':10}},8],
 [{local:true,id:'preserved_fruit_workshops_1',hasMarket:false},2],
 // Market-only shortage (province NOT starving): growth drops to tier 1 fallback (behind food/gov/pure econ) instead of permanent deadlock!
 [{dau_market_food_shortage:true,dau_econ_growth:5},1],
 // Local starvation: pause pure size expansion (tier 0) while allowing slot-unlock (tier 6), governance (tier 4) and pure economy (tier 2)
 [{local:true,dau_econ_growth:5},0],
 [{local:true,dau_econ_growth:5,dau_econ_slots:1,slots:0},6],
 [{local:true,dau_econ_opinion:1},4],
 [{local:true,dau_econ_control:1,dau_econ_opinion:1},4],
 [{dau_market_food_shortage:true,dau_econ_tax:0.5},2],
 // Governance steady vs crisis vs capped at 100
 [{dau_econ_opinion:2,'county.base_popular_opinion':99},4],
 [{dau_econ_control:2,'county.county_control_baseline':99},4],
 [{dau_econ_control:2,'county.county_control_baseline':100},2],
 [{dau_econ_opinion:2,'county.base_popular_opinion':100},2],
 [{dau_econ_opinion:2,'county.base_popular_opinion':-1},6],
 [{dau_econ_control:2,'county.county_control_baseline':49},6],
 [{dau_econ_control:2,dau_econ_growth:6,'county.county_control_baseline':100},5],
 // Stepped settlement size progression (<150 lead -> tier 5; >=150 lead -> tier 3 yielding to steady governance tier 4)
 [{dau_econ_growth:5,'scope:dau_size_lead':0},5],
 [{dau_econ_growth:5,'scope:dau_size_lead':149},5],
 [{dau_econ_growth:5,'scope:dau_size_lead':150},3],
 [{dau_econ_growth:5,'scope:dau_size_lead':200,dau_econ_control:2,'county.county_control_baseline':80},4],
 [{dau_econ_growth:5,'scope:dau_size_lead':200,dau_econ_control:2,'county.county_control_baseline':100},3],
 // Economy & military tier 2, proactive food tier 7, famine tier 8
 [{dau_econ_prosp:1},2],
 [{dau_econ_slots:1,slots:2},2],
 [{dau_econ_slots:1,slots:0},6],
 [{dau_up_eval_kind:2,dau_land_q_district_kind:2,dau_market_helps_need:1,has_stationed_regiment:true,dau_land_q_category:2},2],
 [{dau_market_helps_food:2,dau_econ_control:1,dau_econ_growth:5},8],
 [{dau_market_helps_food:1,dau_econ_opinion:1},7],
 [{dau_market_helps_food:2,dau_market_blocked:true,dau_econ_growth:2,local:true},0]
]
for(const [input,expected] of checks)assert.equal(rank(input),expected,JSON.stringify(input))

// Yuancheng: unblocked and dyes-blocked growth upgrades still push size when food is safe
const well={id:'communal_wells_2',slots:0,dau_up_eval_kind:0,dau_econ_growth:20}
const house={...well,id:'noble_townhouses_2',dau_econ_growth:10,supply:{'trade_good_type:trade_good_dyes':0}}
const houseProfile=block(profiles,'building_type:'+house.id).trim().split(' ')[0]
run(parse(block(profiles,houseProfile)),house)
assert(house.dau_market_blocked)
for(const kind of [0,1,2]){
 const input={...house,dau_up_eval_kind:kind,is_district_type:kind===2}
 assert.equal(rank(input),5)
 const trial={name:'growth','scope:dau_land_province.var:dau_up_cand_tier':rank(input),'scope:dau_land_province.var:dau_up_cand_score':evaluate(input).dau_up_cand_score}
 run(cmp,trial)
 assert.equal(trial.winner,'growth')
}
assert.equal(rank(well),5)
assert(evaluate(well).dau_up_cand_score > evaluate(house).dau_up_cand_score)
// Local starvation defers pure growth (tier 0 + dau_growth_deferred), while market-only shortage uses tier 1 fallback (below pure econ tier 2)
const localStarve=evaluate({...well,local:true})
assert.equal(localStarve.dau_up_cand_tier,0)
assert(localStarve.dau_growth_deferred)
const mktOnlyGrowth=evaluate({...well,dau_market_food_shortage:true})
const mktOnlyEcon=evaluate({dau_market_food_shortage:true,dau_econ_tax:0.3})
assert.equal(mktOnlyGrowth.dau_up_cand_tier,1)
assert(!mktOnlyGrowth.dau_growth_deferred)
assert(mktOnlyEcon.dau_up_cand_tier > mktOnlyGrowth.dau_up_cand_tier)
// Crisis governance overrides size push
assert.equal(rank({...well,dau_econ_control:2,'county.county_control_baseline':31}),6)
assert.equal(rank({...well,province_size_baseline:1000}),2)
// Size protection: only hard-veto when dropping an occupied odd-level district-slot threshold (3/5/7/9);
// steady-state rural buildings (e.g. Liaoshan Size 2 meadowlands_pastures_2) drop to Tier 1 fallback instead of stalling forever!
const inn={dau_econ_growth:-10,'scope:dau_size_lead':670-997,districtSlots:0}
assert.equal(rank(inn),0)
assert.equal(rank({...inn,dau_econ_opinion:2}),0)
assert.equal(rank({...inn,'scope:dau_size_lead':9}),0)
assert.equal(rank({...inn,province_size_baseline:310,'scope:dau_size_lead':10}),2)
assert.equal(rank({dau_econ_growth:-10,province_size:200,province_size_level:2,province_size_baseline:200,'scope:dau_size_lead':0,districtSlots:0}),1)
assert.equal(rank({dau_econ_growth:-10,province_size:300,province_size_level:3,province_size_baseline:300,'scope:dau_size_lead':0,districtSlots:1}),1)
assert.equal(rank({dau_econ_growth:-10,province_size:300,province_size_level:3,province_size_baseline:300,'scope:dau_size_lead':0,districtSlots:0,dau_market_helps_food:2}),8)
assert.equal(rank({dau_econ_growth:-10,province_size:300,province_size_level:3,province_size_baseline:300,'scope:dau_size_lead':0,districtSlots:0,dau_econ_control:5,'county.county_control_baseline':-33}),6)
// Control crisis (-33 Taiyuan): control rescue beats size push & comforts; negative-control buildings vetoed; pure size push demoted to Tier 1; control-enabling districts enter Tier 6
const taiyuan={'county.county_control_baseline':-33,'county.base_popular_opinion':36}
assert.equal(rank({...taiyuan,dau_econ_control:5}),6)
assert.equal(rank({...taiyuan,dau_econ_control:5,dau_market_helps_food:1}),6)
assert.equal(rank({...taiyuan,dau_econ_growth:20}),1)
assert.equal(rank({...taiyuan,dau_econ_control:-1,dau_econ_opinion:1.2,dau_econ_growth:26}),0)
assert.equal(rank({...taiyuan,dau_econ_control:-1,dau_econ_opinion:1}),0)
assert.equal(rank({...taiyuan,dau_up_eval_kind:2,building:'building_type:pb_guild_01',dau_econ_growth:10}),6)
assert(evaluate({...taiyuan,dau_up_eval_kind:2,building:'building_type:pb_walls_01',dau_econ_control:15}).dau_up_cand_score > evaluate({...taiyuan,dau_up_eval_kind:2,building:'building_type:pb_guild_01',dau_econ_growth:10}).dau_up_cand_score)
assert.equal(rank({'county.county_control_baseline':60,dau_econ_control:5}),6)
assert.equal(rank({'county.county_control_baseline':70,dau_econ_control:5}),4)
// Proactive next-level local food upgrade (tier 7 beats tier 5 size push; local starvation -> tier 8)
const prep={province_size:997,province_size_level:9,province_size_baseline:1000,dau_up_eval_kind:0,id:'guild_charities_2'}
assert.equal(rank(prep),7)
assert.equal(rank({...prep,province_size_baseline:999}),2)
assert.equal(rank({...prep,dau_up_eval_kind:1}),2)
assert.equal(rank({...prep,province_size:1000,province_size_level:10}),2)
assert.equal(rank({...prep,local:true}),8)
assert.equal(rank({...prep,dau_market_blocked:true}),2)
console.log(checks.length,'priority cases, Yuancheng upgrades, stepped growth, size protection and advance supply OK')

// Wei governance crisis vs size, food separation, and unified Tier-2 economy/military scaling
const wei={'county.county_control_baseline':-2,'county.base_popular_opinion':29}
const control=evaluate({...wei,dau_econ_control:15})
const opinion=evaluate({...wei,dau_econ_opinion:15})
assert.equal(control.dau_up_cand_tier,6)
assert.equal(opinion.dau_up_cand_tier,4)
assert(control.dau_up_cand_tier > opinion.dau_up_cand_tier)
const walls=evaluate({...wei,dau_econ_control:15,dau_econ_growth:10})
const marketDistrict=evaluate({...wei,dau_econ_growth:20})
assert.equal(walls.dau_up_cand_tier,6)
assert.equal(marketDistrict.dau_up_cand_tier,1)
// At max size with no shortage and no tight market, optional comforts warning yields to governance crisis
assert.equal(rank({...wei,province_size_baseline:1090,dau_market_helps_food:1,dau_econ_control:5}),6)
// At max size when market food IS tight, keep tier 7 proactive market food support
assert.equal(rank({...wei,province_size_baseline:1090,dau_market_helps_food:1,dau_market_food_tight:true,dau_econ_control:5}),7)
assert.equal(rank({...wei,province_size_baseline:1090,dau_market_helps_food:2}),8)
assert.equal(rank({...wei,dau_econ_control:-5,dau_econ_opinion:1}),0)

// Local starving: direct market food (+20) beats small local cookshops (+5), while large terrace (+20) ties on food
const starvingMarketFood=evaluate({local:true,dau_market_food_shortage:true,dau_market_helps_food:2})
const starvingCookshops=evaluate({local:true,dau_market_food_shortage:true,id:'cookshops_1',supply:{'trade_good_category:trade_category_comforts':10}})
assert.equal(starvingMarketFood.dau_up_cand_tier,8)
assert.equal(starvingCookshops.dau_up_cand_tier,8)
assert(starvingMarketFood.dau_up_cand_score > starvingCookshops.dau_up_cand_score)

// Market-only shortage (not starving locally): real market food (tier 8) crushes local-only terrace (tier 2)
const mktOnlyFood=evaluate({local:false,dau_market_food_shortage:true,dau_market_helps_food:2})
const mktOnlyTerrace=evaluate({local:false,dau_market_food_shortage:true,id:'terrace_gardens_1'})
assert.equal(mktOnlyFood.dau_up_cand_tier,8)
assert.equal(mktOnlyTerrace.dau_up_cand_tier,2)

// Tier 2 unit alignment: +0.6 tax (6.0) beats spare slot (+1.0) and wartime fort (+3.0); stationed mil (+5.0) beats tiny tax (+2.0); blocked factory loses
const goodTax=evaluate({dau_econ_tax:0.6,slots:3})
const spareSlot=evaluate({dau_econ_slots:1,slots:3})
const warFort=evaluate({is_at_war:true,dau_land_q_category:3})
const stationedMil=evaluate({has_stationed_regiment:true,dau_land_q_category:2})
const tinyTax=evaluate({dau_econ_tax:0.2})
const blockedWorkshop=evaluate({dau_econ_supply_tax:0.5,dau_market_blocked:true})
assert(goodTax.dau_up_cand_score > spareSlot.dau_up_cand_score)
assert(goodTax.dau_up_cand_score > warFort.dau_up_cand_score)
assert(stationedMil.dau_up_cand_score > tinyTax.dau_up_cand_score)
assert(tinyTax.dau_up_cand_score > blockedWorkshop.dau_up_cand_score)

// Focus modes (0=balanced, 1=economy, 2=military): affect Tier 2/1 ONLY; Tiers 3-8 food/size/gov stay untouched!
{
 const econCand={dau_econ_tax:0.5,dau_land_q_category:1}
 const milCand={dau_land_q_category:2,has_stationed_regiment:true}
 const econUnderEcon=evaluate({...econCand,dau_up_focus:1})
 const milUnderEcon=evaluate({...milCand,dau_up_focus:1})
 assert(econUnderEcon.dau_up_cand_score > milUnderEcon.dau_up_cand_score,'Economy focus prefers economic building over stationed military')
 const econUnderMil=evaluate({...econCand,dau_up_focus:2})
 const milUnderMil=evaluate({...milCand,dau_up_focus:2})
 assert(milUnderMil.dau_up_cand_score > econUnderMil.dau_up_cand_score,'Military focus prefers military building over tax building')
 // Tiers 3-8 invariant under all focus modes
 for(const f of [0,1,2]){
  assert.equal(rank({local:true,id:'terrace_gardens_1',dau_up_focus:f}),8)
  assert.equal(rank({dau_econ_growth:5,'scope:dau_size_lead':0,dau_up_focus:f}),5)
  assert.equal(rank({dau_econ_control:2,'county.county_control_baseline':40,dau_up_focus:f}),6)
 }
}

 // GUI scripted_gui, game rules & loc parity + brace balance + UTF-8 BOM check
 {
  const gui=fs.readFileSync(root+'/gui/dau_land_upgrade_settings.gui','utf8')
  const ctrls=fs.readFileSync(root+'/common/scripted_guis/dau_land_upgrade_controls.txt','utf8')+'\n'+fs.readFileSync(root+'/common/scripted_guis/dau_controls.txt','utf8')
  const rulesText=fs.readFileSync(root+'/common/game_rules/dau_upgrade_game_rules.txt','utf8')
  const presetsEff=read('presets')
  let depth=0
  for(const ch of gui.replace(/#.*/g,'')){if(ch==='{')depth++;if(ch==='}')depth--;assert(depth>=0)}
  assert.equal(depth,0,'dau_land_upgrade_settings.gui braces balanced')
  for(const m of gui.matchAll(/GetScriptedGui\('([^']+)'\)/g))assert(ctrls.includes(m[1]+' = {'),'Missing scripted_gui: '+m[1])
  for(const lang of ['simp_chinese','english']){
   for(const f of fs.readdirSync(root+'/localization/'+lang)){
    if(!f.endsWith('.yml'))continue
    const buf=fs.readFileSync(root+'/localization/'+lang+'/'+f)
    assert(buf[0]===0xef&&buf[1]===0xbb&&buf[2]===0xbf,'Missing UTF-8 BOM: '+lang+'/'+f)
   }
  }
  const zhAll=fs.readdirSync(root+'/localization/simp_chinese').map(f=>fs.readFileSync(root+'/localization/simp_chinese/'+f,'utf8')).join('\n')
  const enAll=fs.readdirSync(root+'/localization/english').map(f=>fs.readFileSync(root+'/localization/english/'+f,'utf8')).join('\n')
  for(const m of gui.matchAll(/\b(?:text|tooltip)\s*=\s*"(dau_[a-z0-9_]+|setting_dau_[a-z0-9_]+)"/g)){
   assert(zhAll.includes(' '+m[1]+':'),'Missing zh loc: '+m[1])
   assert(enAll.includes(' '+m[1]+':'),'Missing en loc: '+m[1])
  }
  // Verify every game rule & option has zh/en loc and is referenced in apply effects
  const applySrc=land+'\n'+presetsEff
  let rdepth=0,curRule=null,ruleCount=0
  const ruleOpts=new Map()
  for(const line of rulesText.replace(/#.*/g,'').split(/\r?\n/)){
   if(rdepth===0){
    const m=line.match(/^\s*(dau_[a-z0-9_]+)\s*=\s*\{/)
    if(m){curRule=m[1];ruleCount++;ruleOpts.set(curRule,[])}
   }else if(rdepth===1&&curRule){
    const m=line.match(/^\s*(dau_[a-z0-9_]+)\s*=\s*\{/)
    if(m)ruleOpts.get(curRule).push(m[1])
   }
   for(const ch of line){if(ch==='{')rdepth++;else if(ch==='}')rdepth--}
  }
  assert.equal(rdepth,0,'dau_upgrade_game_rules.txt braces balanced')
  assert.equal(ruleCount,13,'Expected 13 game rules matching in-game panel')
  for(const [rname,opts] of ruleOpts){
   assert(zhAll.includes(' rule_'+rname+':'),'Missing zh rule loc: rule_'+rname)
   assert(enAll.includes(' rule_'+rname+':'),'Missing en rule loc: rule_'+rname)
   let usedCount=0
   for(const opt of opts){
    assert(zhAll.includes(' setting_'+opt+':'),'Missing zh setting loc: setting_'+opt)
    assert(enAll.includes(' setting_'+opt+':'),'Missing en setting loc: setting_'+opt)
    assert(zhAll.includes(' setting_'+opt+'_desc:'),'Missing zh desc loc: setting_'+opt+'_desc')
    assert(enAll.includes(' setting_'+opt+'_desc:'),'Missing en desc loc: setting_'+opt+'_desc')
    if(applySrc.includes('has_game_rule = '+opt))usedCount++
   }
   assert(opts.length>=2&&usedCount>=1,'Game rule '+rname+' not wired to apply effect')
  }
 }
console.log('Wei governance, food separation, focus modes, game rules, GUI/loc parity, and Tier-2 scaling OK')
