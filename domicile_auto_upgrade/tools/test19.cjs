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
assert(!/dau_up_(focus|route_mode|holding_mode|guard_mode|build_order)|dau_up_best_cost|dau_tp_cand_gold </.test(land))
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
  let n,matched
  function apply(nodes){for(const [key,,arg] of nodes){
   if(key==='if'||key==='else_if'){
    if(key==='if')matched=false
    if(!matched&&ok(arg[0][2])){apply(arg.slice(1));matched=true}
    continue
   }
   const a=val(arg)
   if(key==='value')n=a
   else if(key==='add')n+=a
   else if(key==='subtract')n-=a
   else if(key==='multiply')n*=a
   else if(key==='min')n=Math.max(n,a)
   else if(key==='max')n=Math.min(n,a)
   else throw Error(key)
  }}
  apply(x)
  return n
 }
 x=sub(x);if(x.startsWith('county.')||x.startsWith('province_size')||x.startsWith('define:'))return s[x];if(x.startsWith('scope:'))return s[x];if(x.startsWith('var:'))return s[x.slice(4)];return isNaN(x)?x:+x}
 function ok(nodes){return nodes.every(([k,o,v])=>{
 // Scope transitions are mocked for the isolated single-market fixtures below.
 if(k==='rite')return !!s.noMeat
 if(k==='exists')return v==='county'||v==='barony.trade_market.trade_market_owner'||v==='scope:dau_market'&&s.hasMarket!==false
 if(k==='scope:dau_land_payer'||k==='scope:dau_native_building'&&Array.isArray(v))return ok(v)
 if(k==='scope:dau_native_building')return s.building===v
 if(k==='has_province_modifier')return !!s.local
 if(k==='barony.trade_market.trade_market_owner')return ok(v)
 if(k==='free_building_slots')return s.slots<=+v
 if(['has_holding','is_district_type','has_stationed_regiment','is_at_war','ai_urban_push_trigger','province_has_district'].includes(k))return !!s[k]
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
 assert(k.startsWith('var:')||k.startsWith('scope:')||k.startsWith('province_size'),k)
 return o==='>='?val(k)>=val(v):o==='<='?val(k)<=val(v):o==='='?val(k)===val(v):o==='<'?val(k)<val(v):val(k)>val(v)
 })}
 let hit=false
 for(let [k,o,v] of code){
 if(k==='if'||k==='else_if'){if(k==='if')hit=false;if(!hit&&ok(v[0][2])){hit=true;run(v.slice(1),s,vars)}}
 else if(k==='else'){if(!hit)run(v,s,vars)}
 else if(k==='dau_local_food_effect'){
  if(localFood.includes('building_type:'+s.id+' = {'))run(parse(block(localFood,'building_type:'+s.id)),s)
 }
 else if(k==='scope:dau_market_anchor')run(v,s,vars)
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
 assert(s.dau_slice_used<=+n);run(end,s,vars)
 }
 assert.equal(seen.size,251)
 }
 console.log(LANE,n,'scan limit and cursor coverage OK')
}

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

