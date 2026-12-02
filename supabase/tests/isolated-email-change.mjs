// Local mail capture only; never print links, OTPs or credentials.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
export async function verifyEmailChange({make,key,admin,fixture,login,ok}){
 const c=make(key);await login(c,fixture);
 const next='tg-change-'+randomUUID()+'@example.invalid';
 const redirect='http://127.0.0.1:3000/?tg_callback=email_change';
 const inbox='http://127.0.0.1:54324';
 const result=ok(await c.auth.updateUser({email:next},{emailRedirectTo:redirect}),'request verified email change');
 assert.equal(result.user.id,fixture.id);
 assert.equal(result.user.email,fixture.email,'email changed without verification');
 async function find(recipient){
   for(let n=0;n<30;n++){
     const res=await fetch(inbox+'/api/v1/messages');assert(res.ok,'local mail capture unavailable');
     const data=await res.json();
     const row=(data.messages??[]).find(m=>(m.To??[]).some(a=>a.Address===recipient)&&/email|confirm/i.test(m.Subject??''));
     if(row){
       const msg=await (await fetch(inbox+'/api/v1/message/'+encodeURIComponent(row.ID))).json();
       const html=String(msg.HTML??'');
       const href=[...html.matchAll(/href\s*=\s*["']([^"']+)["']/gi)].map(m=>m[1].replaceAll('&amp;','&')).find(s=>s.includes('/auth/v1/verify'));
       assert(href,'verification link missing from local mail');
       const link=new URL(href);assert.equal(link.port,'54321');assert(['127.0.0.1','localhost'].includes(link.hostname));assert.equal(link.pathname,'/auth/v1/verify');
       return link;
     }
     await new Promise(r=>setTimeout(r,500));
   }
   throw Error('Expected verification mail not received by local capture');
 }
 const oldLink=await find(fixture.email),newLink=await find(next);
 const before=ok(await admin.auth.admin.getUserById(fixture.id),'before confirmation');
 assert.equal(before.user.email,fixture.email);
 for(const [i,link] of [oldLink,newLink].entries()){
   const response=await fetch(link,{redirect:'manual'});
   assert(response.status>=300&&response.status<400,'verification did not redirect');
   const loc=new URL(response.headers.get('location'),redirect);
   assert.equal(loc.origin,new URL(redirect).origin);
   if(i===0){assert.equal(ok(await admin.auth.admin.getUserById(fixture.id),'first confirmation').user.email,fixture.email,'single confirmation changed email');}
 }
 const changed=ok(await admin.auth.admin.getUserById(fixture.id),'both confirmations');
 assert.equal(changed.user.email,next);assert.equal(changed.user.id,fixture.id);
 const fresh=make(key);
 const newLogin=ok(await fresh.auth.signInWithPassword({email:next,password:fixture.password}),'new email login');
 assert.equal(newLogin.user.id,fixture.id);
 const oldLogin=await make(key).auth.signInWithPassword({email:fixture.email,password:fixture.password});
 assert(oldLogin.error,'old email still authenticates');
 await fresh.auth.signOut({scope:'local'});await c.auth.signOut({scope:'local'});
 console.log('PASS: actual local double email verification, unchanged UID, new login and old email rejection');
}
