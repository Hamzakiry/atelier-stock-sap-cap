import cds from '@sap/cds';
import {configureWebDatabase} from '../../web/config.js';
import {backupPassword,backupStore,saveAutomaticBackup} from '../../srv/portable-backups.js';
import {deploymentContext} from '../../web/deployment-context.js';

// Runs on the server even when every phone is closed. UTC avoids seasonal ambiguity.
export const config={schedule:'0 23 * * *'};
export default async function(_request,context){
 if(process.env.STOCK_DEMO_MODE!=='false'||deploymentContext(context)!=='production')return new Response(null,{status:204});
 let store,db;
 let stage='RECOVERY_CODE';
 try{
  const password=backupPassword();stage='BLOB_CONFIGURATION';store=await backupStore();
  stage='DATABASE_CONNECTION';
  configureWebDatabase();
  cds.model=cds.compile.for.nodejs(await cds.load(['db','srv']));
  db=await cds.connect.to('db');db.model=cds.model;
  stage='COPY_AND_VERIFY';await saveAutomaticBackup(db,store,password);
  console.log('Copie quotidienne chiffrée enregistrée et relue avec succès.');
  return new Response(null,{status:204});
 }catch{
  if(store)await store.setJSON('health',{ok:false,checkedAt:new Date().toISOString()}).catch(()=>{});
  console.error('Sauvegarde quotidienne non terminée. Étape : '+stage+'. Vérifier la configuration privée et les quotas.');
  return new Response(null,{status:500});
 }finally{await db?.disconnect();}
}
