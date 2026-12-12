// node rank.cjs MOD_PATH GAME/common/domiciles/buildings [MOD_BUILDINGS_DIR ...]
// Last definition wins. Pass only the effective building folders in load order.
const fs=require('fs'),path=require('path'),assert=require('assert')
const [root,...directories]=process.argv.slice(2)
assert(root && directories.length,'Expected the mod and at least one buildings directory')
const fx=k=>path.join(root,'common/scripted_effects/dau_'+k+'.txt')
const read=k=>fs.readFileSync(fx(k),'utf8')
const db=new Map()
for(const dir of directories)for(const file of fs.readdirSync(dir).filter(k=>k.endsWith('.txt')).sort()){
 const source=fs.readFileSync(path.join(dir,file),'utf8').replace(/#[^\n]*/g,'')
 const constants=new Map(Array.from(source.matchAll(/^\s*(@\w+)\s*=\s*(-?[\d.]+)/gm),m=>[m[1],m[2]]))
 // Ignore nested conditional effects, refund blocks and AI weights.
 for(const [,id,body] of source.matchAll(/^(\w+)\s*=\s*\{([\s\S]*?)^\}/gm)){
  if(!body.includes('allowed_domicile_types'))continue
  const item={mods:{},slots:0},stack=[]
  for(const [,key,value,close] of body.matchAll(/([\w.]+)\s*=\s*(\{|[\w.@+-]+)|(\})/g)){
   if(close){stack.pop();continue}
   if(value==='{'){stack.push(key);continue}
   if(!stack.length && key==='previous_building')item.parent=value
   let v=Number(constants.get(value)??value)
   if(!stack.length && key==='internal_slots' && Number.isFinite(v))item.slots=v
   if(stack.length!==1||!['character_modifier','province_modifier'].includes(stack[0]))continue
   if(!Number.isFinite(v)){
    if(!/_(?:income|gold)_(?:micro|minor|small|medium|moderate|large|major|huge|massive|tiny|big|great|substantial|significant)$/.test(value))continue
    v=0.01
   }
   item.mods[key]=v
  }
  db.set(id,item)
 }
}
function score(id){
 const item=db.get(id)
 if(!item)return 0
 const prev=db.get(item.parent),m=item.mods
 let v=0
 if((m.domicile_external_slots_capacity_add||0)>(prev?.mods.domicile_external_slots_capacity_add||0))v+=120
 v+=Math.min(3,Math.max(0,item.slots-(prev?.slots||0)))*45
 for(const [k,x] of Object.entries(m)){
  const improvement=x-(prev?.mods[k]||0)
  if(k==='domicile_build_speed'&&improvement<0){v+=22;continue}
  if(x<=0)continue
  let w=0
  if(/^(?:domicile_monthly_gold|monthly_income|tax_mult|monthly_treasury|trade_capacity|trade_competitiveness)/.test(k))w=32
  else if(/^(monthly_dynasty_prestige|prosperity_growth|development_growth|domain_limit|domicile_building_slots)/.test(k))w=25
  else if(/^(domicile_monthly_|monthly_merit|herd_capacity|monthly_prestige|monthly_piety)/.test(k))w=16
  else if(/^(health|stewardship|diplomacy|learning|martial|intrigue|men_at_arms_cap|provisions_capacity|character_travel_safety|.*lifestyle_xp_gain)/.test(k))w=8
  if(w)v+=improvement>0?w+Math.min(6,Math.round(improvement*10)):1
 }
 return v
}
const marker='# Generated residence benefits. Rebuild with rank.cjs.'
const text=read('generated_selection').split(marker)[0].trimEnd()
const ids=new Set([...Array.from(text.replace(/^\uFEFF/,'').matchAll(/^dau_consider_(\w+) =/gm),m=>m[1]),...Array.from(read('domicile_native_catalog').matchAll(/BUILDING = (\w+) MAIN/g),m=>m[1])])
assert(ids.size>0&&db.size>0)
const known=[...ids].filter(id=>db.has(id)),ranked=known.filter(id=>score(id)>0).sort()
const rows=ranked.map(id=>'        flag:'+id+' = { change_variable = { name = dau_c_score add = '+score(id)+' } }')
console.log({definitions:db.size,ids:ids.size,known:known.length,ranked:ranked.length,missing:[...ids].filter(k=>!db.has(k)).slice(0,4)})
console.log(ranked.filter(id=>/garden_(leisure|fruit)_04|camp_main_02|baggage_train_0/.test(id)).slice(0,10).map(id=>[id,score(id)]))
const out=marker+'\ndau_residence_benefit_effect = {\n    switch = {\n        trigger = var:dau_rank_key\n'+rows.join('\n')+'\n        fallback = { }\n    }\n}\n'
const native=read('domicile_native')
const boundary=native.indexOf('dau_native_domicile_price_effect = {')
assert(boundary>=0)
fs.writeFileSync(fx('domicile_native'),('\uFEFF'+out+'\n'+native.slice(boundary)).replace(/\r?\n/g,text.includes('\r\n')?'\r\n':'\n'))

