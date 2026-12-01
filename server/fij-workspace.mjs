import { randomUUID } from 'node:crypto';
import { entities, db } from './store.mjs';
import { getRoles, isAdmin, isBureauLike } from '../src/lib/permissions.js';
import { isPilotOfFij, canOperateFij, withFijPillars } from '../src/lib/fijPermissions.js';
import { canViewAllEJPData } from '../src/lib/ejpAccess.js';
import { validDay, validTime } from '../src/lib/calendarPolicy.js';
import { syncStarsNotifications } from './calendar.mjs';
const fail=(status,message)=>{throw Object.assign(new Error(message),{status});};
const all=name=>entities[name].list(null,100000);
const active=row=>row.status?row.status==='active':row.is_active!==false;
const text=(value,max=5000)=>typeof value==='string'?value.trim().slice(0,max):'';
export const SERVIR_STAGES=['decouvrir','se_former','servir','transmettre'];
export const fijWorkspaceOperations=new Set(['getFijWorkspace','saveFijInformation','nominateFijTeam','saveFijMember','saveFijEvangelization','saveFijIntegration','saveFijAttendanceReport','saveFijProgram','saveFijSummaryReport']);
export async function fijContext(user){
 if(user?.account_status!=='active'||user.first_login)fail(403,'Compte actif requis');
 const [departments,memberships,rawFijs,linkedMembers]=await Promise.all([all('Department'),all('DepartmentMember'),all('FIJ'),all('FijMember')]);
 const fijs=rawFijs.map(f=>withFijPillars(f,linkedMembers));
 const coord=departments.find(d=>d.slug==='coordination-fij'&&d.is_active!==false);
 const coordination=isAdmin(user)||getRoles(user).some(r=>['coordination_fij','referent_fij'].includes(r))||Boolean(coord&&memberships.some(m=>m.user_id===user.id&&m.department_id===coord.id&&active(m)));
 const direction=isBureauLike(user)&&canViewAllEJPData(user);
 const visible=fijs.filter(f=>f.is_active!==false&&(coordination||direction||canOperateFij(user,f)));
 return {user,coordination,direction,visible,departments,memberships};
}
function write(entity,id,input){const now=new Date().toISOString();const old=id?JSON.parse(db.prepare('SELECT data FROM records WHERE entity=? AND id=?').get(entity,id)?.data||'null'):null;if(id&&!old)fail(404,'Enregistrement introuvable');const row={...old,...input,id:id||randomUUID(),created_date:old?.created_date||now,updated_date:now};db.prepare('INSERT INTO records(entity,id,data) VALUES(?,?,?) ON CONFLICT(entity,id) DO UPDATE SET data=excluded.data').run(entity,row.id,JSON.stringify(row));return row;}
function transaction(fn){db.exec('BEGIN IMMEDIATE');try{const result=fn();db.exec('COMMIT');return result;}catch(error){db.exec('ROLLBACK');throw error;}}
function audit(action,entity,row,user){write('AuditLog',null,{action,entity_type:entity,entity_id:row.id,performed_by_id:user.id});}
function save(entity,id,input,user){return transaction(()=>{const row=write(entity,id,{...input,...(!id?{created_by_id:user.id}:{})});audit('fij_workspace_saved',entity,row,user);return row;});}
function checkVersion(row,expected){if(expected&&row.updated_date!==expected)fail(409,'Ces informations ont changé. Actualisez avant de réessayer.');}
function stage(value){if(value!==undefined&&!SERVIR_STAGES.includes(value))fail(400,'Étape du parcours Servir invalide');return value;}
function sameFamily(old,fij){if(old&&old.fij_id!==fij.id)fail(403,'Enregistrement hors de cette FIJ');}
function countTotals(members,evangelizations,integrations){return {evangelized:evangelizations.reduce((sum,row)=>sum+Number(row.count||0),0),accompanying:members.filter(m=>m.is_active!==false).length,integrated:new Set(integrations.filter(i=>i.consent&&i.status==='accepted').map(i=>i.fij_id+':'+i.member_id)).size};}
function responsibility(fij,member){if(fij.pilot_member_id===member.id||(!fij.pilot_member_id&&member.user_id&&member.user_id===fij.pilot_user_id))return 'Pilote';if(fij.copilot_member_id===member.id||(!fij.copilot_member_id&&member.user_id&&(member.user_id===fij.copilot_user_id||(!fij.canonical_team&&(fij.co_pilot_user_ids||[]).includes(member.user_id)))))return 'Copilote';return member.is_pillar?'Pilier':'Membre';}
export async function executeFijWorkspace(name,body,user){
 const ctx=await fijContext(user);const fij=body.fij_id?ctx.visible.find(f=>f.id===body.fij_id):null;
 if(body.fij_id&&!fij)fail(403,'FIJ non accessible');
 const [members,evangelizations,integrations,reports,programs,summaries]=await Promise.all(['FijMember','FijEvangelization','FijIntegration','FijPresenceReport','FijServiceProgram','FijSummaryReport'].map(all));
 const visibleIds=new Set(ctx.visible.map(f=>f.id));const ownRows=rows=>rows.filter(r=>visibleIds.has(r.fij_id)&&(!fij||r.fij_id===fij.id));
 const readableMembers=ownRows(members);const totals=countTotals(readableMembers,ownRows(evangelizations),ownRows(integrations));
 const operational=ctx.coordination||Boolean(fij&&canOperateFij(user,fij));
 const appointPillars=ctx.coordination||Boolean(fij&&isPilotOfFij(user,fij));
 if(name==='getFijWorkspace'){
  const users=ctx.coordination?await all('User'):[];
  const coordinatorIds=new Set(ctx.memberships.filter(m=>active(m)&&ctx.departments.some(d=>d.slug==='coordination-fij'&&d.is_active!==false&&d.id===m.department_id)).map(m=>m.user_id));
  const enriched=ctx.visible.map(f=>{const stats=countTotals(members.filter(m=>m.fij_id===f.id),evangelizations.filter(m=>m.fij_id===f.id),integrations.filter(m=>m.fij_id===f.id));return {...f,metrics:stats,evangelized:stats.evangelized,accompanied:stats.accompanying,integrations:stats.integrated};});
  const selectedMembers=operational?readableMembers.map(m=>({...m,responsibility:responsibility(fij||ctx.visible.find(f=>f.id===m.fij_id),m),coordination_member:coordinatorIds.has(m.user_id)||users.some(u=>u.id===m.user_id&&getRoles(u).some(r=>['coordination_fij','referent_fij'].includes(r)))})):[];
  const myResponsibilities=members.filter(m=>m.user_id===user.id&&visibleIds.has(m.fij_id)&&m.is_active!==false).map(m=>({fij_id:m.fij_id,responsibility:responsibility(ctx.visible.find(f=>f.id===m.fij_id),m)}));
  for(const family of ctx.visible){
   if(family.pilot_user_id===user.id&&!myResponsibilities.some(row=>row.fij_id===family.id&&row.responsibility==='Pilote'))myResponsibilities.push({fij_id:family.id,responsibility:'Pilote'});
   if((family.copilot_user_id===user.id||(!family.canonical_team&&(family.co_pilot_user_ids||[]).includes(user.id)))&&!myResponsibilities.some(row=>row.fij_id===family.id&&row.responsibility==='Copilote'))myResponsibilities.push({fij_id:family.id,responsibility:'Copilote'});
  }
  return {access:{coordination:ctx.coordination,direction:ctx.direction},permissions:{edit_information:operational,edit_members:operational,nominate:ctx.coordination,pillars:appointPillars},my_responsibilities:myResponsibilities,fijs:enriched,fij:fij?enriched.find(f=>f.id===fij.id):null,totals,metrics:totals,members:selectedMembers,evangelizations:operational?ownRows(evangelizations):[],integrations:operational?ownRows(integrations):[],reports:ownRows(reports).filter(r=>operational||r.status==='submitted').map(r=>operational?r:({id:r.id,fij_id:r.fij_id,meeting_date:r.meeting_date,title:r.title,status:r.status,present_count:r.present_count,absent_count:r.absent_count,excused_count:r.excused_count})),programs:ownRows(programs).map(r=>operational?r:({id:r.id,fij_id:r.fij_id,date:r.date,title:r.title,service:r.service,status:r.status})),summary_reports:summaries.filter(r=>(visibleIds.has(r.fij_id)||(!r.fij_id&&(ctx.coordination||ctx.direction)))&&(!fij||r.fij_id===fij.id)).filter(r=>operational||r.status==='submitted'),users:ctx.coordination?users.filter(u=>u.account_status==='active').map(u=>({id:u.id,full_name:u.full_name||[u.first_name,u.last_name].filter(Boolean).join(' ')})):[]};
 }
 if(name==='saveFijSummaryReport'){
  if(!fij&&!ctx.coordination)fail(403,'Consolidation réservée à la coordination');
  if(fij&&!operational)fail(403,'Modification réservée à cette FIJ');
  if(!validDay(body.period_start)||!validDay(body.period_end)||body.period_start>body.period_end)fail(400,'Période invalide');
  if(!['draft','submitted'].includes(body.status))fail(400,'Statut de compte rendu invalide');
  const old=body.id?summaries.find(r=>r.id===body.id):null;if(body.id&&!old)fail(404,'Compte rendu introuvable');
  if(old&&(old.fij_id||null)!==(fij?.id||null))fail(403,'Compte rendu hors périmètre');
  if(old?.status==='submitted')fail(409,'Ce compte rendu transmis est figé. Créez une nouvelle version.');checkVersion(old||{},body.expected_updated_date);
  const period=r=>r.date>=body.period_start&&r.date<=body.period_end;
  const facts=countTotals(readableMembers,ownRows(evangelizations).filter(period),ownRows(integrations).filter(period));
  const row=save('FijSummaryReport',old?.id,{fij_id:fij?.id||null,scope:fij?'fij':'coordination',period_start:body.period_start,period_end:body.period_end,facts,observations:text(body.observations),recommendations:ctx.coordination?text(body.recommendations):'',status:body.status,submitted_at:body.status==='submitted'?new Date().toISOString():null,submitted_by:user.id,submitted_by_name:user.full_name||''},user);return {report:row};
 }
 if(!fij)fail(400,'Choisissez une FIJ');if(!operational)fail(403,'Modification réservée au pilote ou à la coordination');
 if(name==='saveFijInformation'){
  const input=body.information||{},allowed=['name','meeting_day','meeting_time','address','description','city','campus'];
  if(!text(input.name,180))fail(400,'Nom de FIJ requis');if(input.meeting_time&&!validTime(input.meeting_time))fail(400,'Heure invalide');
  checkVersion(fij,body.expected_updated_date);const patch=Object.fromEntries(allowed.filter(k=>Object.hasOwn(input,k)).map(k=>[k,text(input[k],k==='description'?5000:500)]));
  return {fij:save('FIJ',fij.id,patch,user)};
 }
 const familyMembers=members.filter(m=>m.fij_id===fij.id);
 if(name==='nominateFijTeam'){
  if(!ctx.coordination)fail(403,'La coordination nomme le pilote et le copilote');
  const pilot=body.pilot_member_id||'',copilot=body.copilot_member_id||'';if(pilot&&pilot===copilot)fail(400,'Le pilote et le copilote doivent être deux personnes différentes');
  for(const id of [pilot,copilot])if(id&&!familyMembers.some(m=>m.id===id&&m.is_active!==false))fail(400,'Choisissez un membre actif de cette FIJ');
  checkVersion(fij,body.expected_updated_date);const p=familyMembers.find(m=>m.id===pilot),c=familyMembers.find(m=>m.id===copilot);
  if(p?.user_id&&c?.user_id&&p.user_id===c.user_id)fail(400,'Un même compte ne peut occuper les deux postes');
  const users=await all('User');for(const m of [p,c])if(m?.user_id&&!users.some(u=>u.id===m.user_id&&u.account_status==='active'))fail(400,'Le compte associé à ce membre est inactif');
  const row=transaction(()=>{const row=write('FIJ',fij.id,{pilot_member_id:pilot,copilot_member_id:copilot,pilot_user_id:p?.user_id||'',pilot_name:p?.full_name||'',copilot_user_id:c?.user_id||'',copilot_name:c?.full_name||'',canonical_team:true,team_history:[...(fij.team_history||[]),{date:new Date().toISOString(),actor_id:user.id,previous:{pilot_member_id:fij.pilot_member_id||null,copilot_member_id:fij.copilot_member_id||null,pilot_user_id:fij.pilot_user_id||null,copilot_user_id:fij.copilot_user_id||null},next:{pilot_member_id:pilot,copilot_member_id:copilot}}]});audit('fij_team_nominated','FIJ',row,user);return row;});return {fij:row};
 }
 if(name==='saveFijMember'){
  const old=body.id?familyMembers.find(m=>m.id===body.id):null;if(body.id&&!old)fail(403,'Membre hors de cette FIJ');const input=body.member||{};
  if(!text(input.full_name,180))fail(400,'Nom du membre requis');checkVersion(old||{},body.expected_updated_date);stage(input.servir_stage);
  const patch={full_name:text(input.full_name,180),fij_id:fij.id,fij_name:fij.name};for(const key of ['phone','email','notes'])if(Object.hasOwn(input,key))patch[key]=text(input[key],key==='notes'?5000:250);
  if(Object.hasOwn(input,'servir_stage'))patch.servir_stage=input.servir_stage;
  if(Object.hasOwn(input,'pillar')){if(!appointPillars)fail(403,'Seuls le pilote, le copilote ou la coordination nomment les piliers');if(old&&['Pilote','Copilote'].includes(responsibility(fij,old)))fail(403,'Le pilote et le copilote sont désignés par la coordination');patch.is_pillar=Boolean(input.pillar);}
  if(Object.hasOwn(input,'user_id')){if(!ctx.coordination)fail(403,'Seule la coordination peut relier un compte');if(old&&[fij.pilot_member_id,fij.copilot_member_id].includes(old.id)&&input.user_id!==old.user_id)fail(409,'Retirez la désignation avant de changer le compte associé');if(input.user_id){const u=await entities.User.get(input.user_id).catch(()=>null);if(!u||u.account_status!=='active')fail(400,'Compte associé invalide');if(familyMembers.some(m=>m.id!==old?.id&&m.user_id===u.id))fail(409,'Ce compte est déjà lié dans cette FIJ');}patch.user_id=input.user_id||'';}
  if(old?.servir_stage!==patch.servir_stage&&patch.servir_stage)patch.servir_history=[...(old?.servir_history||[]),{date:new Date().toISOString(),stage:patch.servir_stage,actor_id:user.id}];
  return {member:save('FijMember',old?.id,{...(!old?{is_active:true}:{}),...patch},user)};
 }
 if(name==='saveFijEvangelization'){
  const old=body.id?evangelizations.find(r=>r.id===body.id):null;if(body.id&&!old)fail(404,'Sortie introuvable');sameFamily(old,fij);if(!validDay(body.date)||!Number.isInteger(body.count)||body.count<1||body.count>100000)fail(400,'Date ou nombre de personnes invalide');checkVersion(old||{},body.expected_updated_date);
  return {evangelization:save('FijEvangelization',old?.id,{fij_id:fij.id,date:body.date,count:body.count},user)};
 }
 if(name==='saveFijIntegration'){
  const member=familyMembers.find(m=>m.id===body.member_id&&m.is_active!==false);if(!member)fail(400,'Choisissez une personne accompagnée dans cette FIJ');if(body.consent!==true||!validDay(body.date))fail(400,'Accord de la personne et date requis');
  const existing=integrations.find(r=>r.fij_id===fij.id&&r.member_id===member.id);if(existing)return {integration:existing};
  return {integration:save('FijIntegration',null,{fij_id:fij.id,member_id:member.id,date:body.date,consent:true,status:'accepted',destination_status:'awaiting_connection'},user)};
 }
 if(name==='saveFijAttendanceReport'){
  const old=body.id?reports.find(r=>r.id===body.id):null;if(body.id&&!old)fail(404,'Compte rendu introuvable');sameFamily(old,fij);if(old?.status==='submitted')fail(409,'Ce compte rendu transmis est figé. Créez une nouvelle version.');checkVersion(old||{},body.expected_updated_date);
  const input=body.report||{};if(!validDay(input.meeting_date)||!['draft','submitted'].includes(input.status))fail(400,'Date ou statut invalide');
  if(!input.attendance||typeof input.attendance!=='object'||Array.isArray(input.attendance))fail(400,'Présences invalides');
  for(const [id,value] of Object.entries(input.attendance))if(!familyMembers.some(m=>m.id===id)||!['present','absent','excused','unrecorded','late'].includes(value))fail(400,'Présence hors FIJ ou statut invalide');
  const guests=input.guests||[];if(!Array.isArray(guests)||guests.length>500||guests.some(g=>typeof g!=='string'||g.length>180))fail(400,'Liste des invités invalide');
  if(input.meal_count!==undefined&&input.meal_count!==null&&(!Number.isInteger(input.meal_count)||input.meal_count<0||input.meal_count>10000))fail(400,'Nombre de participants au repas invalide');
  const attendance={...input.attendance};return {report:save('FijPresenceReport',old?.id,{fij_id:fij.id,fij_name:fij.name,meeting_date:input.meeting_date,title:text(input.title,180)||'Rencontre FIJ',attendance,guests:guests.map(g=>g.trim()).filter(Boolean),meal_count:input.meal_count??null,observations:text(input.observations),follow_up_actions:text(input.follow_up_actions??old?.follow_up_actions),status:input.status,submitted_at:input.status==='submitted'?new Date().toISOString():null,submitted_by:user.id,submitted_by_name:user.full_name||'',present_count:Object.values(attendance).filter(s=>s==='present'||s==='late').length,absent_count:Object.values(attendance).filter(s=>s==='absent').length,excused_count:Object.values(attendance).filter(s=>s==='excused').length},user)};
 }
 if(name==='saveFijProgram'){
  const old=body.id?programs.find(r=>r.id===body.id):null;if(body.id&&!old)fail(404,'Service introuvable');sameFamily(old,fij);checkVersion(old||{},body.expected_updated_date);const input=body.program||{},member=familyMembers.find(m=>m.id===input.member_id&&m.is_active!==false);
  if(!member||!validDay(input.date)||!text(input.title,180)||!text(input.service,180))fail(400,'Date, rencontre, service et membre requis');
  const program=save('FijServiceProgram',old?.id,{fij_id:fij.id,fij_name:fij.name,date:input.date,title:text(input.title,180),member_id:member.id,user_id:member.user_id||null,service:text(input.service,180),status:input.status==='cancelled'?'cancelled':'planned'},user);
  if(member.user_id&&program.status==='planned'&&(!old||['date','title','service','member_id'].some(k=>old[k]!==program[k])))await entities.StarNotification.create({user_id:member.user_id,title:'Service FIJ programmé',message:`${fij.name} · ${program.date} · ${program.service}`,notification_type:'program',link:'/app/agenda?date='+program.date,is_read:false,source_type:'FijServiceProgram',source_id:program.id});
  await syncStarsNotifications();return {program};
 }
 fail(404,'Opération FIJ inconnue');
}
