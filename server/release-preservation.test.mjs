import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtemp,mkdir,readFile,rm,writeFile,unlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve,sep} from 'node:path';
import {prepareReleasePreservation,verifyReleasePreservation} from './release-preservation.mjs';
test('release boot backs up online SQLite once, preserves original rows/credentials/files and excludes backups',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'ejp-release-preservation-'));let live;
 try{
  const source=new DatabaseSync(join(dir,'ejp.sqlite'));
  source.exec('PRAGMA journal_mode=WAL;CREATE TABLE records(entity TEXT,id TEXT,data TEXT,PRIMARY KEY(entity,id));CREATE TABLE credentials(id TEXT PRIMARY KEY,hash TEXT);CREATE TABLE uploaded_files(id TEXT PRIMARY KEY,name TEXT);');
  const original=JSON.stringify({id:'member-original',full_name:'Private original name',growth_status:'regulier'});
  source.prepare('INSERT INTO records VALUES(?,?,?)').run('FijMember','member-original',original);
  source.prepare('INSERT INTO credentials VALUES(?,?)').run('account-original','fixture-secret-credential-hash');
  source.prepare('INSERT INTO uploaded_files VALUES(?,?)').run('upload-original','Private name.pdf');
  await mkdir(join(dir,'files'));await writeFile(join(dir,'files','upload-original'),'original-media-bytes');
  const logs=[],log=event=>logs.push(event);
  const first=await prepareReleasePreservation({dataDir:dir,log});
  assert.equal(first.backupCreated,true);assert.equal(Object.keys(first.baseline.files).length,1);
  const originalBackup=await readFile(first.backupPath),originalManifest=await readFile(first.manifestPath);
  assert.ok(!originalManifest.includes(Buffer.from('fixture-secret-credential-hash')));
  assert.ok(!originalManifest.includes(Buffer.from('Private original name')));
  // The backup includes committed WAL content, not just the main SQLite file.
  const backupDb=new DatabaseSync(first.backupPath,{readOnly:true});
  assert.equal(backupDb.prepare('SELECT data FROM records WHERE id=?').get('member-original').data,original);backupDb.close();source.close();
  process.env.EJP_DATA_DIR=dir;process.env.EJP_DEFER_LISTEN='1';
  await import('./index.mjs');
  live=await import('./store.mjs');
  const result=await verifyReleasePreservation(first,{log});
  assert.equal(result.preserved,true);assert.deepEqual(result.missing,{records:0,credentials:0,uploads:0,files:0});assert.deepEqual(result.changed,result.missing);
  assert.equal(live.db.prepare('SELECT data FROM records WHERE id=?').get('member-original').data,original);
  assert.equal(live.db.prepare('SELECT hash FROM credentials WHERE id=?').get('account-original').hash,'fixture-secret-credential-hash');
  assert.equal((await readFile(join(dir,'files','upload-original'))).toString(),'original-media-bytes');
  // Legitimate between-boot changes become the next baseline; no backup overwrite.
  live.db.prepare('UPDATE records SET data=? WHERE id=?').run(JSON.stringify({id:'member-original',notes:'Legitimate user update'}),'member-original');
  const second=await prepareReleasePreservation({dataDir:dir,log});assert.equal(second.backupCreated,false);
  assert.deepEqual(await readFile(second.backupPath),originalBackup);assert.deepEqual(await readFile(second.manifestPath),originalManifest);
  await live.entities.FijMember.create({fij_id:'new-family',full_name:'New allowed record'});
  assert.equal((await verifyReleasePreservation(second,{log})).preserved,true);
  await unlink(join(dir,'files','upload-original'));
  await assert.rejects(verifyReleasePreservation(second,{log}),/Préservation des données non confirmée/);
  assert.equal(logs.at(-1).missing.files,1);
  assert.ok(!JSON.stringify(logs).includes('fixture-secret'));assert.ok(!JSON.stringify(logs).includes('upload-original'));
  assert.ok(!JSON.stringify(logs).includes('member-original'));
 }finally{live?.db.close();const absolute=resolve(dir);assert.ok(absolute.startsWith(resolve(tmpdir())+sep));await rm(absolute,{recursive:true,force:true});}
});
