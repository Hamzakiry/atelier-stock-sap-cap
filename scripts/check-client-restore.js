import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,readdirSync,statSync,copyFileSync,rmSync} from 'node:fs';
import {resolve,join,dirname} from 'node:path';
import {tmpdir} from 'node:os';
import assert from 'node:assert/strict';
import {restoreDatabase} from './database-backups.js';

// Work exclusively on a disposable copy: the running shop is never a target.
const home=resolve(process.env.STOCK_CLIENT_HOME||'.private-client');
const backups=join(home,'backups');
const latest=readdirSync(backups).filter(name=>name.endsWith('.sqlite'))
 .map(name=>({path:join(backups,name),time:statSync(join(backups,name)).mtimeMs}))
 .sort((a,b)=>b.time-a.time)[0];
if(!latest)throw Error('Aucune sauvegarde privée disponible.');
const directory=mkdtempSync(join(tmpdir(),'stock-restore-check-'));
let db,source;
try{
 const target=join(directory,'rehearsal.sqlite');
 copyFileSync(latest.path,target);
 source=new DatabaseSync(latest.path,{readOnly:true});
 db=new DatabaseSync(target);
 const tables=source.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map(row=>row.name);
 const quoted=name=>'"'+name.replaceAll('"','""')+'"';
 const state=connection=>tables.map(name=>connection.prepare('SELECT * FROM '+quoted(name)).all().map(row=>JSON.stringify(row)).sort());
 const expected=state(source);
 const product=db.prepare('SELECT ID,name FROM shop_Products LIMIT 1').get();
 if(!product)throw Error('Sauvegarde vide : importer un exemple fictif avant cet essai.');
 db.prepare('UPDATE shop_Products SET name=? WHERE ID=?').run('TEST DE RESTAURATION TEMPORAIRE',product.ID);
 assert.notDeepEqual(state(db),expected);
 const rescue=restoreDatabase(target,latest.path,join(directory,'rescue'));
 assert.deepEqual(state(db),expected,'Tous les enregistrements doivent revenir à leur état sauvegardé');
 const rescueDb=new DatabaseSync(rescue,{readOnly:true});
 try{assert.equal(rescueDb.prepare('SELECT name FROM shop_Products WHERE ID=?').get(product.ID).name,'TEST DE RESTAURATION TEMPORAIRE');}finally{rescueDb.close();}
 console.log('Restauration vérifiée : intégrité, toutes les tables et sauvegarde de secours.');
 console.log('Base du magasin inchangée. Aucun contenu métier affiché ou transmis.');
}finally{
 db?.close();source?.close();
 if(resolve(dirname(directory)).toLowerCase()!==resolve(tmpdir()).toLowerCase())throw Error('Dossier temporaire inattendu.');
 rmSync(directory,{recursive:true,force:true});
}
