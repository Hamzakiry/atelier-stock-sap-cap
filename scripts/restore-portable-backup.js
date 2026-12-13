import cds from '@sap/cds';
import {readFileSync,existsSync,statSync} from 'node:fs';
import {resolve} from 'node:path';
import {createInterface} from 'node:readline/promises';
import {Writable} from 'node:stream';
import {decryptSnapshot,restoreIntoEmptyDatabase,MAX_BYTES,TABLES} from '../srv/portable-backups.js';

const [file,target,...extra]=process.argv.slice(2);
if(!file||!target||extra.length)throw Error('Usage : npm run backup:restore-file -- fichier.stockbak nouvelle-base.sqlite');
const destination=resolve(target);
if(existsSync(destination)||!destination.endsWith('.sqlite'))throw Error('Choisir un nouveau fichier .sqlite inexistant. Aucune base active ne sera remplacée.');
if(statSync(file).size>MAX_BYTES*1.5)throw Error('Fichier trop volumineux.');
if(!process.stdin.isTTY)throw Error('Ouvrir un terminal interactif pour saisir le code privé.');
const output=new Writable({write(_chunk,_encoding,done){done();}});output.isTTY=true;
const rl=createInterface({input:process.stdin,output,terminal:true});
process.stdout.write('Code de récupération (saisie masquée) : ');
let password;try{password=await rl.question('');}finally{rl.close();process.stdout.write('\n');}
let snapshot;
try{snapshot=decryptSnapshot(readFileSync(file,'utf8'),password);}catch{throw Error('Restauration refusée : code incorrect, fichier altéré ou format incompatible.');}finally{password=null;}
const model=await cds.load(['db','srv']);
cds.env.requires.db={kind:'sqlite',credentials:{url:destination}};
let db;
try{
 db=await cds.connect.to('db');await cds.deploy(model,{},{}).to(db);
 cds.model=cds.compile.for.nodejs(model);db.model=cds.model;
 await restoreIntoEmptyDatabase(db,snapshot);
 console.log('Restauration terminée dans la nouvelle base : '+destination);
 console.log('Tables restaurées : '+TABLES.length+'. Base active du magasin inchangée.');
}finally{await db?.disconnect();}
