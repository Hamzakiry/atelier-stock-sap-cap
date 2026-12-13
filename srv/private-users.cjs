const {randomBytes,scryptSync,timingSafeEqual}=require('node:crypto');
function validateUsers(users){
 if(!Array.isArray(users)||!users.length||users.length>5)throw Error('Configuration des accès privés invalide.');
 const ids=new Set();
 for(const user of users){
  if(!/^[a-zA-Z0-9._-]{3,40}$/.test(user.id)||ids.has(user.id)||!['Manager','Viewer'].includes(user.role)||
    !/^[a-f0-9]{32}$/.test(user.salt)||!/^[a-f0-9]{64}$/.test(user.hash))throw Error('Configuration des accès privés invalide.');
  ids.add(user.id);
 }
 if(!users.some(u=>u.role==='Manager'))throw Error('Un responsable est obligatoire.');
 return users;
}
function createUser(id,password,role){
 if(typeof password!=='string'||password.length<16||password.length>128)throw Error('Mot de passe : 16 à 128 caractères.');
 const salt=randomBytes(16).toString('hex');
 return {id,role,salt,hash:scryptSync(password,salt,32,{N:16384,r:8,p:1}).toString('hex')};
}
function verifyPassword(user,password){
 if(!user||typeof password!=='string'||password.length>128)return false;
 return timingSafeEqual(scryptSync(password,user.salt,32,{N:16384,r:8,p:1}),Buffer.from(user.hash,'hex'));
}
module.exports={validateUsers,createUser,verifyPassword};
