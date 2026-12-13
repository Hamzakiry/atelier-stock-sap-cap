import test from 'node:test';
import assert from 'node:assert/strict';
import cds from '@sap/cds';
import {zipSync,strToU8} from 'fflate';
import {guardWorkbook,readStockWorkbook} from '../srv/stock-import.js';

const headers=['Produit','Référence','Unité de stock','Quantité','Prix vente (DH/unité)','Fournisseur','Lot','Péremption (AAAA-MM-JJ)','Prix achat (DH/unité)','Date réception (AAAA-MM-JJ)','Seuil minimum'];
const escape=value=>String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
export function fixture(rows){
 const column=i=>String.fromCharCode(65+i);
 const xmlRow=(values,index)=>`<row r="${index}">${values.map((v,i)=>v==null?'':`<c r="${column(i)}${index}" t="inlineStr"><is><t>${escape(v)}</t></is></c>`).join('')}</row>`;
 return Buffer.from(zipSync({
  'xl/workbook.xml':strToU8('<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Produits" sheetId="1" r:id="rId1"/></sheets></workbook>'),
  'xl/_rels/workbook.xml.rels':strToU8('<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>'),
  'xl/worksheets/sheet1.xml':strToU8('<worksheet><sheetData>'+xmlRow(headers,6)+rows.map((r,i)=>xmlRow(r,i+7)).join('')+'</sheetData></worksheet>')
 }));
}
const initial=['Article fictif import & test','IMP-TEST-001','sachet',4,12,'Fournisseur fictif','LOT-IMP-01','2027-12-31',7,'2026-01-01',2];

test('Import Excel : preview sans écriture, transaction, doublons, stock vivant et autorisations HTTP',async()=>{
 const model=await cds.load(['db','srv']);cds.model=model;
 await cds.deploy(model).to('sqlite::memory:');await cds.serve('CatalogService');
 cds.context={user:new cds.User({id:'import-test-manager',roles:['Manager']})};
 const srv=cds.services.CatalogService,{SELECT}=cds.ql;
 const counts=async()=>Promise.all(['Products','Suppliers','Lots','StockMovements'].map(e=>cds.db.run(SELECT.from('shop.'+e)).then(r=>r.length)));
 const send=(action,buffer,token)=>srv.send(action,token===undefined?{file:buffer}:{file:buffer,token});
 try{
  const input=fixture([initial]);const before=await counts();
  const preview=await send('previewStockImport',input);
  assert.equal(preview.valid,true,JSON.stringify(preview.issues));
  assert.deepEqual([preview.productsAdded,preview.suppliersAdded,preview.lotsAdded],[1,1,1]);
  assert.deepEqual(await counts(),before,'L’aperçu ne modifie rien');
  await assert.rejects(cds.tx(async()=>{await send('confirmStockImport',input,preview.token);throw Error('Rollback import fictif');}),/Rollback import fictif/);
  assert.deepEqual(await counts(),before,'Rollback de toutes les tables');
  await send('confirmStockImport',input,preview.token);
  const product=await cds.db.run(SELECT.one.from('shop.Products').where({reference:initial[1]}));
  assert.equal(product.name,initial[0],'Les entités XML sont décodées correctement');assert.equal(product.unit,'piece');
  const lot=await cds.db.run(SELECT.one.from('shop.Lots').where({product_ID:product.ID}));
  const movement=await cds.db.run(SELECT.one.from('shop.StockMovements').where({lot_ID:lot.ID}));
  assert.equal(movement.createdBy,'import-test-manager');assert.equal(Number(movement.quantity),4);
  await srv.send('recordMovement',{lotID:lot.ID,kind:'OUT',quantity:1,note:'Sortie fictive après import'});
  const again=await send('previewStockImport',input);assert.equal(again.valid,true);assert.equal(again.lotsAdded,0);
  await send('confirmStockImport',input,again.token);
  assert.equal(Number((await cds.db.run(SELECT.one.from('shop.Lots').where({ID:lot.ID}))).remainingQuantity),3,'Réimport sans réajouter le stock');
  const invalid=[...initial];invalid[1]='IMP-BAD';invalid[8]='';
  const countBeforeInvalid=await counts();const bad=await send('previewStockImport',fixture([invalid]));assert.equal(bad.valid,false);
  await assert.rejects(send('confirmStockImport',fixture([invalid]),bad.token));assert.deepEqual(await counts(),countBeforeInvalid);
  const dupe=await send('previewStockImport',fixture([initial,initial]));assert.equal(dupe.valid,false);
  const fresh=[...initial];fresh[1]='IMP-STALE';fresh[6]='LOT-STALE';fresh[5]='';
  const pending=await send('previewStockImport',fixture([fresh]));assert.equal(pending.valid,true);
  await srv.send('createProduct',{reference:'IMP-STALE',name:fresh[0],unit:'piece',salePrice:12,minimumStock:2});
  await assert.rejects(send('confirmStockImport',fixture([fresh]),pending.token),/aperçu/);
  cds.context={user:new cds.User({id:'viewer-test',roles:['Viewer']})};
  await assert.rejects(send('previewStockImport',input),e=>Number(e.code)===403);
 }finally{await cds.db.disconnect();}
});

test('Import Excel : fichier invalide, nombres, code-barres et formules refusés',async()=>{
 assert.throws(()=>guardWorkbook(Buffer.from('pas un classeur')));
 assert.throws(()=>guardWorkbook(Buffer.alloc(65537)));
 const row=[...initial];row[3]='1.5';assert.equal((await readStockWorkbook(fixture([row]),'2026-12-13')).issues.length,1);
 row[3]=4;row[7]='2026-02-31';assert.equal((await readStockWorkbook(fixture([row]),'2026-12-13')).issues.length,1);
 const compressed=zipSync({'xl/workbook.xml':strToU8('x'.repeat(5*1024*1024))});assert.throws(()=>guardWorkbook(Buffer.from(compressed)),/volumineux/);
 const files={
  'xl/workbook.xml':strToU8('<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Produits" r:id="rId1"/></sheets></workbook>'),
  'xl/_rels/workbook.xml.rels':strToU8('<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>'),
  'xl/worksheets/sheet1.xml':strToU8('<worksheet><sheetData><row r="7"><c r="A7"><f>1+1</f><v>2</v></c></row></sheetData></worksheet>')
 };
 await assert.rejects(readStockWorkbook(Buffer.from(zipSync(files)),'2026-12-13'),/Formules/);
});