// Feed mocked market data through the snapshot, profile and T1 scoring code.
const market=read('market_planning'),profiles=read('market_profiles')
const snapshot=parse(block(profiles,'dau_market_food_snapshot_effect'))
const triggers=fs.readFileSync(root+'/common/scripted_triggers/dau_upgrade_triggers.txt','utf8')
const localFood=read('local_food')
const t1=parse(rate.slice(rate.indexOf('# Food first'),rate.indexOf('# 清理全部临时画像')))
const visit=block(land,'dau_upgrade_province_effect')
const signals=parse(visit.slice(visit.indexOf('# Re-evaluate'),visit.indexOf('dau_upgrade_scan_all_effect')))
function rank(extra){return evaluate(extra).dau_up_cand_tier}
function evaluate(extra){
 const s={province_size:300,province_size_level:3,province_size_baseline:300,
 'define:NProvince|MAX_PROVINCE_SIZE_VALUE':1000,'define:NProvince|PROVINCE_SIZE_LEVEL_STEP':100,slots:1,supply:{},dau_up_respect_market:1,dau_market_batch:true,dau_up_eval_kind:1,
 'county.base_popular_opinion':80,'county.county_control_baseline':80,'scope:dau_size_lead':0,
 dau_econ_tax:0,dau_econ_prosp:0,dau_econ_prosp_hi:0,dau_econ_prosp_lo:0,
 dau_econ_opinion:0,dau_econ_control:0,dau_econ_growth:0,dau_econ_slots:0,...extra}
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
checkFood('rice_resource_building_1',grain,4)
checkFood('rice_resource_building_1',null,3,{[grain]:5},grain)
checkFood('rice_resource_building_1',null,1)
checkFood('fishing_villages_1',meat,4)
checkFood('butchery_1',meat,4)
checkFood('butchery_1',meat,1,{[cow]:0})
checkFood('cattle_resource_building_1',meat,4,{[cow]:0})
checkFood('cattle_resource_building_1',meat,3,{[cow]:0},null,true)
checkFood('cattle_resource_building_2',meat,4,{[grain]:0})
checkFood('minor_grazing_1',meat,3,{[cow]:0})
for(let i=1;i<=10;i++)checkFood('fish_resource_building_'+i,meat,4)
checkFood('fish_resource_building_1','trade_good_type:trade_good_fish',4)
checkFood('guild_butchery_1',meat,4,{[cow]:30,'trade_good_type:trade_good_salt':0})
checkFood('guild_butchery_1',meat,1,{[cow]:29})
checkFood('village_butcher_1',meat,4,{[cow]:10})
checkFood('village_hunter_1','trade_good_type:trade_good_meat',4)
checkFood('smokehouse_1',meat,4,{'trade_good_type:trade_good_furs':10,'trade_good_type:trade_good_salt':0})
assert(native.indexOf('dau_residence_benefit_effect = {')>=0 && native.indexOf('dau_residence_benefit_effect = {')<native.indexOf('dau_residence_benefit_effect = yes'))
assert(!selection.includes('dau_residence_benefit_effect = {'))
console.log('26 market snapshot, food ranking and candidate cleanup cases OK')

// Scoring fixtures use real priority branches, with engine-provided values mocked.
const checks=[
 [{local:true,id:'terrace_gardens_1'},4],
 [{local:false,id:'terrace_gardens_1'},1],
 [{local:true,id:'preserved_fruit_workshops_1',supply:{'trade_good_type:trade_good_fruit':9}},1],
 [{local:true,id:'preserved_fruit_workshops_1',supply:{'trade_good_type:trade_good_fruit':10}},4],
 [{local:true,id:'preserved_fruit_workshops_1',hasMarket:false},1],
 [{dau_market_food_shortage:true,dau_econ_growth:5},3],
 [{local:true,dau_econ_growth:5},3],
 [{local:true,dau_econ_growth:5,dau_econ_slots:1,slots:0},3],
 [{local:true,dau_econ_opinion:1},2],
 [{local:true,dau_econ_control:1,dau_econ_opinion:1},2],
 [{dau_econ_opinion:2,'county.base_popular_opinion':99},2],
 [{dau_econ_control:2,'county.county_control_baseline':99},2],
 [{dau_econ_control:2,'county.county_control_baseline':100},1],
 [{dau_econ_opinion:2,'county.base_popular_opinion':100},1],
 [{dau_econ_opinion:2,'county.base_popular_opinion':-1},2],
 [{dau_econ_control:2,'county.county_control_baseline':49},2],
 [{dau_econ_control:2,dau_econ_growth:6,'county.county_control_baseline':100},3],
 [{dau_econ_prosp:1},1],
 [{dau_econ_growth:5},3],
 [{dau_econ_slots:1},1],
 [{dau_up_eval_kind:2,dau_land_q_district_kind:2,dau_market_helps_need:1,has_stationed_regiment:true,dau_land_q_category:2},1],
 [{dau_market_helps_food:2,dau_econ_control:1,dau_econ_growth:5},4],
 [{dau_market_helps_food:1,dau_econ_opinion:1},3],
 [{dau_market_helps_food:2,dau_market_blocked:true,dau_econ_growth:2,local:true},3]
]
for(const [input,expected] of checks)assert.equal(rank(input),expected,JSON.stringify(input))

const well={id:'communal_wells_2',slots:0,dau_up_eval_kind:0,dau_econ_growth:20}
const house={...well,id:'noble_townhouses_2',dau_econ_growth:10,supply:{'trade_good_type:trade_good_dyes':0}}
const houseProfile=block(profiles,'building_type:'+house.id).trim().split(' ')[0]
run(parse(block(profiles,houseProfile)),house)
assert(house.dau_market_blocked)
for(const shortage of [{local:true},{dau_market_food_shortage:true},{}]){
 for(const kind of [0,1,2]){
  const input={...house,...shortage,dau_up_eval_kind:kind,is_district_type:kind===2}
  assert.equal(rank(input),3)
  const trial={name:'growth','scope:dau_land_province.var:dau_up_cand_tier':rank(input),'scope:dau_land_province.var:dau_up_cand_score':1}
  run(cmp,trial)
  assert.equal(trial.winner,'growth')
 }
 assert.equal(rank({...well,...shortage}),3)
}
assert.equal(rank({...well,dau_econ_control:2,'county.county_control_baseline':31}),3)
assert.equal(rank({...well,province_size_baseline:1000}),1)
const inn={dau_econ_growth:-10,'scope:dau_size_lead':670-997}
assert.equal(rank(inn),0)
assert.equal(rank({...inn,dau_econ_opinion:2}),0)
assert.equal(rank({...inn,'scope:dau_size_lead':9}),0)
assert.equal(rank({...inn,'scope:dau_size_lead':10}),1)
const prep={province_size:997,province_size_level:9,province_size_baseline:1000,dau_up_eval_kind:0,id:'guild_charities_2'}
assert.equal(rank(prep),3)
assert.equal(rank({...prep,province_size_baseline:999}),1)
assert.equal(rank({...prep,dau_up_eval_kind:1}),1)
assert.equal(rank({...prep,province_size:1000,province_size_level:10}),1)
assert.equal(rank({...prep,local:true}),4)
assert.equal(rank({...prep,dau_market_blocked:true}),1)
console.log(checks.length,'priority cases, Yuancheng upgrades, size protection and advance supply OK')

const wei={'county.county_control_baseline':-2,'county.base_popular_opinion':29}
const control=evaluate({...wei,dau_econ_control:15})
const opinion=evaluate({...wei,dau_econ_opinion:15})
assert(control.dau_up_cand_score>opinion.dau_up_cand_score)
const walls=evaluate({...wei,dau_econ_control:15,dau_econ_growth:10})
const marketDistrict=evaluate({...wei,dau_econ_growth:20})
assert.equal(walls.dau_up_cand_tier,marketDistrict.dau_up_cand_tier)
assert.equal(walls.dau_up_cand_score,40)
assert.equal(marketDistrict.dau_up_cand_score,20)
assert.equal(evaluate({...wei,dau_econ_opinion:2,dau_econ_tax:50}).dau_up_cand_score,3.42)
assert.equal(rank({...wei,province_size_baseline:1090,dau_market_helps_food:1,dau_econ_control:5}),2)
assert.equal(rank({...wei,province_size_baseline:1090,dau_market_helps_food:2}),4)
assert.equal(rank({...wei,dau_econ_control:-5,dau_econ_opinion:1}),1)
console.log('Wei governance and food priority OK')
