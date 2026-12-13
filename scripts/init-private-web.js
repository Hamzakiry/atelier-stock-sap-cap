import cds from '@sap/cds';
import {configureWebDatabase} from '../web/config.js';
if(process.env.STOCK_DEMO_MODE!=='false'||!process.env.STOCK_AUTH_USERS_JSON)throw Error('Une installation privée exige STOCK_DEMO_MODE=false et ses accès privés configurés.');
configureWebDatabase();
const model=await cds.load(['db','srv']),db=await cds.connect.to('db');
try{
 const tables=await db.run("SELECT table_name FROM information_schema.tables WHERE table_schema='public'");
 if(tables.length)throw Error('La base privée doit être vide. Aucune table existante ne sera modifiée.');
 await cds.deploy(model,{dialect:'postgres',kind:'postgres'},{}).to(db);
 console.log('Base privée initialisée sans donnée fictive. Importer uniquement après validation du responsable.');
}finally{await db.disconnect();}
