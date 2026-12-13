import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import cds from '@sap/cds';
import {TABLES,encryptSnapshot,decryptSnapshot,collectSnapshot,restoreIntoEmptyDatabase,saveAutomaticBackup,validateSnapshot} from '../srv/portable-backups.js';
import scheduledBackup,{config as scheduledConfig} from '../netlify/functions/stock-backup.mjs';
import {deploymentContext} from '../web/deployment-context.js';

test('Planification : 23 h UTC et aucune copie sur la démonstration ou les previews',async()=>{
 const oldMode=process.env.STOCK_DEMO_MODE,oldContext=process.env.CONTEXT;
 try{
  assert.equal(scheduledConfig.schedule,'0 23 * * *');
  assert.equal(deploymentContext({deploy:{context:'production',published:true}}),'production');
  assert.equal(deploymentContext({deploy:{context:'production',published:false}}),'unpublished');
  process.env.STOCK_DEMO_MODE='true';process.env.CONTEXT='production';assert.equal((await scheduledBackup()).status,204);
  process.env.STOCK_DEMO_MODE='false';process.env.CONTEXT='deploy-preview';assert.equal((await scheduledBackup()).status,204);
 }finally{
  if(oldMode===undefined)delete process.env.STOCK_DEMO_MODE;else process.env.STOCK_DEMO_MODE=oldMode;
  if(oldContext===undefined)delete process.env.CONTEXT;else process.env.CONTEXT=oldContext;
 }
});

test('Sauvegarde chiffrée : confidentialité, code incorrect, altération et format',()=>{
 const snapshot={format:'atelier-stock-data',version:1,createdAt:new Date().toISOString(),tables:Object.fromEntries(TABLES.map(n=>[n,[]]))};
 snapshot.tables.Products.push({ID:'fictive-only',name:'Nom privé fictif pour tester le chiffrement'});
 const password='test-only-recovery-password-123';
 const encrypted=encryptSnapshot(snapshot,password);
 assert.equal(encrypted.includes(snapshot.tables.Products[0].name),false);
 assert.equal(encrypted.includes(password),false);
 assert.deepEqual(decryptSnapshot(encrypted,password),snapshot);
 assert.notEqual(encrypted,encryptSnapshot(snapshot,password),'Sel et nonce aléatoires');
 assert.throws(()=>decryptSnapshot(encrypted,'another-long-password'));
 const changed=JSON.parse(encrypted);changed.data=Buffer.from('altered').toString('base64');
 assert.throws(()=>decryptSnapshot(JSON.stringify(changed),password));
 assert.throws(()=>validateSnapshot({...snapshot,tables:{Products:[]}}));
 assert.throws(()=>encryptSnapshot(snapshot,'short'));
});

test('Téléchargement Manager, copie distante vérifiée et restauration atomique dans une base vide',async()=>{
 const directory=mkdtempSync(join(tmpdir(),'stock-portable-backup-'));
 process.env.STOCK_BACKUP_PASSWORD='test-only-recovery-password-123';process.env.STOCK_DEMO_MODE='false';
 cds.env.requires.db.credentials={url:':memory:'};
 const server=await cds.server({port:0,in_memory:true});
 const base='http://127.0.0.1:'+server.address().port+'/catalog/';
 const call=(path,user='manager',post=false)=>fetch(base+path,{method:post?'POST':'GET',headers:{Authorization:'Basic '+Buffer.from(user+':'+user+'-demo').toString('base64'),...(post?{'Content-Type':'application/json'}:{})},...(post?{body:'{}'}:{})});
 let target;
 try{
  assert.equal((await call('exportStockBackup','viewer',true)).status,403);
  assert.equal((await call('backupStatus()','viewer')).status,403);
  assert.equal((await call('downloadAutomaticBackup','viewer',true)).status,403);
  assert.equal((await call('runAutomaticBackup','viewer',true)).status,403);
  const result=await call('exportStockBackup','manager',true);assert.equal(result.status,200,await result.clone().text());
  const file=await result.json();assert.ok(file.filename.endsWith('.stockbak'));
  const snapshot=decryptSnapshot(file.content,process.env.STOCK_BACKUP_PASSWORD);
  assert.equal(snapshot.tables.Products.length,5);
  assert.ok(snapshot.tables.Lots.length);
  const entries=new Map(),store={set:async(k,v)=>entries.set(k,v),setJSON:async(k,v)=>entries.set(k,JSON.stringify(v)),get:async(k,options)=>entries.has(k)?options?.type==='json'?JSON.parse(entries.get(k)):entries.get(k):null};
  const latest=await saveAutomaticBackup(cds.db,store,process.env.STOCK_BACKUP_PASSWORD);
  assert.equal(entries.size,3);assert.match(latest.slot,/^daily\/slot-\d{2}\.stockbak$/);
  assert.ok(decryptSnapshot(entries.get(latest.slot),process.env.STOCK_BACKUP_PASSWORD).tables.Products.length);
  assert.equal(JSON.parse(entries.get('health')).ok,true);
  const previous=entries.get('latest');
  await assert.rejects(saveAutomaticBackup(cds.db,{...store,get:async()=>null},process.env.STOCK_BACKUP_PASSWORD));
  assert.equal(entries.get('latest'),previous,'Une relecture échouée ne doit pas annoncer un nouveau succès');
  process.env.STOCK_DEMO_MODE='true';assert.equal((await call('exportStockBackup','manager',true)).status,403);process.env.STOCK_DEMO_MODE='false';
  delete process.env.STOCK_BACKUP_PASSWORD;assert.equal((await call('exportStockBackup','manager',true)).status,503);
  const model=await cds.load(['db','srv']);
  target=await cds.deploy(model,{},{}).to('sqlite:'+join(directory,'restored.sqlite'));
  cds.model=cds.compile.for.nodejs(model);target.model=cds.model;
  const bad=structuredClone(snapshot);bad.tables.Lots[0].unexpectedColumn='bad';
  await assert.rejects(restoreIntoEmptyDatabase(target,bad));
  assert.equal((await target.run(cds.ql.SELECT.from('shop.Products'))).length,0,'Une restauration échouée ne laisse aucune ligne partielle');
  await restoreIntoEmptyDatabase(target,snapshot);
  const restored=await collectSnapshot(target);
  assert.deepEqual(JSON.parse(JSON.stringify(restored.tables)),snapshot.tables,'Les sept tables et leurs associations sont conservées');
  await assert.rejects(restoreIntoEmptyDatabase(target,snapshot),/vide/);
 }finally{
  server.closeAllConnections();await new Promise(done=>server.close(done));await target?.disconnect();await cds.db?.disconnect();
  delete process.env.STOCK_BACKUP_PASSWORD;delete process.env.STOCK_DEMO_MODE;
  rmSync(directory,{recursive:true,force:true});
 }
});
