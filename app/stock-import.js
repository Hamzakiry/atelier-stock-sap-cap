(() => {
 'use strict';
 const el=id=>document.getElementById(id),api=()=>window.StockImportAPI;
 let selected=null,preview=null,working=false;
 const status=text=>{el('import-status').textContent=text;};
 function reset(){selected=null;preview=null;el('import-review').hidden=true;el('import-confirm').disabled=true;el('import-reviewed').checked=false;el('import-rows').replaceChildren();el('import-errors').replaceChildren();status('');}
 function controls(){el('import-preview').disabled=working;el('import-file').disabled=working;el('import-confirm').disabled=working||!preview?.valid||!el('import-reviewed').checked;}
 el('import-file').addEventListener('change',reset);
 el('import-reviewed').addEventListener('change',controls);
 el('import-preview').addEventListener('click',async()=>{
  if(working||!api().canManage())return;
  reset();const file=el('import-file').files[0];
  if(!file||!file.name.toLowerCase().endsWith('.xlsx')||file.size>64*1024){status('Choisir un fichier .xlsx de 64 Ko maximum.');return;}
  if(document.body.dataset.demo==='true'&&!el('import-fictitious').checked){status('Démonstration publique : confirmer que le fichier contient uniquement des données fictives.');return;}
  working=true;controls();status('Vérification du fichier…');
  try{
   const bytes=new Uint8Array(await file.arrayBuffer());let binary='';for(const byte of bytes)binary+=String.fromCharCode(byte);
   selected=btoa(binary);preview=await api().request('previewStockImport',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({file:selected})});
   el('import-review').hidden=false;
   el('import-products').textContent=preview.productsAdded;el('import-suppliers').textContent=preview.suppliersAdded;el('import-lots').textContent=preview.lotsAdded;
   for(const issue of preview.issues){const item=document.createElement('li');item.textContent=issue;el('import-errors').append(item);}
   for(const item of preview.rows){
    const row=document.createElement('tr');
    for(const value of [item.line,item.reference,item.name,item.unit,item.quantity??'—',item.salePrice??'—',item.purchasePrice??'—',item.lotNumber||'—',item.supplier||'—',item.receivedOn||'—',item.expiresOn||'—']){const cell=document.createElement('td');cell.dataset.i18nRaw='';cell.textContent=value;row.append(cell);}
    const cell=document.createElement('td');
    for(const part of item.status.split('. ').filter(Boolean)){const span=document.createElement('span');span.textContent=part.replace(/\.$/,'')+'.';cell.append(span,document.createElement('br'));}
    row.append(cell);el('import-rows').append(row);
   }
   status(preview.valid?'Fichier vérifié. Relire l’aperçu puis confirmer. Aucune donnée enregistrée pour le moment.':'Import bloqué : corriger les erreurs dans Excel, puis sélectionner le fichier corrigé.');
  }catch(error){preview=null;selected=null;status(error.message);}
  finally{working=false;controls();}
 });
 el('import-confirm').addEventListener('click',async()=>{
  if(working||!preview?.valid||!selected||!el('import-reviewed').checked||!api().canManage())return;
  if(document.body.dataset.demo==='true'&&!el('import-fictitious').checked)return;
  working=true;controls();status('Enregistrement de l’import…');let saved=false;
  try{
   await api().request('confirmStockImport',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({file:selected,token:preview.token})});
   saved=true;preview=null;selected=null;el('import-file').value='';el('import-reviewed').checked=false;el('import-review').hidden=true;
   await api().refresh();status('Import enregistré. Le catalogue, les lots, le stock et l’historique sont actualisés.');
  }catch(error){
   // Never retain a confirmation token after a failed/uncertain write. A fresh preview is safe:
   // already-existing lots are skipped and their quantities are never added twice.
   preview=null;selected=null;
   status(saved?'Import enregistré, mais actualisation impossible. Actualiser les données.':error.message+' Vérifier à nouveau le fichier avant une nouvelle tentative.');
  }finally{working=false;controls();}
 });
})();
