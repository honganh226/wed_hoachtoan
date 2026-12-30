import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const tool = fileURLToPath(new URL('./dong-bo.mjs',import.meta.url));
const root = mkdtempSync(resolve('.thu-dong-bo-'));
const [origin,pc,laptop] = ['origin.git','pc','laptop'].map(name=>join(root,name));
const env = {...process.env, GIT_CONFIG_GLOBAL:join(root,'empty'), GIT_CONFIG_NOSYSTEM:'1',
  npm_config_cache:join(root,'cache'), npm_config_offline:'true', npm_config_update_notifier:'false'};
function run(cwd,exe,args,ok=true) {
  const r = spawnSync(exe,args,{cwd,env,encoding:'utf8'});
  const out = (r.stdout+r.stderr).trim();
  assert.equal(r.status,ok?0:1,exe+' '+args.join(' ')+'\n'+out);
  return out;
}
const git = (cwd,...args)=>run(cwd,'git',args);
const put = (cwd,path,value)=>writeFileSync(join(cwd,path),value);
const commit = (cwd,msg)=>{
  git(cwd,'add','-A');
  git(cwd,'commit','-m',msg);
};
const hidden = '123+abc@users.noreply.github.com';
function clone(dir) {
  git(root,'clone',origin,dir);
  git(dir,'config','user.name','Test');
  git(dir,'config','user.email',hidden);
}
const rev = name=>git(origin,'rev-parse',name);
let main;
function sync(dir,args,ok=true) {
  const out = run(dir,process.execPath,[tool,...args.split(' ')],ok);
  assert.equal(rev('main'),main);
  return out;
}
try {
  git(root,'init','--bare','-b','main',origin);
  clone(pc);
  for (const dir of ['client','server']) {
    mkdirSync(join(pc,dir));
    const tasks = dir==='client'?['build']:['test','test:fixes','test:security','test:auth','test:collections'];
    const scripts = Object.fromEntries(tasks.map(t=>[t,'node ../task.cjs '+t]));
    put(pc,dir+'/package.json',JSON.stringify({scripts}));
  }
  put(pc,'task.cjs',`
    const fs = require('node:fs');
    const task = process.argv[2];
    if(task==='build' && fs.existsSync('../.git/race')){
      fs.unlinkSync('../.git/race');
      require('node:child_process').execFileSync('git',['-C','../../pc','push','origin','HEAD:chung']);
    }
    if(task==='test:security' && fs.existsSync('../fail')) process.exit(1);
  `);
  put(pc,'shared','start\n');
  commit(pc,'start');
  git(pc,'push','origin','main');
  main=rev('main');
  clone(laptop);
  sync(pc,'sang --may=pc');
  sync(laptop,'sang --may=laptop');
  const name=git(pc,'branch','--show-current');
  put(pc,'one','pc');
  commit(pc,'pc-work');
  put(laptop,'two','laptop');
  commit(laptop,'laptop-work');
  sync(pc,'gui --bo-test');
  assert.match(sync(laptop,'xem'),/pc-work/);
  sync(pc,'toi');
  put(pc,'three','race');
  commit(pc,'race');
  put(laptop,'.git/race','1');
  const retry=sync(laptop,'toi');
  assert.equal(retry.match(/npm run build/g)?.length,2);
  for(const [file,value] of [['one','pc'],['two','laptop'],['three','race']])
    assert.equal(git(origin,'show','chung:'+file),value);
  console.log('Đạt: hai máy, xem, gộp và thử lại khi chung vừa đổi.');
  put(pc,'shared','pc\n');
  commit(pc,'line-pc');
  sync(pc,'toi');
  const last=rev('chung');
  put(laptop,'shared','laptop\n');
  commit(laptop,'line-laptop');
  assert.match(sync(laptop,'toi',false),/shared.*git merge --abort/);
  assert.ok(existsSync(join(laptop,'.git/MERGE_HEAD')));
  assert.equal(rev('chung'),last);
  git(laptop,'merge','--abort');
  put(pc,'fail','yes');
  commit(pc,'fail');
  const previous=rev(name);
  assert.match(sync(pc,'toi',false),/Lỗi server: npm run test:security/);
  assert.equal(rev('chung'),last);
  assert.equal(rev(name),previous);
  console.log('Đạt: xung đột và test hỏng đều giữ nguyên chung.');
  put(pc,'.env','fake');
  commit(pc,'private');
  const bad=git(pc,'rev-parse','--short','HEAD');
  rmSync(join(pc,'.env'));
  commit(pc,'remove');
  const blocked=sync(pc,'gui --bo-test',false);
  assert.ok(blocked.includes(bad) && blocked.includes('.env'),blocked);
  const email='ordinary@example.org';
  git(laptop,'config','user.email',email);
  put(laptop,'four','4');
  commit(laptop,'email');
  const output=sync(laptop,'toi',false);
  assert.ok(output.includes('Email') && !output.includes(email),output);
  git(laptop,'config','user.email',hidden);
  put(laptop,'five','ghp'+'_'+'fake12345'.repeat(4));
  commit(laptop,'secret');
  const key=sync(laptop,'gui --bo-test',false);
  assert.ok(key.includes('five') && !key.includes('fake123'),key);
  assert.equal(rev('chung'),last);
  console.log('Đạt: chặn .env trong lịch sử, email thường và khóa giả. main không đổi.');
} finally {
  rmSync(root,{recursive:true,force:true,maxRetries:3});
}
