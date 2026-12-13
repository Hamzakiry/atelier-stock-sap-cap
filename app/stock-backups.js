(() => {
 'use strict';
 const el=id=>document.getElementById(id),api=()=>window.StockImportAPI;
 let busy=false;
 function controls(){for(const id of ['backup-download','backup-latest','backup-now','backup-refresh'])el(id).disabled=busy;}
 async function status(){
  if(!api().canManage())return;
  try{
   const info=await api().request('backupStatus()');
   el('backup-health').textContent=info.message;
   el('backup-last-time').textContent=info.lastSuccess?new Date(info.lastSuccess).toLocaleString(document.documentElement.lang==='ar'?'ar-MA':'fr-MA'):'—';
   el('backup-download').disabled=!info.configured;el('backup-latest').disabled=!info.lastSuccess;
  }catch{el('backup-health').textContent='État des sauvegardes indisponible. Contacter le responsable.';}
 }
 async function download(action){
  if(busy||!api().canManage())return;
  busy=true;controls();el('backup-status').textContent='Préparation du fichier chiffré…';
  try{
   const file=await api().request(action,{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});
   const blob=new Blob([file.content],{type:'application/octet-stream'});
   const url=URL.createObjectURL(blob),link=document.createElement('a');
   link.href=url;link.download=file.filename;document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);
   el('backup-status').textContent='Fichier préparé. Vérifiez sa présence dans Téléchargements sur votre téléphone. Gardez une copie sur un autre support.';
  }catch(error){el('backup-status').textContent=error.message;}
  finally{busy=false;controls();await status();}
 }
 el('backup-download').addEventListener('click',()=>download('exportStockBackup'));
 el('backup-latest').addEventListener('click',()=>download('downloadAutomaticBackup'));
 el('backup-refresh').addEventListener('click',status);
 el('backup-now').addEventListener('click',async()=>{
  if(busy||!api().canManage())return;
  busy=true;controls();el('backup-status').textContent='Création de la copie distante…';
  try{await api().request('runAutomaticBackup',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});el('backup-status').textContent='Copie distante chiffrée enregistrée et vérifiée.';}
  catch(error){el('backup-status').textContent=error.message;}
  finally{busy=false;controls();await status();}
 });
 window.addEventListener('stock:authenticated',status);
 window.addEventListener('hashchange',()=>{if(location.hash==='#sauvegardes')status();});
})();
