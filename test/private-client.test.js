import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtempSync,writeFileSync,readdirSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve,dirname} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import users from '../srv/private-users.cjs';

test('Accès privés : empreintes salées, validation des rôles et mots de passe',()=>{
 const first=users.createUser('responsable','test-only-long-password-123','Manager');
 const second=users.createUser('responsable','test-only-long-password-123','Manager');
 assert.notEqual(first.hash,second.hash);assert.notEqual(first.salt,second.salt);
 assert.equal(users.verifyPassword(first,'test-only-long-password-123'),true);
 assert.equal(users.verifyPassword(first,'incorrect'),false);
 assert.throws(()=>users.createUser('a','short','Manager'));
 assert.throws(()=>users.validateUsers([{...first,role:'Admin'}]));
 assert.throws(()=>users.validateUsers([first,first]));
 assert.throws(()=>users.validateUsers([{...first,role:'Viewer'}]));
});

test('Installation client : base privée vide, accès non publics, sauvegarde et persistance',async()=>{
 const directory=mkdtempSync(join(tmpdir(),'stock-client-test-'));
 const managerPassword='fictitious-private-password-123',viewerPassword='fictitious-viewer-password-123';
 writeFileSync(join(directory,'access.json'),JSON.stringify([
  users.createUser('responsable',managerPassword,'Manager'),users.createUser('consultation',viewerPassword,'Viewer')
 ]));
 let child;
 async function launch(){
  let log='';
  child=spawn(process.execPath,['scripts/client-server.js'],{cwd:resolve('.'),windowsHide:true,
   env:{...process.env,STOCK_CLIENT_HOME:directory,STOCK_CLIENT_PORT:'0'},stdio:['ignore','pipe','pipe']});
  return await new Promise((ok,fail)=>{
   const timer=setTimeout(()=>fail(Error('Démarrage client de test trop long : '+log)),25000);
   child.stdout.on('data',chunk=>{log+=chunk;const match=/http:\/\/127\.0\.0\.1:(\d+)\//.exec(log);if(match){clearTimeout(timer);ok('http://127.0.0.1:'+match[1]);}});
   child.stderr.on('data',chunk=>{log+=chunk;});
   child.once('exit',()=>{clearTimeout(timer);fail(Error('Démarrage interrompu : '+log));});
  });
 }
 const auth=(id,password)=>({'Authorization':'Basic '+Buffer.from(id+':'+password).toString('base64'),'Content-Type':'application/json'});
 async function stop(){if(child&&child.exitCode===null){await new Promise(done=>{child.once('exit',done);child.kill();});}}
 try{
  let base=await launch();
  const settings=await(await fetch(base+'/settings.json')).json();assert.equal(settings.isDemo,false);assert.equal(settings.backupHealthy,true);
  const backupDir=join(directory,'backups');assert.equal(readdirSync(backupDir).filter(f=>f.endsWith('.sqlite')).length,1);
  const db=new DatabaseSync(join(directory,'stock.sqlite'),{readOnly:true});
  assert.equal(db.prepare('SELECT count(*) AS count FROM shop_Products').get().count,0,'Aucune donnée fictive injectée dans la base privée');db.close();
  assert.equal((await fetch(base+'/catalog/Products')).status,401);
  assert.equal((await fetch(base+'/catalog/Products',{headers:auth('manager','manager-demo')})).status,401);
  const get=()=>fetch(base+'/catalog/Products',{headers:auth('responsable',managerPassword)});
  assert.equal((await get()).status,200);
  const created=await fetch(base+'/catalog/createProduct',{method:'POST',headers:auth('responsable',managerPassword),body:JSON.stringify({reference:'CLIENT-TEST',name:'Produit fictif client',unit:'piece',salePrice:10,minimumStock:1})});
  assert.equal(created.status,200,await created.text());
  assert.equal((await fetch(base+'/catalog/createProduct',{method:'POST',headers:auth('consultation',viewerPassword),body:JSON.stringify({reference:'REFUSED',name:'Refus fictif',unit:'piece',salePrice:10,minimumStock:1})})).status,403);
  const file=readFileSync('app/import-exemple.xlsx').toString('base64');
  const preview=await(await fetch(base+'/catalog/previewStockImport',{method:'POST',headers:auth('responsable',managerPassword),body:JSON.stringify({file})})).json();
  assert.equal(preview.valid,true);
  const imported=await fetch(base+'/catalog/confirmStockImport',{method:'POST',headers:auth('responsable',managerPassword),body:JSON.stringify({file,token:preview.token})});
  assert.equal(imported.status,200,await imported.text());
  assert.ok(readdirSync(backupDir).filter(f=>f.endsWith('.sqlite')).length>=2,'Sauvegarde après import confirmé');
  for(let i=0;i<5;i++)assert.equal((await fetch(base+'/catalog/Products',{headers:auth('consultation','wrong')})).status,401);
  assert.equal((await fetch(base+'/catalog/Products',{headers:auth('consultation','wrong')})).status,429);
  await stop();base=await launch();
  const persisted=await get();assert.equal(persisted.status,200,await persisted.clone().text());
  const after=await persisted.json();assert.equal(after.value.length,3);assert.ok(after.value.some(p=>p.reference==='CLIENT-TEST'));
 }finally{
  await stop();
  if(resolve(dirname(directory)).toLowerCase()!==resolve(tmpdir()).toLowerCase()||!directory.includes('stock-client-test-'))throw Error('Dossier temporaire inattendu.');
  rmSync(directory,{recursive:true,force:true});
 }
});
