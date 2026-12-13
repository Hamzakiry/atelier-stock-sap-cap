import cds from '@sap/cds';
import {randomBytes,scryptSync,createCipheriv,createDecipheriv,createHash} from 'node:crypto';
import {deploymentContext} from '../web/deployment-context.js';

export const TABLES=['Products','Suppliers','Lots','StockMovements','Clients','CatalogueChanges','OutboundRequests'];
export const MAX_BYTES=2*1024*1024;
const fail=message=>{throw Error(message);};
export function backupPassword(){
 const password=process.env.STOCK_BACKUP_PASSWORD;
 if(typeof password!=='string'||password.length<16||password.length>128)fail('Configurer le code de récupération privé (16 à 128 caractères).');
 return password;
}
export function validateSnapshot(snapshot){
 if(snapshot?.format!=='atelier-stock-data'||snapshot.version!==1||!Number.isFinite(Date.parse(snapshot.createdAt)))fail('Format de sauvegarde incompatible.');
 if(!snapshot.tables||Object.keys(snapshot.tables).sort().join()!==[...TABLES].sort().join())fail('Sauvegarde incomplète.');
 for(const name of TABLES){
  const rows=snapshot.tables[name];
  if(!Array.isArray(rows)||rows.length>20000)fail('Capacité de sauvegarde dépassée.');
  const ids=new Set();
  for(const row of rows){if(!row||typeof row!=='object'||Array.isArray(row)||typeof row.ID!=='string'||ids.has(row.ID))fail('Enregistrement de sauvegarde invalide.');ids.add(row.ID);}
 }
 const products=new Set(snapshot.tables.Products.map(r=>r.ID)),suppliers=new Set(snapshot.tables.Suppliers.map(r=>r.ID)),lots=new Set(snapshot.tables.Lots.map(r=>r.ID));
 if(snapshot.tables.Lots.some(r=>!products.has(r.product_ID)||(r.supplier_ID&&!suppliers.has(r.supplier_ID)))||snapshot.tables.StockMovements.some(r=>!lots.has(r.lot_ID)))fail('Associations de sauvegarde invalides.');
 if(Buffer.byteLength(JSON.stringify(snapshot))>MAX_BYTES)fail('Sauvegarde trop volumineuse : contacter le responsable technique.');
 return snapshot;
}
export async function collectSnapshot(db){
 return db.tx(async tx=>{
  if(db.kind==='postgres')await tx.run('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const tables={};
  // One bounded read per table, never one query per product or lot.
  for(const name of TABLES)tables[name]=await tx.run(cds.ql.SELECT.from('shop.'+name).orderBy('ID').limit(20001));
  return validateSnapshot({format:'atelier-stock-data',version:1,createdAt:new Date().toISOString(),tables});
 });
}
export function encryptSnapshot(snapshot,password){
 validateSnapshot(snapshot);
 if(typeof password!=='string'||password.length<16||password.length>128)fail('Code de récupération invalide.');
 const salt=randomBytes(16),iv=randomBytes(12),key=scryptSync(password,salt,32,{N:32768,r:8,p:1,maxmem:64*1024*1024});
 try{
  const cipher=createCipheriv('aes-256-gcm',key,iv);cipher.setAAD(Buffer.from('atelier-stock-backup-v1'));
  const data=Buffer.concat([cipher.update(JSON.stringify(snapshot),'utf8'),cipher.final()]);
  return JSON.stringify({format:'atelier-stock-encrypted',version:1,kdf:'scrypt-N32768-r8-p1',salt:salt.toString('base64'),iv:iv.toString('base64'),tag:cipher.getAuthTag().toString('base64'),data:data.toString('base64')});
 }finally{key.fill(0);}
}
export function decryptSnapshot(text,password){
 if(typeof text!=='string'||Buffer.byteLength(text)>MAX_BYTES*1.5)fail('Fichier de sauvegarde invalide.');
 const envelope=JSON.parse(text);
 if(envelope.format!=='atelier-stock-encrypted'||envelope.version!==1||envelope.kdf!=='scrypt-N32768-r8-p1')fail('Format chiffré incompatible.');
 const decode=(name,size)=>{const value=Buffer.from(envelope[name]||'','base64');if(value.length!==size)fail('Fichier chiffré invalide.');return value;};
 const salt=decode('salt',16),iv=decode('iv',12),tag=decode('tag',16);
 const key=scryptSync(password,salt,32,{N:32768,r:8,p:1,maxmem:64*1024*1024});
 try{
  const decipher=createDecipheriv('aes-256-gcm',key,iv);decipher.setAAD(Buffer.from('atelier-stock-backup-v1'));decipher.setAuthTag(tag);
  const plaintext=Buffer.concat([decipher.update(Buffer.from(envelope.data,'base64')),decipher.final()]);
  return validateSnapshot(JSON.parse(plaintext.toString('utf8')));
 }finally{key.fill(0);}
}
export async function restoreIntoEmptyDatabase(db,snapshot){
 validateSnapshot(snapshot);
 return db.tx(async tx=>{
  for(const name of TABLES){if(await tx.run(cds.ql.SELECT.one.from('shop.'+name)))fail('Restauration refusée : la base cible doit être vide.');}
  for(const name of TABLES){
   const entity=cds.model.definitions['shop.'+name];
   const columns=new Set(Object.entries(entity.elements).filter(([,e])=>!e.isAssociation&&!e.isComposition&&!e.virtual).map(([k])=>k));
   for(const row of snapshot.tables[name])if(Object.keys(row).some(key=>!columns.has(key)))fail('Schéma de sauvegarde incompatible.');
   if(snapshot.tables[name].length)await tx.run(cds.ql.INSERT.into('shop.'+name).entries(snapshot.tables[name]));
  }
 });
}
export async function backupStore(){
 const {getStore}=await import('@netlify/blobs');
 return getStore({name:'stock-private-backups',consistency:'strong'});
}
export async function saveAutomaticBackup(db,store,password,now=new Date()){
 const snapshot=await collectSnapshot(db),encrypted=encryptSnapshot(snapshot,password);
 // 31 rolling UTC-day slots bound storage; deployments do not erase this site-wide store.
 const slot='daily/slot-'+String(Math.floor(now.getTime()/86400000)%31).padStart(2,'0')+'.stockbak';
 await store.set(slot,encrypted,{metadata:{createdAt:snapshot.createdAt}});
 const persisted=await store.get(slot);
 if(persisted!==encrypted)fail('Copie distante non vérifiée.');
 decryptSnapshot(persisted,password);
 const latest={createdAt:snapshot.createdAt,slot,sha256:createHash('sha256').update(encrypted).digest('hex')};
 await store.setJSON('latest',latest);
 await store.setJSON('health',{ok:true,checkedAt:new Date().toISOString()});
 return latest;
}
export function installPortableBackups(service){
 service.on('runAutomaticBackup',async req=>{
  if(process.env.STOCK_DEMO_MODE!=='false'||deploymentContext()!=='production')return req.reject(403,'Copie distante réservée à l’installation privée en ligne.');
  let store;
  try{
   const password=backupPassword();store=await backupStore();
   const latest=await saveAutomaticBackup(cds.db,store,password);
   return {configured:true,lastSuccess:latest.createdAt,healthy:true,message:'Copie automatique récente.'};
  }catch{if(store)await store.setJSON('health',{ok:false,checkedAt:new Date().toISOString()}).catch(()=>{});return req.reject(503,'Copie distante impossible : vérifier le code de récupération, le stockage et les quotas.');}
 });
 service.on('exportStockBackup',async req=>{
  if(process.env.STOCK_DEMO_MODE==='true')return req.reject(403,'Sauvegardes privées indisponibles sur la démonstration.');
  let password;try{password=backupPassword();}catch{return req.reject(503,'Le responsable doit activer le code de récupération des sauvegardes.');}
  const snapshot=await collectSnapshot(cds.db),content=encryptSnapshot(snapshot,password);
  return {filename:'atelier-stock-'+snapshot.createdAt.replaceAll(':','-')+'.stockbak',content};
 });
 service.on('backupStatus',async()=>{
  let configured=false;try{configured=process.env.STOCK_DEMO_MODE!=='true'&&!!backupPassword();}catch{}
  if(!configured)return {configured:false,lastSuccess:null,healthy:false,message:'Sauvegarde automatique non activée.'};
  try{
   const store=await backupStore(),latest=await store.get('latest',{type:'json'}),health=await store.get('health',{type:'json'});
   const recent=latest&&Date.now()-Date.parse(latest.createdAt)<36*60*60*1000;
   return {configured:true,lastSuccess:latest?.createdAt||null,healthy:!!recent&&health?.ok===true,message:recent&&health?.ok===true?'Copie automatique récente.':'Aucune copie récente vérifiée : contacter le responsable.'};
  }catch{return {configured:true,lastSuccess:null,healthy:false,message:'État de la copie automatique indisponible.'};}
 });
 service.on('downloadAutomaticBackup',async req=>{
  if(process.env.STOCK_DEMO_MODE==='true')return req.reject(403,'Accès privé requis.');
  try{
   const store=await backupStore(),latest=await store.get('latest',{type:'json'});
   if(!latest||!/^daily\/slot-\d{2}\.stockbak$/.test(latest.slot))return req.reject(404,'Aucune sauvegarde automatique disponible.');
   const content=await store.get(latest.slot);
   if(!content||createHash('sha256').update(content).digest('hex')!==latest.sha256)return req.reject(503,'Copie automatique non vérifiée.');
   return {filename:'atelier-stock-auto-'+latest.createdAt.replaceAll(':','-')+'.stockbak',content};
  }catch(error){if(error.statusCode||error.status)throw error;return req.reject(503,'Copie automatique indisponible.');}
 });
}
