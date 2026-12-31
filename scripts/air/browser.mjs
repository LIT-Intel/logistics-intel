import { chromium } from 'playwright-core';
import { build } from 'esbuild';
import assert from 'node:assert/strict';
process.env.AIR_BROWSER='1';
const {rpc,db}=await import('./integration.mjs');
const app=await build({
  stdin:{contents:`import React from 'react'; import {createRoot} from 'react-dom/client';
    import Air from './frontend/src/components/air/AirEvidence.jsx';
    const root=createRoot(document.getElementById('root'));
    window.mount=(name,admin)=>{window.admin=admin;root.render(<Air company={name} />)}`,
    resolveDir:process.cwd(),loader:'jsx'},
  define:{'import.meta.env.VITE_AIR_PILOT':'"true"'},
  bundle:true,write:false,plugins:[{name:'local-session',setup(b){
    b.onResolve({filter:/^@\//},a=>({path:a.path,namespace:'harness'}));
    b.onLoad({filter:/.*/,namespace:'harness'},()=>({contents:`
      export const useEntitlements=()=>({isPlatformAdmin:window.admin});
      export const useAuth=()=>({user:{id:'test'},orgId:'local'});
      export const supabase={rpc:async(n,p)=>({data:await window.queryDB(p)})}`}));
  }}]
});
const browser=await chromium.launch({executablePath:process.env.CHROME || '/usr/bin/chromium'});
try {
  for(const width of [390,1280]){
    const page=await browser.newPage({viewport:{width,height:844}});
    const errors=[];
    page.on('pageerror',e=>errors.push(e));
    await page.exposeFunction('queryDB',p=>rpc(p.company,p.commodity,p.destination_state,p.origin_code,p.profile));
    await page.setContent('<main id="root"></main>');
    await page.addScriptTag({content:app.outputFiles[0].text});
    const open=page.getByText('Air freight · Research preview');
    const submit=page.getByText('Check evidence');
    await page.evaluate(()=>window.mount(null,true));
    await open.click();
    await page.locator('[name=company]').fill('GDI');
    await submit.click();
    await page.getByText(/700 kg gross/).waitFor();
    await page.getByText('Market totals').click();
    for(const [field,value] of Object.entries({commodity:'854231',origin:'5830',state:'ga'}))
      await page.locator('[name='+field+']').fill(value);
    await submit.click();
    await page.getByText(/27,184 kg by air/).waitFor();
    assert.equal(await page.getByText(/700 kg gross/).count(),0);
    await page.keyboard.press('Escape');
    await page.evaluate(()=>window.mount('GDI TECHNOLOGY INC',true));
    await open.click();
    await submit.click();
    await page.getByText(/700 kg gross/).waitFor();
    await page.evaluate(()=>window.mount('GDI TECHNOLOGY INC',false));
    await open.waitFor({state:'detached'});
    assert.equal(await page.locator('dialog').count(),0);
    assert.deepEqual(errors,[]);
    await page.close();
    console.log('Passed isolated Chromium controls at',width);
  }
} finally {await browser.close();await db.close()}
