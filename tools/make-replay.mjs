// Optional headless capture for the published soundboard.
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdir, mkdtemp, rename, rm, writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {createRequire} from 'node:module';

export async function captureReplay(page, out) {
  const slider=page.locator('#replay-step');
  await page.waitForFunction(()=>!document.querySelector('#replay-step')?.disabled &&
    Number(document.querySelector('#replay-step')?.max)>0);
  const total=Number(await slider.getAttribute('max'));
  const duration=Math.min(40,total*0.25), frames=Math.min(total,Math.ceil(duration*24));
  await mkdir(out,{recursive:true});
  const temp=await mkdtemp(join(out,'.frames-'));
  try {
    const list=[];
    for (let i=0;i<=frames;i++) {
      await slider.evaluate((el,step)=>{
        el.value=String(step);
        el.dispatchEvent(new Event('input'));
        document.querySelector('#bank').scrollIntoView();
      },Math.round(i*total/frames));
      const file='frame-'+i+'.jpg';
      await page.screenshot({path:join(temp,file),type:'jpeg',quality:90});
      list.push("file '"+file+"'", 'duration '+(i===frames?1:duration/frames));
    }
    const last='frame-'+frames+'.jpg';
    list.push("file '"+last+"'");
    await writeFile(join(temp,'frames.txt'),list.join('\n')+'\n');
    await promisify(execFile)('ffmpeg',['-loglevel','error','-f','concat','-i','frames.txt',
      '-r','24','-c:v','libvpx-vp9','-threads','2','-cpu-used','6','-pix_fmt','yuv420p','replay.webm'],{cwd:temp});
    await rename(join(temp,'replay.webm'),join(out,'replay.webm'));
    await rename(join(temp,last),join(out,'replay.jpg'));
  } finally {await rm(temp,{recursive:true,force:true});}
}

if (import.meta.main) {
  if(process.argv.includes('--help')) {
    console.log('node tools/make-replay.mjs [site URL] [output directory]\nDefaults to http://127.0.0.1:8080/ and shots/. Uses installed Playwright Chromium and ffmpeg.');
  } else {
    const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
    const url=new URL(process.argv[2] || 'http://127.0.0.1:8080/');
    url.searchParams.set('replay','1');
    const browser=await chromium.launch({headless:true,args:process.env.REPLAY_SINGLE_PROCESS==='1'?['--single-process','--in-process-gpu','--disable-gpu']:[]});
    try {
      const page=await browser.newPage({viewport:{width:1440,height:900},reducedMotion:'reduce'});
      await page.route('**/*',route=>route.request().method()==='GET'?route.continue_():route.abort());
      await page.goto(url.href);
      await captureReplay(page,resolve(process.argv[3] || 'shots'));
    } finally {await browser.close();}
  }
}
