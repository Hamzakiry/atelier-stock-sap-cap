import cds from '@sap/cds';
import express from 'express';
import {existsSync,readFileSync,mkdirSync,readdirSync,statSync} from 'node:fs';
import {resolve,join} from 'node:path';
import users from '../srv/private-users.cjs';
import {backupDatabase} from './database-backups.js';

const directory=resolve(process.env.STOCK_CLIENT_HOME||'.private-client'),access=join(directory,'access.json');
if(!existsSync(access))throw Error('Configurer d’abord les accès privés : npm run client:setup');
const configured=users.validateUsers(JSON.parse(readFileSync(access,'utf8')));
process.env.STOCK_AUTH_USERS_JSON=JSON.stringify(configured);process.env.STOCK_DEMO_MODE='false';
mkdirSync(directory,{recursive:true});
const database=join(directory,'stock.sqlite'),backups=join(directory,'backups');
cds.env.requires.db={kind:'sqlite',pool:{min:1,max:1},credentials:{url:database}};
cds.env.requires.auth={kind:'basic',impl:'./srv/stock-basic-auth.cjs'};
const model=await cds.load(['db','srv']);
const db=await cds.connect.to('db');
// Only initialize an absent file; never deploy/drop/reseed an existing client database.
// An empty CSV source object explicitly excludes test/demo seed data.
if(!existsSync(database)||statSync(database).size===0)await cds.deploy(model,{},{}).to(db);
cds.model=cds.compile.for.nodejs(model);
db.model=cds.model;
let lastBackup=null,backupHealthy=true;
function saveIfDue(force=false){
 try{
  mkdirSync(backups,{recursive:true});
  const saved=readdirSync(backups).filter(f=>f.endsWith('.sqlite')).map(f=>({file:f,time:statSync(join(backups,f)).mtimeMs})).sort((a,b)=>b.time-a.time)[0];
  if(force||!saved||Date.now()-saved.time>=24*60*60*1000){backupDatabase(database,backups);lastBackup=new Date().toISOString();}
  else lastBackup=new Date(saved.time).toISOString();
  backupHealthy=true;
 }catch{backupHealthy=false;console.error('Sauvegarde automatique impossible. Vérifier le dossier privé avant de poursuivre.');}
}
saveIfDue();
if(!backupHealthy)throw Error('Démarrage interrompu : sauvegarde privée indisponible.');
const app=express();cds.app=app;
app.disable('x-powered-by');
app.use((req,res,next)=>{res.set('X-Content-Type-Options','nosniff');res.set('Cache-Control','no-store');next();});
app.use(express.json({limit:'1mb'}));
app.get('/settings.json',(req,res)=>res.json({isDemo:false,isLocal:true,lastBackup,backupHealthy}));
await cds.serve('CatalogService').in(app);
cds.services.CatalogService.after('confirmStockImport',(_result,req)=>{req.on('succeeded',()=>saveIfDue(true));});
app.use(express.static(resolve('app'),{dotfiles:'deny',index:'index.html'}));
app.use((error,req,res,next)=>{console.error('Erreur du serveur client :',error.code||error.name);res.status(error.status||500).json({error:{message:'Opération impossible. Vérifier les informations puis réessayer.'}});});
const port=Number(process.env.STOCK_CLIENT_PORT??4004);
if(!Number.isInteger(port)||port<0||port>65535)throw Error('Port client invalide.');
const server=app.listen(port,'127.0.0.1',()=>console.log('Atelier Stock privé : http://127.0.0.1:'+server.address().port+'/ — base et sauvegardes séparées de la démonstration.'));
server.on('error',error=>{console.error(error.code==='EADDRINUSE'?'Le port du magasin est déjà utilisé. Fermer la version de test avant de démarrer la version privée.':'Démarrage impossible : contacter le responsable technique.');process.exit(1);});
const timer=setInterval(saveIfDue,60*60*1000);timer.unref();
async function stop(){clearInterval(timer);server.closeAllConnections();server.close();await db.disconnect();process.exit(0);}
process.on('SIGINT',stop);process.on('SIGTERM',stop);
