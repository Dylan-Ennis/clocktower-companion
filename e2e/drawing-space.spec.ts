import { expect, test } from '@playwright/test';
import { writeFileSync, mkdirSync } from 'node:fs';
const sizes = [{name:'mini-landscape',width:1133,height:744},{name:'mini-portrait',width:744,height:1133},{name:'phone',width:390,height:844},{name:'desktop',width:1440,height:900}];
for (const size of sizes) test(`drawing space ${size.name}`, async ({page}) => {
 await page.setViewportSize(size);
 await page.route('**/api/games/*/me', r => r.fulfill({json:{screen:'waiting',channelKey:'',displayName:'Ann',life:{dead:false,ghostVoteUsed:false},phase:'D1',seatNumber:1,table:{scriptId:'trouble-brewing',roomCode:'TEST',status:'in_progress',phase:'D1',seats:Array.from({length:8},(_,i)=>({seatNumber:i+1,name:`Player ${i+1}`,dead:false,ghostVoteUsed:false})),timer:null,now:new Date().toISOString(),winningTeam:null,online:null}}}));
 mkdirSync('layout-evidence',{recursive:true});
 await page.goto('/play/00000000-0000-4000-8000-000000000001');
 await page.getByRole('button',{name:'Table',exact:true}).click();
 await page.getByRole('button',{name:'Draw',exact:true}).click();
 const expand = page.getByRole('button',{name:'Expand drawing',exact:true});
 if (await expand.isVisible()) {
   writeFileSync(`layout-evidence/fit-${size.name}.json`,JSON.stringify(await page.locator('[data-drawing-surface]').boundingBox()));
   await page.screenshot({path:`layout-evidence/fit-${size.name}.png`,fullPage:true});
   await expand.click();
 }
 const rect = await page.locator('[data-drawing-surface]').boundingBox();
 const shell = await page.locator('main').boundingBox();
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
 const label=process.env.LAYOUT_LABEL??'after';
 mkdirSync('layout-evidence',{recursive:true});
 writeFileSync(`layout-evidence/${label}-${size.name}.json`,JSON.stringify({viewport:size,surface:rect,shell},null,2));
 await page.screenshot({path:`layout-evidence/${label}-${size.name}.png`,fullPage:true});
 console.log(label,size.name,JSON.stringify(rect));
 if(label==='after'&&size.name==='mini-landscape') expect(rect!.width).toBeGreaterThan(600);
});
