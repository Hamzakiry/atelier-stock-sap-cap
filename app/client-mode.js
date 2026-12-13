(() => {
 'use strict';
 const el=id=>document.getElementById(id);
 async function settings(){
  try{
   const response=await fetch('/settings.json',{cache:'no-store',credentials:'omit'});
   if(!response.ok)return;
   const config=await response.json();
   const demo=config.isDemo===true;
   el('login-heading').textContent=demo?'Connexion de démonstration':'Connexion au magasin';
   el('login-description').textContent=demo?'Comptes de démonstration pour tester l’application.':'Utilisez les accès privés remis par le responsable.';
   el('demo-access').hidden=!demo;
   document.querySelectorAll('[data-demo-only]').forEach(node=>{node.hidden=!demo;});
   el('local-backup-status').hidden=!config.isLocal;
   if(config.isLocal)el('local-backup-status').textContent=config.backupHealthy?'Sauvegarde locale automatique active.':'Sauvegarde impossible : contactez le responsable avant de continuer.';
  }catch{/* Leave neutral login labels and hide demo credentials if configuration is unavailable. */}
 }
 settings();
 setInterval(settings,60000);
 // Credentials remain in JS memory, not in browser storage. Clear the screen after inactivity.
 let lastActivity=Date.now();
 for(const event of ['pointerdown','keydown','touchstart'])document.addEventListener(event,()=>{lastActivity=Date.now();},{passive:true});
 setInterval(()=>{if(window.stockLoggedIn&&Date.now()-lastActivity>15*60*1000)location.reload();},15000);
})();
