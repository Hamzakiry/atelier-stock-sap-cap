import cds from '@sap/cds';
import {unzipSync,strFromU8} from 'fflate';
import {XMLParser} from 'fast-xml-parser';
import {createHash} from 'node:crypto';

class ImportError extends Error {}

export const MAX_FILE_BYTES=64*1024;
const hash=value=>createHash('sha256').update(value).digest('hex');
const normalized=value=>String(value).trim().normalize('NFC').toLocaleLowerCase('fr');
const columns={name:'Produit',reference:'Référence',barcode:'Code-barres',unit:'Unité de stock',
 quantity:'Quantité',packaging:'Conditionnement',salePrice:'Prix vente (DH/unité)',
 supplier:'Fournisseur',supplierCode:'Code fournisseur',lotNumber:'Lot',expiresOn:'Péremption (AAAA-MM-JJ)',
 purchasePrice:'Prix achat (DH/unité)',receivedOn:'Date réception (AAAA-MM-JJ)',minimumStock:'Seuil minimum',priceBasis:'Base prix (HT/TTC)'};

// Inspect central-directory limits before ExcelJS inflates worksheet XML.
export function guardWorkbook(buffer){
 if(!Buffer.isBuffer(buffer)||buffer.length<22||buffer.length>MAX_FILE_BYTES)throw new ImportError('Fichier .xlsx attendu, 64 Ko maximum.');
 let end=-1;
 for(let i=buffer.length-22;i>=Math.max(0,buffer.length-65557);i--){
  if(buffer.readUInt32LE(i)===0x06054b50&&i+22+buffer.readUInt16LE(i+20)===buffer.length){end=i;break;}
 }
 if(end<0)throw new ImportError('Classeur .xlsx invalide.');
 const count=buffer.readUInt16LE(end+10),size=buffer.readUInt32LE(end+12),start=buffer.readUInt32LE(end+16);
 if(buffer.readUInt16LE(end+4)||buffer.readUInt16LE(end+6)||count>128||count<1||start+size!==end)throw new ImportError('Structure du classeur non prise en charge.');
 let cursor=start,total=0;
 for(let i=0;i<count;i++){
  if(cursor+46>end||buffer.readUInt32LE(cursor)!==0x02014b50)throw new ImportError('Archive Excel invalide.');
  const nameLength=buffer.readUInt16LE(cursor+28),extra=buffer.readUInt16LE(cursor+30),comment=buffer.readUInt16LE(cursor+32);
  const next=cursor+46+nameLength+extra+comment;
  if(next>end||buffer.readUInt16LE(cursor+8)&1)throw new ImportError('Classeur chiffré ou invalide.');
  const name=buffer.subarray(cursor+46,cursor+46+nameLength).toString('utf8');
  total+=buffer.readUInt32LE(cursor+24);
  if(total>4*1024*1024||/vbaProject|externalLinks|\.bin$|media\//i.test(name))throw new ImportError('Classeur trop volumineux ou contenant du contenu non autorisé.');
  cursor=next;
 }
 if(cursor!==end)throw new ImportError('Archive Excel invalide.');
}

const list=value=>value==null?[]:Array.isArray(value)?value:[value];
function readSheet(buffer){
 const files=unzipSync(buffer);
 const parser=new XMLParser({ignoreAttributes:false,parseTagValue:false,parseAttributeValue:false,processEntities:true,
  isArray:(tag,jpath)=>['sheet','Relationship','row','c','si','xf','numFmt'].includes(tag)});
 const xml=path=>{
  if(!files[path])return {};
  const text=strFromU8(files[path]);
  if(/<!DOCTYPE|<!ENTITY/i.test(text))throw new ImportError('Déclarations XML non autorisées.');
  return parser.parse(text);
 };
 const workbook=xml('xl/workbook.xml').workbook;
 const sheet=list(workbook?.sheets?.sheet).find(s=>s['@_name']==='Produits');
 const relations=list(xml('xl/_rels/workbook.xml.rels').Relationships?.Relationship);
 if(relations.some(r=>r['@_TargetMode']==='External'))throw new ImportError('Liens externes non autorisés.');
 const relationship=relations.find(r=>r['@_Id']===sheet?.['@_r:id']);
 if(!sheet||!relationship)throw new ImportError('Onglet Produits introuvable.');
 const target=String(relationship['@_Target']);
 if(target.includes('..')||target.includes('\\'))throw new ImportError('Chemin de feuille non autorisé.');
 const path=target.startsWith('/xl/')?target.slice(1):'xl/'+target;
 const data=xml(path).worksheet;
 if(!data||data.hyperlinks)throw new ImportError('Feuille invalide ou liens non autorisés.');
 const shared=list(xml('xl/sharedStrings.xml').sst?.si).map(s=>{
  if(s.r)throw new ImportError('Texte enrichi non autorisé.');
  return typeof s.t==='object'?s.t['#text']||'':s.t||'';
 });
 const styles=xml('xl/styles.xml').styleSheet||{};
 const custom=new Map(list(styles.numFmts?.numFmt).map(f=>[Number(f['@_numFmtId']),f['@_formatCode']]));
 const dateStyles=new Set();
 list(styles.cellXfs?.xf).forEach((style,i)=>{
  const id=Number(style['@_numFmtId']);
  if((id>=14&&id<=22)||/[yd]/i.test(String(custom.get(id)||'').replace(/"[^"]*"|\[[^\]]*\]/g,'')))dateStyles.add(i);
 });
 const rows=new Map();
 for(const row of list(data.sheetData?.row)){
  const number=Number(row['@_r']);
  if(!Number.isInteger(number)||number<1||number>206)throw new ImportError('200 lignes maximum, à partir de la ligne 7.');
  const cells=new Map();
  for(const cell of list(row.c)){
   const address=/^([A-Z]+)(\d+)$/.exec(cell['@_r']||'');
   if(!address||Number(address[2])!==number)throw new ImportError('Adresse de cellule invalide.');
   const column=[...address[1]].reduce((v,c)=>v*26+c.charCodeAt(0)-64,0);
   if(column>30||cells.has(column))throw new ImportError('30 colonnes maximum, sans doublon.');
   if('f' in cell||['e','b'].includes(cell['@_t']))throw new ImportError('Formules, erreurs et booléens non autorisés. Coller uniquement des valeurs.');
   let value='';
   if(cell['@_t']==='s'){
    const index=Number(cell.v);if(!Number.isInteger(index)||index<0||index>=shared.length)throw new ImportError('Texte partagé invalide.');value=shared[index];
   }else if(cell['@_t']==='inlineStr'){
    if(cell.is?.r)throw new ImportError('Texte enrichi non autorisé.');
    value=typeof cell.is?.t==='object'?cell.is.t['#text']||'':cell.is?.t||'';
   }else if(cell['@_t']==='str'||cell['@_t']==='d')value=cell.v||'';
   else if(cell.v!==undefined&&cell.v!==''){
    value=Number(cell.v);if(!Number.isFinite(value))throw new ImportError('Nombre Excel invalide.');
    if(dateStyles.has(Number(cell['@_s']||0))){
     const offset=['1','true'].includes(workbook.workbookPr?.['@_date1904'])?24107:25569;
     const time=(value-offset)*86400000;
     if(!Number.isFinite(time)||!Number.isInteger(value)||Math.abs(time)>8640000000000000)throw new ImportError('Date Excel invalide.');
     value=new Date(time).toISOString().slice(0,10);
    }
   }
   cells.set(column,value);
  }
  if(rows.has(number))throw new ImportError('Ligne dupliquée.');rows.set(number,cells);
 }
 return rows;
}
function text(value,max,label,required=false){
 if(typeof value!=='string'||value.trim().length>max||(required&&!value.trim()))throw new ImportError(`${label} : texte ${required?'obligatoire, ':''}${max} caractères maximum.`);
 return value.trim();
}
function decimal(value,whole,scale,label){
 if(value==='')return null;
 const s=String(value).trim().replace(',','.');
 if(!new RegExp(`^\\d{1,${whole}}(?:\\.\\d{1,${scale}})?$`).test(s))throw new ImportError(`${label} : nombre positif ou nul, ${scale} décimales maximum.`);
 return Number(s).toFixed(scale);
}
function date(value,label){
 if(value==='')return null;
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value)||Number.isNaN(Date.parse(value))||new Date(value).toISOString().slice(0,10)!==value)throw new ImportError(`${label} : date AAAA-MM-JJ attendue.`);
 return value;
}

export async function readStockWorkbook(input,today){
 const buffer=Buffer.isBuffer(input)?input:typeof input==='string'&&/^[A-Za-z0-9+/]*={0,2}$/.test(input)?Buffer.from(input,'base64'):null;
 guardWorkbook(buffer);
 let sheet;
 try{sheet=readSheet(buffer);}catch(error){throw new ImportError('Classeur refusé : '+error.message);}
 const headers=new Map();
 for(const [col,value] of sheet.get(6)||[]){const key=String(value).trim();if(!key)continue;if(headers.has(key))throw new ImportError('En-tête de colonne dupliqué.');headers.set(key,col);}
 for(const key of ['name','reference','unit'])if(!headers.has(columns[key]))throw new ImportError(`Colonne obligatoire : ${columns[key]}.`);
 const issues=[],rows=[];
 for(const [line,source] of sheet){
  if(line<7)continue;
  const row={line};
  try{
   for(const [key,label] of Object.entries(columns))row[key]=headers.has(label)?source.get(headers.get(label))??'':'';
   if(Object.values(columns).every(label=>!headers.has(label)||(source.get(headers.get(label))??'')===''))continue;
   row.name=text(row.name,150,'Produit',true);row.reference=text(row.reference,40,'Référence',true);
   row.unit=text(row.unit,20,'Unité',true);
   const units={kg:'kg',kilogramme:'kg',kilogrammes:'kg',piece:'piece',pièce:'piece',pièces:'piece',pieces:'piece',sachet:'piece',sachets:'piece'};
   row.unit=units[normalized(row.unit)];if(!row.unit)throw new ImportError('Unité non prise en charge : utiliser kg, pièce ou sachet. Aucune conversion automatique de poids.');
   if(row.barcode!=='')throw new ImportError('Code-barres : conservation dans CAP non encore développée. Ne pas importer cette donnée pour le moment.');
   row.packaging=text(row.packaging,300,'Conditionnement');
   row.supplier=text(row.supplier,150,'Fournisseur');row.supplierCode=text(row.supplierCode,40,'Code fournisseur');
   if(row.supplierCode&&!row.supplier)throw new ImportError('Nom du fournisseur obligatoire avec son code.');
   row.salePrice=decimal(row.salePrice,8,2,'Prix de vente');row.purchasePrice=decimal(row.purchasePrice,8,2,'Prix d’achat');
   row.minimumStock=decimal(row.minimumStock,9,3,'Seuil');row.quantity=decimal(row.quantity,9,3,'Quantité');
   row.priceBasis=text(row.priceBasis,10,'Base prix').toUpperCase();if(row.priceBasis&&!['HT','TTC'].includes(row.priceBasis))throw new ImportError('Base prix : HT ou TTC.');
   row.lotNumber=text(row.lotNumber,60,'Lot');row.receivedOn=date(row.receivedOn,'Réception');row.expiresOn=date(row.expiresOn,'Péremption');
   if(row.unit==='piece'&&[row.quantity,row.minimumStock].some(v=>v!==null&&Number(v)%1!==0))throw new ImportError('Pièces et sachets : quantité et seuil entiers.');
   if(row.quantity!==null&&Number(row.quantity)>0){
    if(!row.lotNumber||!row.receivedOn||row.purchasePrice===null)throw new ImportError('Stock initial : renseigner Lot, Date réception et Prix achat. Aucune valeur manquante ne sera inventée.');
    if(row.receivedOn>today)throw new ImportError('Réception dans le futur refusée.');
    if(row.expiresOn&&row.expiresOn<row.receivedOn)throw new ImportError('Péremption antérieure à la réception.');
   }else if(row.lotNumber||row.receivedOn||row.expiresOn||row.purchasePrice!==null){throw new ImportError('Informations de lot sans quantité positive. Laisser ces champs vides pour importer uniquement le catalogue.');}
   rows.push(row);
  }catch(error){issues.push(`Ligne ${line} : ${error.message}`);}
 }
 if(!rows.length&&!issues.length)issues.push('Aucune ligne produit à importer.');
 return {rows,issues};
}

async function planImport(input,req){
 const today=new Date(req.timestamp).toISOString().slice(0,10);
 const {rows,issues}=await readStockWorkbook(input,today);
 const {SELECT}=cds.ql;
 const refs=[...new Set(rows.map(r=>r.reference))],names=[...new Set(rows.filter(r=>r.supplier).map(r=>r.supplier))];
 const [products,suppliers]=await Promise.all([
  refs.length?SELECT.from('shop.Products').where({reference:{in:refs}}):[],
  // Small reference table; one bulk read also detects ambiguous supplier names/codes.
  names.length?SELECT.from('shop.Suppliers'):[]
 ]);
 const existing=new Map(products.map(p=>[p.reference,p]));
 const productAdds=new Map(),supplierAdds=new Map(),lotAdds=new Map(),lines=[];
 const newProductID=ref=>hash('STOCK_EXCEL_PRODUCT:'+ref).slice(0,32).replace(/(.{8})(.{4})(.{4})(.{4})(.{12})/,'$1-$2-$3-$4-$5');
 const ids=refs.map(ref=>existing.get(ref)?.ID||newProductID(ref));
 const lots=ids.length?await SELECT.from('shop.Lots').where({product_ID:{in:ids}}):[];
 const existingLots=new Map(lots.map(l=>[l.product_ID+'|'+l.lotNumber,l]));
 const fileLots=new Set();
 for(const row of rows){
  const messages=[];
  try{
   const old=existing.get(row.reference);let product=old||productAdds.get(row.reference);
   if(product){
    if(product.name!==row.name||product.unit!==row.unit||(row.salePrice!==null&&Number(product.salePrice)!==Number(row.salePrice))||
       (row.minimumStock!==null&&Number(product.minimumStock)!==Number(row.minimumStock))||
       (row.priceBasis&&(product.priceBasis||'')!==row.priceBasis))throw new ImportError('Référence existante avec des informations différentes. Corriger le fichier ou utiliser la modification du catalogue.');
    messages.push(old?'Produit existant conservé.':'Produit regroupé.');
   }else{
    if(row.salePrice===null)throw new ImportError('Prix de vente obligatoire pour un nouveau produit.');
    product={ID:newProductID(row.reference),reference:row.reference,name:row.name,unit:row.unit,salePrice:row.salePrice,
      minimumStock:row.minimumStock??'0.000',priceBasis:row.priceBasis||null,sourceSystem:'STOCK_EXCEL',sourceID:row.reference};
    productAdds.set(row.reference,product);messages.push('Nouveau produit.');
    if(row.minimumStock===null)messages.push('Seuil initial 0 : à régler.');
   }
   if(row.packaging)messages.push('Conditionnement non stocké séparément : vérifier le nom du produit.');
   if(!row.priceBasis)messages.push('Base HT/TTC non renseignée.');
   let supplier=null;
   if(row.supplier){
    const matches=suppliers.filter(s=>normalized(s.name)===normalized(row.supplier)||(row.supplierCode&&s.code===row.supplierCode));
    if(matches.length>1)throw new ImportError('Fournisseur ambigu : renseigner un code unique et vérifier les doublons.');
    supplier=matches[0]||supplierAdds.get(normalized(row.supplier));
    if(supplier&&((row.supplierCode&&supplier.code!==row.supplierCode)||normalized(supplier.name)!==normalized(row.supplier)))throw new ImportError('Code et nom fournisseur incohérents.');
    if(!supplier){
     const code=row.supplierCode||'IMP-'+hash(normalized(row.supplier)).slice(0,20);
     if([...supplierAdds.values()].some(s=>s.code===code))throw new ImportError('Code fournisseur dupliqué.');
     supplier={ID:cds.utils.uuid(),code,name:row.supplier};supplierAdds.set(normalized(row.supplier),supplier);
     if(!row.supplierCode)messages.push('Code technique fournisseur généré.');
    }
   }
   if(row.quantity!==null&&Number(row.quantity)>0){
    const key=product.ID+'|'+row.lotNumber;
    if(fileLots.has(key))throw new ImportError('Même produit et même lot présents plusieurs fois dans le fichier.');fileLots.add(key);
    const lot=existingLots.get(key);
    if(lot){
     if(lot.receivedOn!==row.receivedOn||(lot.expiresOn||null)!==row.expiresOn||Number(lot.purchasePrice)!==Number(row.purchasePrice)||(lot.supplier_ID||null)!==(supplier?.ID||null))throw new ImportError('Lot existant avec des caractéristiques différentes.');
     messages.push('Lot déjà présent : quantité ignorée, aucun stock ajouté. Utiliser l’inventaire pour corriger.');
    }else{
     lotAdds.set(key,{ID:cds.utils.uuid(),product_ID:product.ID,supplier_ID:supplier?.ID||null,lotNumber:row.lotNumber,
      receivedOn:row.receivedOn,expiresOn:row.expiresOn,remainingQuantity:row.quantity,purchasePrice:row.purchasePrice});
     messages.push('Nouveau lot et entrée initiale.');
     if(row.expiresOn&&row.expiresOn<today)messages.push('Lot déjà périmé : exclu du disponible.');
    }
   }else messages.push('Catalogue uniquement, stock inchangé.');
   lines.push({line:row.line,reference:row.reference,name:row.name,unit:row.unit,quantity:row.quantity,
    salePrice:row.salePrice,purchasePrice:row.purchasePrice,lotNumber:row.lotNumber,supplier:row.supplier,
    receivedOn:row.receivedOn,expiresOn:row.expiresOn,status:messages.join(' ')});
  }catch(error){issues.push(`Ligne ${row.line} : ${error.message}`);}
 }
 // Random IDs for new suppliers/lots are excluded from the preview fingerprint.
 const token=hash(JSON.stringify({rows,products:products.sort((a,b)=>a.ID.localeCompare(b.ID)),
  suppliers:suppliers.sort((a,b)=>a.ID.localeCompare(b.ID)),lots:lots.sort((a,b)=>a.ID.localeCompare(b.ID)),today}));
 return {token,valid:issues.length===0,productsAdded:productAdds.size,suppliersAdded:supplierAdds.size,lotsAdded:lotAdds.size,
  rows:lines,issues,productAdds:[...productAdds.values()],supplierAdds:[...supplierAdds.values()],lotAdds:[...lotAdds.values()]};
}
function publicPlan(plan){const {productAdds,supplierAdds,lotAdds,...result}=plan;return result;}

export function installStockImport(service){
 const execute=confirm=>async req=>{
  // Defense in depth: direct calls must also have the Manager role.
  if(!req.user.is('Manager'))return req.reject(403,'Import réservé au gestionnaire.');
  let plan;
  try{plan=await planImport(req.data.file,req);}catch(error){if(error instanceof ImportError)return req.reject(400,error.message);throw error;}
  if(!confirm)return publicPlan(plan);
  if(!plan.valid)return req.reject(400,'Import refusé : corriger toutes les lignes signalées puis vérifier le fichier.');
  if(req.data.token!==plan.token)return req.reject(409,'Fichier ou catalogue modifié depuis l’aperçu. Vérifier à nouveau.');
  const {INSERT}=cds.ql;
  try{
   if(plan.supplierAdds.length)await INSERT.into('shop.Suppliers').entries(plan.supplierAdds);
   if(plan.productAdds.length)await INSERT.into('shop.Products').entries(plan.productAdds);
   if(plan.lotAdds.length){
    await INSERT.into('shop.Lots').entries(plan.lotAdds);
    await INSERT.into('shop.StockMovements').entries(plan.lotAdds.map(l=>({ID:cds.utils.uuid(),lot_ID:l.ID,kind:'IN',
     quantity:l.remainingQuantity,recordedAt:new Date(req.timestamp).toISOString(),createdBy:req.user.id,note:'Import Excel : stock initial du lot'})));
   }
  }catch(error){
   if(['ENTITY_ALREADY_EXISTS','SQLITE_CONSTRAINT_UNIQUE','23505'].includes(error.code)||/UNIQUE constraint/.test(error.message))return req.reject(409,'Import concurrent ou référence déjà créée. Vérifier à nouveau le fichier.');
   throw error;
  }
  return publicPlan(plan);
 };
 service.on('previewStockImport',execute(false));
 service.on('confirmStockImport',execute(true));
}
