import {createInterface} from 'node:readline/promises';
import {Writable} from 'node:stream';
import {existsSync,mkdirSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import users from '../srv/private-users.cjs';

const directory=resolve(process.env.STOCK_CLIENT_HOME||'.private-client'),filename=resolve(directory,'access.json');
if(!process.stdin.isTTY)throw Error('Ouvrir un terminal interactif pour configurer les accès privés.');
if(existsSync(filename)&&!process.argv.includes('--reset-access'))throw Error('Accès déjà configurés. Pour les remplacer volontairement : npm run client:setup -- --reset-access');
let muted=false;
const output=new Writable({write(chunk,encoding,done){if(!muted)process.stdout.write(chunk);done();}});
output.isTTY=true;output.columns=process.stdout.columns;
const rl=createInterface({input:process.stdin,output,terminal:true});
async function secret(label){process.stdout.write(label);muted=true;try{return await rl.question('');}finally{muted=false;process.stdout.write('\n');}}
async function account(role,defaultID){
 const id=(await rl.question(`Identifiant ${role==='Manager'?'responsable':'consultation'} [${defaultID}] : `)).trim()||defaultID;
 const password=await secret('Mot de passe privé (16 caractères minimum, saisie masquée) : ');
 if(password!==await secret('Confirmer le mot de passe : '))throw Error('Les deux mots de passe diffèrent. Aucun accès enregistré.');
 return users.createUser(id,password,role);
}
try{
 console.log('Atelier Stock — accès privés. Ne partagez pas les mots de passe dans un chat.');
 const configured=[await account('Manager','responsable')];
 const extra=(await rl.question('Créer aussi un compte de consultation seule ? (oui/non) : ')).trim().toLowerCase();
 if(['oui','o'].includes(extra))configured.push(await account('Viewer','consultation'));
 users.validateUsers(configured);
 mkdirSync(directory,{recursive:true});
 writeFileSync(filename,JSON.stringify(configured,null,2),{mode:0o600});
 console.log('Accès privés enregistrés sous forme d’empreintes scrypt. Aucun mot de passe en clair sauvegardé.');
 console.log('Démarrer avec : npm run client:start');
}finally{rl.close();}
