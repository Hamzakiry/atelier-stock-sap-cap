import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
export function deploymentContext(context){
 // CONTEXT is a build variable, not guaranteed to exist in the Functions runtime.
 if(context?.deploy?.context)return context.deploy.published===false?'unpublished':context.deploy.context;
 if(process.env.CONTEXT)return process.env.CONTEXT;
 try{return JSON.parse(readFileSync(resolve('web/deployment-context.json'),'utf8')).context;}catch{return 'local';}
}
