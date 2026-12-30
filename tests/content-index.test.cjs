const {test} = require('node:test');
const assert = require('node:assert/strict');
const {spawnSync} = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

function fixture(t){
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'blog-index-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  function write(file,data){
    const target=path.join(root,file);
    fs.mkdirSync(path.dirname(target),{recursive:true});
    fs.writeFileSync(target,typeof data==='string'?data:JSON.stringify(data));
  }
  function run(action,ok=true){
    const result=spawnSync('python3',['-I','-B',path.resolve(__dirname,'../deploy/content-index.py'),action,'--root',root],{encoding:'utf8'});
    assert.equal(result.status===0,ok,result.stderr||result.stdout);
    return result.stdout+result.stderr;
  }
  const records={aa:{id:'aa',slug:'旧标题',status:'published'},bb:{id:'bb',slug:'kept',status:'published'},cc:{id:'cc',slug:'private',status:'draft'}};
  write('shared/data/content/articles.json',records);
  write('shared/data/metrics/views.json',{'/posts/旧标题/':24});
  write('shared/data/media/writer/articles/旧图.png','old image');
  write('shared/data/media-categories/writer.json',{});
  return {run,write,records,root};
}

test('preflight is read-only, backs up once, rejects missing aliases, and rolls back without replacing newer content',t=>{
  const {run,write,root,records}=fixture(t);
  const backup=path.join(root,'backups/content-index-v1');
  assert.match(run('plan'),/旧标题.*a0b876b6835cb/);
  assert(!fs.existsSync(backup));
  run('prepare');
  const read=name=>fs.readFileSync(path.join(root,name),'utf8');
  assert.equal(read('backups/content-index-v1/content/articles.json'),JSON.stringify(records));
  assert.equal(fs.statSync(backup).mode & 0o077,0);
  assert(!fs.existsSync(path.join(backup,'media')));
  write('shared/data/metrics/views.json',{'/posts/旧标题/':28});
  run('prepare');
  assert.equal(JSON.parse(read('backups/content-index-v1/metrics/views.json'))['/posts/旧标题/'],24);
  for(const slug of ['kept','a0b876b6835cb','旧标题']) write('next/build/public/posts/'+slug+'/index.html','html');
  run('verify',false);
  write('next/build/public/posts/旧标题/songline-redirect.txt','/posts/a0b876b6835cb/');
  run('verify');
  run('rollback');
  assert.match(run('plan'),/a0b876b6835cb.*旧标题/);
  run('verify',false);
  write('next/build/public/posts/a0b876b6835cb/songline-redirect.txt','/posts/'+encodeURIComponent('旧标题')+'/');
  run('verify');
  run('enable');
  assert.equal(JSON.parse(read('shared/data/metrics/views.json'))['/posts/旧标题/'],28);
  assert.equal(read('shared/data/media/writer/articles/旧图.png'),'old image');
});

test('preflight blocks collisions and malformed data before creating a snapshot',t=>{
  const {run,write,records,root}=fixture(t);
  records.bb.slug='a0b876b6835cb';
  write('shared/data/content/articles.json',records);
  assert.match(run('prepare',false),/冲突/);
  write('shared/data/content/articles.json','{');
  run('prepare',false);
  assert(!fs.existsSync(path.join(root,'backups')));
});
