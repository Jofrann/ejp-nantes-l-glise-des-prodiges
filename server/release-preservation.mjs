import { DatabaseSync, backup } from 'node:sqlite';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { access, chmod, link, mkdir, readFile, readdir, readlink, unlink, writeFile } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
export const RELEASE_ID='four-spaces-20261130';
const hash=value=>createHash('sha256').update(value).digest('hex');
const exists=async path=>{try{await access(path);return true;}catch{return false;}};
const zero=()=>({records:0,credentials:0,uploads:0,files:0});
const logger=event=>console.log('EJP_RELEASE_PRESERVATION '+JSON.stringify(event));
function snapshotDatabase(path){
 const source=new DatabaseSync(path,{readOnly:true});
 try{
  const integrity=source.prepare('PRAGMA integrity_check').all().every(row=>Object.values(row)[0]==='ok');
  if(!integrity)throw new Error('Intégrité de la base SQLite non confirmée');
  const tables=new Set(source.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(row=>row.name));
  const rows=(table,select)=>tables.has(table)?source.prepare(select).all():[];
  source.exec('BEGIN');
  try{return {integrity:'ok',records:Object.fromEntries(rows('records','SELECT entity,id,data FROM records').map(row=>[JSON.stringify([row.entity,row.id]),hash(String(row.data))])),credentials:Object.fromEntries(rows('credentials','SELECT id,hash FROM credentials').map(row=>[row.id,hash(String(row.hash))])),uploads:Object.fromEntries(rows('uploaded_files','SELECT * FROM uploaded_files').map(row=>[row.id,hash(JSON.stringify(row))]))};}
  finally{source.exec('ROLLBACK');}
 }finally{source.close();}
}
async function fileFingerprint(path){const digest=createHash('sha256');for await(const chunk of createReadStream(path))digest.update(chunk);return digest.digest('hex');}
async function snapshotFiles(root){
 const files={};
 async function walk(path){for(const entry of await readdir(path,{withFileTypes:true})){
  if(path===root&&(entry.name==='ejp-backups'||['ejp.sqlite','ejp.sqlite-wal','ejp.sqlite-shm','ejp.sqlite-journal'].includes(entry.name)))continue;
  const full=join(path,entry.name),key=relative(root,full).split('\\').join('/');
  if(entry.isDirectory())await walk(full);
  else if(entry.isFile())files[key]=await fileFingerprint(full);
  else if(entry.isSymbolicLink())files[key]=hash('symlink:'+await readlink(full));
 }}
 if(await exists(root))await walk(root);return files;
}
async function currentSnapshot(root){const path=join(root,'ejp.sqlite');return {...(await exists(path)?snapshotDatabase(path):{integrity:'not_applicable',records:{},credentials:{},uploads:{}}),files:await snapshotFiles(root)};}
const counts=snapshot=>Object.fromEntries(Object.keys(zero()).map(key=>[key,Object.keys(snapshot[key]||{}).length]));
// The first release backup is immutable. Every boot compares its own before/after
// snapshots so legitimate user changes between restarts do not fail the release.
export async function prepareReleasePreservation({dataDir=process.env.EJP_DATA_DIR||'.local-data',log=logger}={}){
 const root=resolve(dataDir),directory=join(root,'ejp-backups',RELEASE_ID),sourcePath=join(root,'ejp.sqlite');
 await mkdir(directory,{recursive:true,mode:0o700});
 const backupPath=join(directory,'ejp.sqlite'),manifestPath=join(directory,'before-manifest.json');let backupCreated=false;
 if(await exists(sourcePath)&&!await exists(backupPath)){
  const temporary=join(directory,'ejp.sqlite.'+randomUUID()+'.partial'),source=new DatabaseSync(sourcePath,{readOnly:true});
  try{await backup(source,temporary);snapshotDatabase(temporary);await chmod(temporary,0o600);try{await link(temporary,backupPath);backupCreated=true;}catch(error){if(error.code!=='EEXIST')throw error;}}
  finally{source.close();if(await exists(temporary))await unlink(temporary);}
 }
 const baseline=await currentSnapshot(root);
 if(await exists(backupPath))snapshotDatabase(backupPath);
 if(!await exists(manifestPath)){
  const original=await exists(backupPath)?{...snapshotDatabase(backupPath),files:baseline.files}:baseline;
  const manifest={release:RELEASE_ID,created_at:new Date().toISOString(),...original};
  try{await writeFile(manifestPath,JSON.stringify(manifest),{flag:'wx',mode:0o600});}catch(error){if(error.code!=='EEXIST')throw error;}
 }else{
  const prior=JSON.parse(await readFile(manifestPath,'utf8'));
  if(prior.release!==RELEASE_ID||!prior.records||!prior.credentials||!prior.files)throw new Error('Manifeste de préservation de version invalide');
 }
 const result={root,baseline,release:RELEASE_ID,backupPath,manifestPath,backupCreated};
 log({release:RELEASE_ID,phase:'before',backup_created:backupCreated,backup_available:await exists(backupPath),integrity:baseline.integrity,counts:counts(baseline)});
 return result;
}
export async function verifyReleasePreservation(context,{log=logger}={}){
 const after=await currentSnapshot(context.root),missing=zero(),changed=zero();
 for(const key of Object.keys(missing))for(const [id,fingerprint] of Object.entries(context.baseline[key]||{})){
  if(!Object.hasOwn(after[key]||{},id))missing[key]++;
  else if(after[key][id]!==fingerprint)changed[key]++;
 }
 const preserved=Object.values(missing).every(n=>n===0)&&Object.values(changed).every(n=>n===0)&&after.integrity==='ok';
 const report={release:RELEASE_ID,phase:'after',integrity:after.integrity,preserved,before:counts(context.baseline),after:counts(after),missing,changed};
 log(report);
 if(!preserved)throw new Error('Préservation des données non confirmée : démarrage interrompu');
 return report;
}
