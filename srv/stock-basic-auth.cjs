const cds = require('@sap/cds');
const {createHash,timingSafeEqual} = require('node:crypto');
const digest=value=>createHash('sha256').update(value).digest();
const {validateUsers,verifyPassword}=require('./private-users.cjs');
const failures=new Map(),verified=new Map();
function prune(map,max){if(map.size>=max)map.delete(map.keys().next().value);}
module.exports = function stockBasicAuth(req,res,next) {
  const fail=()=>res.status(401).json({error:{code:'401',message:'Utilisateur ou mot de passe incorrect.'}});
  const header=req.headers.authorization;
  if(typeof header!=='string'||!/^Basic /i.test(header))return fail();
  const decoded=Buffer.from(header.slice(6),'base64').toString('utf8'),separator=decoded.indexOf(':');
  if(separator<1||decoded.length>2048)return fail();
  const id=decoded.slice(0,separator),password=decoded.slice(separator+1),demo=process.env.STOCK_DEMO_MODE==='true';
  const privateConfig=process.env.STOCK_AUTH_USERS_JSON;
  const now=Date.now(),attemptKey=id.toLowerCase();
  const failed=failures.get(attemptKey);
  if(!demo&&failed&&failed.until>now&&failed.count>=5){res.set('Retry-After',String(Math.ceil((failed.until-now)/1000)));return res.status(429).json({error:{code:'429',message:'Trop de tentatives. Réessayer dans quelques minutes.'}});}
  if(!demo&&privateConfig){
    let users;
    try{users=validateUsers(JSON.parse(privateConfig));}catch{return res.status(503).json({error:{code:'503',message:'Les accès privés doivent être configurés par le responsable.'}});}
    const user=users.find(u=>u.id===id),key=digest(privateConfig+'\0'+header).toString('hex');
    const cached=verified.get(key);
    const valid=(cached&&cached>now)||verifyPassword(user,password);
    if(!valid){const count=failed&&failed.until>now?failed.count+1:1;prune(failures,1000);failures.set(attemptKey,{count,until:now+120000});return fail();}
    failures.delete(attemptKey);prune(verified,100);verified.set(key,now+60000);
    cds.context.user=req.user=new cds.User({id:user.id,roles:[user.role]});return next();
  }
  const expected=id==='manager'?(demo?'manager-demo':process.env.STOCK_MANAGER_PASSWORD)
    :id==='viewer'?(demo?'viewer-demo':process.env.STOCK_VIEWER_PASSWORD):null;
  if(!expected||(!demo&&expected.length<16)||!timingSafeEqual(digest(password),digest(expected)))return fail();
  cds.context.user=req.user=new cds.User({id,roles:[id==='manager'?'Manager':'Viewer']});
  next();
}
