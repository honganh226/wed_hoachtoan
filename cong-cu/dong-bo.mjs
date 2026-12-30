import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';

const say = console.log;
function stop(message) { throw new Error(message); }
function git(...args) {
  const r = spawnSync('git', args, { encoding: 'utf8', maxBuffer: 128 * 1024 * 1024 });
  if (r.status !== 0) stop(`Lỗi git ${args[0]}. Xem git status, kiểm tra origin và quyền truy cập rồi thử lại.`);
  return r.stdout;
}
const read = (...args) => git(...args).trim();
const lines = s => s.split(/\r?\n/).filter(Boolean);
const branch = () => read('branch', '--show-current');
const head = () => read('rev-parse', 'HEAD');
function config(key) {
  const r = spawnSync('git',['config','--local','--get','dongbo.'+key],{encoding:'utf8'});
  if (r.status===1) return '';
  if (r.status!==0) stop('Kiểm tra cấu hình Git trong kho rồi thử lại.');
  return r.stdout.trim();
}
const pathRule = /(^|\/)(\.env(?!\.example$)(?:\.[^/]*)?|[^/]*\.(db|sqlite|xlsx|xls|csv|log|pem|key))$|(^|\/)(server\/data|backups|uploads)\//i;
const secret = /-----BEGIN [^-\r\n]*PRIVATE KEY-----|sb[_]secret_[\w-]{10,}|eyJ[\w.-]{20,}|ghp[_]\w{20,}|github[_]pat_\w{20,}|AI[z]a[\w-]{20,}/;
function safe() {
  for (const id of lines(git('rev-list','HEAD','--not','--remotes=origin'))) {
    const emails = lines(git('show','-s','--format=%ae%n%ce',id));
    const files = git('diff-tree','--root','-m','-r','--no-commit-id','--name-only',
      '--no-renames','--diff-filter=AMT','-z',id).split('\0').filter(Boolean);
    const reject = reason => stop(`Chặn ${id.slice(0,12)} · ${reason}. Sửa lịch sử chưa gửi rồi thử lại.`);
    if (emails.length !== 2 || emails.some(e => !/^[^@\s]+@users\.noreply\.github\.com$/i.test(e)))
      reject(`Email chưa ẩn (${files[0] || 'commit trống'})`);
    if (secret.test(git('show','-s','--format=%B',id))) reject('Nghi có khóa trong lời commit');
    for (const file of new Set(files)) {
      if (pathRule.test(file))
        reject(`File riêng tư ${file}`);
      if (read('cat-file','-t',id+':'+file) !== 'blob' || secret.test(git('cat-file','blob',id+':'+file)))
        reject(`Cần kiểm tra khóa trong ${file}`);
    }
  }
}
function cleanTree() {
  if (existsSync(read('rev-parse','--git-path','MERGE_HEAD')) || read('status','--porcelain'))
    stop('Cây chưa sạch. Xem git status, hoàn tất gộp hoặc commit công việc rồi chạy lại.');
}
function merge(ref, cmd) {
  try { git('merge','--no-edit',ref); }
  catch (error) {
    const files = git('diff','--name-only','--diff-filter=U','-z').split('\0').filter(Boolean);
    if (!files.length) throw error;
    stop(`Xung đột: ${files.join(', ')}. Sửa từng file, git add <file>, git commit rồi chạy lại ${cmd}. Bỏ gộp: git merge --abort`);
  }
}
function npm(dir, task) {
  const command = 'npm '+task;
  say(dir, command);
  const r = spawnSync(command, { shell:true, cwd:dir, encoding:'utf8', maxBuffer:32*1024*1024 });
  if (r.status !== 0) {
    const tail = (r.stdout+'\n'+r.stderr).trimEnd().split(/\r?\n/).slice(-30)
      .map(line => secret.test(line) || line.includes('@') ? '[đã ẩn]' : line);
    stop(`Lỗi ${dir}: ${command}\n${tail.join('\n')}\nSửa lỗi rồi chạy lại.`);
  }
}
function checks() {
  if (existsSync('server/.env')) stop('Đổi tên tạm server/.env rồi chạy lại. Đổi lại sau khi kiểm tra.');
  const before = config('moc');
  for (const dir of ['client','server'])
    if (before && read('diff','--name-only',before,'HEAD','--',dir+'/package-lock.json')) npm(dir,'ci');
  npm('client','run build');
  for (const task of ['test','run test:fixes','run test:security','run test:auth','run test:collections'])
    npm('server',task);
  git('config','--local','dongbo.moc',head());
}
function fetchRefs() {
  git('fetch','--no-tags','origin','refs/heads/*:refs/remotes/origin/*');
  return lines(git('for-each-ref','--format=%(refname:strip=3)','refs/remotes/origin'));
}
const base = refs => 'refs/remotes/origin/'+(refs.includes('chung')?'chung':'main');
const daily = /^(pc|laptop)\/\d{4}-\d\d-\d\d$/;
function run() {
  const [cmd,...flags] = process.argv.slice(2);
  const machine = flags.find(f=>f.startsWith('--may='));
  if (!['sang','xem','gui','toi'].includes(cmd) ||
      flags.some(f=>!(f===machine && /^--may=(pc|laptop)$/.test(f)) && !(cmd==='gui' && f==='--bo-test')))
    stop('Dùng sang, xem, gui hoặc toi. Chỉ gui được thêm --bo-test.');
  if (read('rev-parse','--show-prefix')) stop('Chuyển về thư mục gốc kho rồi chạy lại.');
  if (machine) git('config','--local','dongbo.may',machine.slice(6));
  const me = config('may');
  if (!['pc','laptop'].includes(me)) stop('Thêm --may=pc hoặc --may=laptop rồi chạy lại.');
  const today = me+'/'+new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Ho_Chi_Minh'}).format(new Date());
  const own = b => daily.test(b) && b.startsWith(me+'/');
  if (cmd==='xem') {
    const other = fetchRefs().filter(b=>daily.test(b) && !own(b)).sort().pop();
    if (!other) return say('Chưa có nhánh máy kia. Nhờ máy kia chạy gui.');
    const ref = 'refs/remotes/origin/'+other;
    const common = read('merge-base','HEAD',ref);
    const changed = rev => git('diff','--no-renames','--name-only','-z',common,rev).split('\0').filter(Boolean);
    const ours = new Set(changed('HEAD'));
    say(other,'· Cùng sửa:',changed(ref).filter(f=>ours.has(f)).join(', ') || 'không');
    say('Commit mới:',read('log','--oneline','HEAD..'+ref) || 'không');
    return say('Thống nhất file với máy kia trước khi sửa tiếp.');
  }
  cleanTree();
  if (cmd!=='sang') {
    if (!own(branch())) stop('Hãy chuyển sang nhánh riêng của máy này rồi chạy lại.');
    safe();
  }
  let refs = fetchRefs();
  if (!config('moc')) git('config','--local','dongbo.moc',head());
  if (cmd==='sang') {
    const local = lines(git('for-each-ref','--format=%(refname:strip=2)','refs/heads'));
    for (const [prefix,list] of [['refs/heads/',local],['refs/remotes/origin/',refs]])
      for (const b of list.filter(own))
        if (b!==today && read('rev-list','-1',base(refs)+'..'+prefix+b))
          stop(`${b} còn việc chưa vào chung. Chuyển sang nhánh này, chạy toi rồi chạy lại sang.`);
    if (local.includes(today)) git('switch',today);
    else git('switch','--no-track','-c',today,refs.includes(today)?'refs/remotes/origin/'+today:base(refs));
    if (refs.includes(today)) merge('refs/remotes/origin/'+today,cmd);
    merge(base(refs),cmd);
    return say(today,'· Ghi phần việc vào VIEC_2_MAY.md rồi bắt đầu.');
  }
  const name = branch();
  for (let attempt=1; attempt<=3; attempt++) {
    const old = refs.includes('chung') ? read('rev-parse',base(refs)) : '';
    if (cmd==='toi') merge(base(refs),cmd);
    safe();
    const id = head();
    if (!flags.includes('--bo-test')) checks();
    cleanTree();
    if (branch()!==name || head()!==id) stop('Nhánh đã thay đổi. Kiểm tra git status rồi chạy lại.');
    const push = dest => git('-c','push.followTags=false','push','--no-follow-tags','origin','HEAD:refs/heads/'+dest);
    push(name);
    if (cmd==='gui') return say('Đã gửi nhánh riêng. Máy kia chạy xem, cuối ngày chạy toi.');
    try { push('chung'); return say('Đã cập nhật chung. Ngày mai chạy sang.'); }
    catch (error) {
      refs = fetchRefs();
      if (!refs.includes('chung') || old===read('rev-parse',base(refs))) throw error;
      if (attempt<3) say('Máy kia vừa cập nhật chung. Gộp và kiểm tra lại.');
    }
  }
  stop('Chung đã đổi cả 3 lần. Chạy lại toi sau.');
}
try { run(); } catch (e) { console.error(e.message); process.exitCode=1; }
