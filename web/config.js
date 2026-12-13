import cds from '@sap/cds';
import privateUsers from '../srv/private-users.cjs';
export function configureWebDatabase() {
 const connection=process.env.DATABASE_URL;
 if(!connection)throw new Error('DATABASE_URL obligatoire pour le déploiement web.');
 const url=new URL(connection);
 if(!['postgres:','postgresql:'].includes(url.protocol))throw new Error('PostgreSQL attendu.');
 cds.env.requires.db={kind:'postgres',impl:'@cap-js/postgres',pool:{min:0,max:2},credentials:{
  host:url.hostname,port:Number(url.port||5432),database:decodeURIComponent(url.pathname.slice(1)),
  user:decodeURIComponent(url.username),password:decodeURIComponent(url.password),ssl:['127.0.0.1','localhost'].includes(url.hostname)?false:{rejectUnauthorized:true}
 }};
 cds.env.requires.auth={kind:'basic',impl:'./srv/stock-basic-auth.cjs'};
 if(process.env.STOCK_DEMO_MODE!=='true') {
  if(process.env.STOCK_AUTH_USERS_JSON)privateUsers.validateUsers(JSON.parse(process.env.STOCK_AUTH_USERS_JSON));
  else if(!process.env.STOCK_MANAGER_PASSWORD||process.env.STOCK_MANAGER_PASSWORD.length<16||
    (process.env.STOCK_VIEWER_PASSWORD&&process.env.STOCK_VIEWER_PASSWORD.length<16))throw new Error('Configurer les accès privés avec des mots de passe de 16 caractères minimum.');
 }
}
