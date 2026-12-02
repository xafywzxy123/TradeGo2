import assert from 'node:assert/strict';
import { chromium } from 'playwright';
const base='http://127.0.0.1:4173/';
const expiresAt=Math.floor(Date.now()/1000)+3600;
const user={id:'00000000-0000-4000-8000-000000000019',email:'recovery@example.invalid',aud:'authenticated',app_metadata:{},user_metadata:{}};
const enc=v=>Buffer.from(JSON.stringify(v)).toString('base64url');
const token=[enc({alg:'HS256',typ:'JWT'}),enc({sub:user.id,exp:expiresAt,aud:'authenticated',role:'authenticated'}),'fixture-signature'].join('.');
const browser=await chromium.launch();
let updates=0, resets=0, workspaceCalls=0;
async function context(){
  const c=await browser.newContext({serviceWorkers:'block'});
  await c.route('https://bdzujkqrlfaafpqapwbo.supabase.co/**',async route=>{
    const request=route.request(), url=new URL(request.url());
    if(url.pathname.endsWith('/recover')){
      resets++; assert.equal(request.postDataJSON().email,user.email);
      assert.equal(url.searchParams.get('redirect_to'),base);
      return route.fulfill({json:{}});
    }
    if(url.pathname.endsWith('/auth/v1/user')){
      if(request.method()==='PUT'){
        updates++; assert.equal(request.postDataJSON().password,'new-test-password');
      }
      return route.fulfill({json:user});
    }
    if(url.pathname.endsWith('/logout'))return route.fulfill({status:204,body:''});
    if(url.pathname.includes('/rest/v1/'))workspaceCalls++;
    return route.fulfill({json:[]});
  });
  return c;
}
try{
  const a=await context(), p=await a.newPage();
  await p.goto(base);
  await p.getByRole('button',{name:'忘记密码'}).click();
  await p.getByLabel('邮箱').fill(user.email);
  await p.getByRole('button',{name:'发送重置邮件'}).click();
  await p.getByText('如果该邮箱可用，你将收到重置链接。').waitFor();
  assert.equal(resets,1);
  await a.close();

  const b=await context(), q=await b.newPage();
  const hash=new URLSearchParams({access_token:token,refresh_token:'fixture-refresh',token_type:'bearer',expires_in:'3600',expires_at:String(expiresAt),type:'recovery'});
  await q.goto(base+'#'+hash);
  await q.getByRole('heading',{name:'更新密码'}).waitFor();
  await q.getByLabel('新密码',{exact:true}).fill('new-test-password');
  await q.getByLabel('确认新密码').fill('different-password');
  await q.getByRole('button',{name:'更新密码'}).click();
  await q.getByText('两次输入的新密码不一致。').waitFor();
  assert.equal(updates,0);
  await q.getByLabel('确认新密码').fill('new-test-password');
  await q.getByRole('button',{name:'更新密码'}).click();
  await q.getByRole('heading',{name:'密码已更新'}).waitFor();
  assert.equal(updates,1);
  assert.equal(new URL(q.url()).hash,'');
  await q.getByRole('button',{name:'返回登录'}).click();
  await q.getByRole('heading',{name:'登录'}).waitFor();
  await b.close();

  const c=await context(), r=await c.newPage();
  await r.goto(base+'#error=access_denied&error_code=otp_expired&error_description=Expired');
  await r.getByRole('heading',{name:'重置链接无效'}).waitFor();
  assert.equal(await r.getByLabel('新密码',{exact:true}).count(),0);
  await r.getByRole('button',{name:'重新发送重置邮件'}).click();
  await r.getByRole('heading',{name:'发送重置邮件'}).waitFor();
  await c.close();
  const d=await context(), s=await d.newPage();
  await s.goto(base+'?tg_callback=email_change#error=access_denied&error_code=otp_expired');
  await s.getByRole('heading',{name:'邮箱验证链接已返回'}).waitFor();
  assert.equal(await s.getByLabel('新密码',{exact:true}).count(),0);
  await s.getByRole('button',{name:'返回登录'}).click();
  await s.getByRole('heading',{name:'登录'}).waitFor();
  await d.close();
  assert.equal(workspaceCalls,0,'recovery and email callback must not load workspace');
  console.log('PASS: reset request, recovery callback, matching passwords, successful update, expired link, no workspace access');
}finally{await browser.close();}
