import { entities, db } from './store.mjs';
import { canViewAllEJPData, hasEJPGrant } from '../src/lib/ejpAccess.js';
import { isAdmin, isBureauLike, hasRole, hasBadge } from '../src/lib/permissions.js';
const fail=(status,message)=>{throw Object.assign(new Error(message),{status});};
export const governanceOperationNames=new Set(['getGovernanceWorkspace','saveGovernanceReport','arbitrateGovernanceDecision']);
const active=row=>row.is_active!==false&&row.status!=='closed';
const text=(value,limit=8000)=>String(value??'').trim().slice(0,limit);
const day=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&!Number.isNaN(new Date(value+'T12:00:00Z').getTime())&&new Date(value+'T12:00:00Z').toISOString().slice(0,10)===value;
const latestDecision=(decisions,id)=>decisions.filter(d=>d.report_id===id).sort((a,b)=>b.created_date.localeCompare(a.created_date))[0];
export async function executeGovernanceOperation(name,body,user){
 if(user?.account_status!=='active'||user.first_login||(!isAdmin(user)&&!canViewAllEJPData(user)))fail(403,'Habilitation de lecture globale requise');
 const manage=isAdmin(user)||(hasEJPGrant(user,'canManagePilotageDecisions')&&isBureauLike(user));
 const authority=isAdmin(user)||hasRole(user,'bergere')||hasBadge(user,'BERGERE');
 const arbitrate=manage&&authority;
 if(name==='getGovernanceWorkspace'){
  const [fijs,members,evangelizations,integrations,incoming,reports,decisions]=await Promise.all(['FIJ','FijMember','FijEvangelization','FijIntegration','FijSummaryReport','GovernanceReport','GovernanceDecision'].map(n=>entities[n].list('-created_date',100000)));
  const live=fijs.filter(active),ids=new Set(live.map(f=>f.id));
  const outreach=evangelizations.filter(e=>ids.has(e.fij_id));
  const accepted=integrations.filter(e=>ids.has(e.fij_id)&&e.consent===true&&e.status==='accepted');
  const year=Number(body.year)||Number(new Intl.DateTimeFormat('fr-CA',{timeZone:'Europe/Paris',year:'numeric'}).format(new Date()));
  if(!Number.isInteger(year)||year<2000||year>2200)fail(400,'Année invalide');
  const trajectory=[0,1,2,3].map(q=>({quarter:'T'+(q+1),evangelized:outreach.filter(e=>e.date?.startsWith(String(year))&&Math.floor((Number(e.date.slice(5,7))-1)/3)===q).reduce((n,e)=>n+Number(e.count||0),0),integrated:new Set(accepted.filter(e=>e.date?.startsWith(String(year))&&Math.floor((Number(e.date.slice(5,7))-1)/3)===q).map(e=>e.fij_id+':'+e.member_id)).size}));
  const submitted=incoming.filter(r=>r.status==='submitted');
  return {access:{manage_reports:manage,arbitrate,authority},year,generated_at:new Date().toISOString(),totals:{evangelized:outreach.reduce((n,e)=>n+Number(e.count||0),0),accompanying:members.filter(m=>ids.has(m.fij_id)&&m.is_active!==false).length,integrated:new Set(accepted.map(e=>e.fij_id+':'+e.member_id)).size},fijs:live.map(f=>({id:f.id,name:f.name})),trajectory,incoming:submitted.map(r=>({id:r.id,fij_id:r.fij_id,period_start:r.period_start,period_end:r.period_end,facts:r.facts,observations:r.observations,recommendations:r.recommendations,submitted_at:r.submitted_at})),reports:reports.filter(r=>!authority||isAdmin(user)||r.status==='submitted').map(r=>({...r,decision:latestDecision(decisions,r.id)||null})),decisions};
 }
 if(name==='saveGovernanceReport'){
  if(!manage)fail(403,'Habilitation du Bureau requise pour enregistrer un compte rendu');
  const old=body.report_id?await entities.GovernanceReport.get(body.report_id):null;
  if(old?.status==='submitted')fail(409,'Le compte rendu transmis est figé. Créer une nouvelle version.');
  if(!day(body.period_start)||!day(body.period_end)||body.period_start>body.period_end)fail(400,'Période du compte rendu invalide');
  if(!['draft','submitted'].includes(body.status))fail(400,'Statut invalide');
  const sourceIds=[...new Set(Array.isArray(body.source_ids)?body.source_ids:[])];
  const sources=await Promise.all(sourceIds.map(id=>entities.FijSummaryReport.get(id)));
  if(sources.some(r=>r.status!=='submitted'))fail(400,'Seuls les comptes rendus transmis peuvent être cités');
  const sourceFacts=sources.map(r=>({id:r.id,fij_id:r.fij_id??null,period_start:r.period_start,period_end:r.period_end,facts:r.facts,observations:r.observations||'',recommendations:r.recommendations||'',submitted_at:r.submitted_at}));
  const row={period_start:body.period_start,period_end:body.period_end,observations:text(body.observations),bureau_decisions:text(body.bureau_decisions),source_ids:sourceIds,source_snapshot:sourceFacts,status:body.status,updated_by:user.id,...body.status==='submitted'?{submitted_at:new Date().toISOString(),submitted_by:user.id}: {}};
  db.exec('BEGIN IMMEDIATE');try{const report=old?await entities.GovernanceReport.update(old.id,row):await entities.GovernanceReport.create({...row,created_by_id:user.id});await entities.AuditLog.create({action:body.status==='submitted'?'governance_report_submitted':'governance_report_saved',entity_type:'GovernanceReport',entity_id:report.id,performed_by_id:user.id});db.exec('COMMIT');return {report};}catch(e){db.exec('ROLLBACK');throw e;}
 }
 if(name==='arbitrateGovernanceDecision'){
  if(!arbitrate)fail(403,'Arbitrage réservé à l’Autorité habilitée');
  const report=await entities.GovernanceReport.get(body.report_id);
  if(report.status!=='submitted')fail(400,'Le compte rendu doit être transmis avant arbitrage');
  if(!['validated','deferred'].includes(body.status))fail(400,'Arbitrage invalide');
  const content=text(body.text,6000);if(!content)fail(400,'Renseigne le texte de la décision');
  const prior=(await entities.GovernanceDecision.filter({report_id:report.id},'-created_date',1))[0];
  if(prior?.status===body.status&&prior.text===content)return {decision:prior};
  db.exec('BEGIN IMMEDIATE');try{const decision=await entities.GovernanceDecision.create({report_id:report.id,status:body.status,text:content,decided_by:user.id,decided_at:new Date().toISOString(),report_submitted_at:report.submitted_at});await entities.AuditLog.create({action:'governance_authority_decision',entity_type:'GovernanceDecision',entity_id:decision.id,performed_by_id:user.id,status:body.status});db.exec('COMMIT');return {decision};}catch(e){db.exec('ROLLBACK');throw e;}
 }
 fail(400,'Opération de gouvernance inconnue');
}

