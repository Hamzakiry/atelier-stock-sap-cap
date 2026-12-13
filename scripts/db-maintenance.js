import { backupDatabase, restoreDatabase } from './database-backups.js';
import { createConnection } from 'node:net';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const client = process.argv.includes('--client');
const clientHome = resolve(process.env.STOCK_CLIENT_HOME || join(root,'.private-client'));
const database = join(client ? clientHome : root,client ? 'stock.sqlite' : 'db.sqlite');
const directory = join(client ? clientHome : root,'backups');
async function serverIsRunning() {
  // Le serveur local habituel ; les autres instances doivent également être arrêtées.
  return new Promise(resolve => {
    const socket = createConnection({host:'127.0.0.1',port:client ? Number(process.env.STOCK_CLIENT_PORT || 4004) : 4004});
    socket.setTimeout(1000);
    socket.once('connect',()=>{socket.destroy();resolve(true);});
    socket.once('error',()=>{socket.destroy();resolve(false);});
    socket.once('timeout',()=>{socket.destroy();resolve(true);});
  });
}
try {
  const [command, filename, confirmation, ...extra] = process.argv.slice(2).filter(arg=>arg!=='--client');
  if (command === 'backup' && !filename) {
    console.log('Sauvegarde vérifiée : '+backupDatabase(database,directory));
  } else if (command === 'restore' && filename && confirmation === '--confirm' && !extra.length) {
    if (await serverIsRunning()) throw new Error('Arrêter l’application sur le port 4004 avec Ctrl+C avant de restaurer.');
    const rescue = restoreDatabase(database,filename,directory);
    console.log('Restauration terminée. Sauvegarde de secours : '+rescue);
    console.log(client ? 'Redémarrer avec Demarrer-magasin.cmd.' : 'Redémarrer avec npm run dev.');
  } else throw new Error('Usage : npm run db:backup OU npm run db:restore -- chemin/sauvegarde.sqlite --confirm');
} catch (error) { console.error(error.message); process.exitCode=1; }
