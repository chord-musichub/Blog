const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {execFileSync, spawnSync} = require('node:child_process');
const repo = path.resolve(__dirname, '..');
const git = execFileSync('which', ['git'], {encoding:'utf8'}).trim();

// Exercise the real shell flow against a local Git repository. Only the root
// guard is disabled in fixture copies; privileged/service commands are shims.
function fixture(t, extra = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'blog-deploy-test-'));
  t.after(() => fs.rmSync(root, {recursive:true, force:true}));
  const source = path.join(root, 'repository'), bin = path.join(root, 'bin'), app = path.join(root, 'app');
  for (const dir of [path.join(source,'deploy'),bin,path.join(app,'shared/data'),path.join(app,'releases/stable')]) fs.mkdirSync(dir,{recursive:true});
  for (const name of ['server-update.sh','release-deploy.sh','release-promote.sh','release-from-bundle.sh']) {
    let code = fs.readFileSync(path.join(repo,'deploy',name),'utf8');
    const guard = /if \[\[ \$\{EUID(?::[^}]*)?\} -ne 0 \]\]; then/;
    assert(guard.test(code),'fixture must identify the privilege guard: '+name);
    fs.writeFileSync(path.join(source,'deploy',name),code.replace(guard,'if false; then'));
  }
  for (const name of ['push-server.sh','publish.sh','prune-releases.py','content-index.py','release-common.sh']) {
    fs.copyFileSync(path.join(repo,'deploy',name),path.join(source,'deploy',name));
  }
  fs.writeFileSync(path.join(source,'go.mod'),'module fixture\n');
  fs.writeFileSync(path.join(source,'.gitignore'),'.env\n');
  execFileSync(git,['init','-q','-b','main',source]);
  execFileSync(git,['-C',source,'config','user.name','Deployment fixture']);
  execFileSync(git,['-C',source,'config','user.email','fixture@localhost']);
  execFileSync(git,['-C',source,'config','commit.gpgsign','false']);
  execFileSync(git,['-C',source,'config','core.hooksPath',path.join(root,'no-hooks')]);
  execFileSync(git,['-C',source,'add','.']);
  execFileSync(git,['-C',source,'commit','-qm','Fixture']);
  const revision = execFileSync(git,['-C',source,'rev-parse','HEAD'],{encoding:'utf8'}).trim();
  fs.writeFileSync(path.join(app,'shared/blog-admin.env'),'# fixture only\n');
  fs.writeFileSync(path.join(app,'shared/data/keep.json'),'keep existing data');
  fs.writeFileSync(path.join(app,'releases/stable/blog-admin'),'old binary');
  fs.symlinkSync(path.join(app,'releases/stable'),path.join(app,'current'));
  const log = path.join(root,'commands.jsonl');
  const shim = `#!/usr/bin/env python3
import json, os, pathlib, shutil, subprocess, sys, time
name = pathlib.Path(sys.argv[0]).name
args = sys.argv[1:]
app = pathlib.Path(os.environ['BLOG_APP_ROOT'])
log = pathlib.Path(os.environ['TEST_COMMAND_LOG'])
with log.open('a') as f: f.write(json.dumps([name, args])+'\\n')
if name == 'git':
    if args == ['remote','get-url','--push','--all','server'] and os.environ.get('TEST_ADVANCE_MAIN'):
        subprocess.run([os.environ['TEST_REAL_GIT'], 'commit', '--allow-empty', '-qm', 'Advance main'], check=True)
    if args[:3] == ['push','--no-follow-tags','origin'] and os.environ.get('TEST_ORIGIN_HANG'):
        assert os.environ.get('GIT_TERMINAL_PROMPT') == '0'
        while not (app/'next').is_symlink(): time.sleep(0.02)
        (app/'concurrent').touch()
        time.sleep(30)
    if args and args[0] == 'clone' and os.environ.get('TEST_CLONE_HANG'):
        time.sleep(30)
    result = subprocess.run([os.environ['TEST_REAL_GIT'], *args])
    if args and args[0] == 'clone' and os.environ.get('TEST_ADVANCE_REMOTE') and not (app/'advanced').exists():
        (app/'advanced').touch()
        source = os.environ['BLOG_REPOSITORY_URL']
        pathlib.Path(source, 'go.mod').write_text('module changed-after-fetch\\n')
        subprocess.run([os.environ['TEST_REAL_GIT'], '-C', source, 'commit', '-qam', 'Advance branch'], check=True)
    sys.exit(result.returncode)
elif name == 'date':
    print('20261025000000')
elif name == 'curl' and '--write-out' in args:
    print('503' if os.environ.get('TEST_STARTUP_FAIL','never') in args[-1] and 'startup=1' in args[-1] else '200')
elif name == 'go':
    if os.environ.get('TEST_BUILD_FAIL'): sys.exit(1)
    output = pathlib.Path(args[args.index('-o')+1]); output.write_text('#!/bin/sh\\nexit 0\\n'); output.chmod(0o755)
elif name == 'install':
    files=[]; directory=False; i=0
    while i<len(args):
        if args[i] in ('-o','-g','-m'): i+=2; continue
        if args[i]=='-d': directory=True
        else: files.append(args[i])
        i+=1
    if directory:
        for item in files: pathlib.Path(item).mkdir(parents=True,exist_ok=True)
    else:
        target=files[-1]
        if target=='/usr/local/sbin/songline-blog-update': target=str(app/'installed-entry')
        assert pathlib.Path(target).is_relative_to(app), target
        shutil.copyfile(files[-2],target)
elif name == 'systemctl':
    if args[0]=='is-active': sys.exit(1)
    if args==['restart','blog-admin-next.service']:
        candidate=(app/'next').resolve(); (candidate/'build/public').mkdir(parents=True,exist_ok=True); (candidate/'build/public/index.html').write_text('fixture homepage')
    if args==['restart','blog-admin.service'] and os.environ.get('TEST_PROMOTE_FAIL') and (app/'current').resolve().name!='stable': sys.exit(1)
elif name == 'nginx': sys.exit(1)
`;
  const shimPath = path.join(bin,'shim');fs.writeFileSync(shimPath,shim,{mode:0o755});
  for (const name of ['git','go','hugo','install','chown','systemctl','curl','sleep','nginx','date']) fs.symlinkSync(shimPath,path.join(bin,name));
  const env = {...process.env, PATH:bin+path.delimiter+process.env.PATH, BLOG_APP_ROOT:app, BLOG_REPOSITORY_URL:source, BLOG_MIN_FREE_MIB:'1', BLOG_HEALTH_WAIT_SECONDS:'1', TEST_REAL_GIT:git, TEST_COMMAND_LOG:log, ...extra};
  const run = (name,args=[],overrides={}) => spawnSync('bash',[path.join(source,'deploy',name),...args],{env:{...env,...overrides},encoding:'utf8',timeout:15000});
  const clones = () => fs.readFileSync(log,'utf8').trim().split('\n').map(JSON.parse).filter(([name,args])=>name==='git'&&args[0]==='clone').length;
  const unchanged = () => assert.equal(fs.readFileSync(path.join(app,'shared/data/keep.json'),'utf8'),'keep existing data');
  return {root,source,app,env,revision,run,clones,unchanged,log};
}

test('iteration reuses one checkout and leaves stable serving until promotion',t=>{
  const f=fixture(t),result=f.run('server-update.sh');assert.equal(result.status,0,result.stderr+result.stdout);
  assert.equal(f.clones(),1,'one upstream fetch per update');
  assert.equal(path.basename(fs.realpathSync(path.join(f.app,'current'))),'stable');
  const next=fs.realpathSync(path.join(f.app,'next'));
  assert.equal(fs.realpathSync(path.join(next,'published')),path.join(next,'build/public'));
  assert.equal(fs.realpathSync(path.join(next,'runtime/data')),path.join(f.app,'shared/data'));f.unchanged();
});

test('iteration deploys the fetched revision even if the branch advances during fetch',t=>{
  const f=fixture(t,{TEST_ADVANCE_REMOTE:'1'}),result=f.run('server-update.sh');assert.equal(result.status,0,result.stderr+result.stdout);
  const deployed=execFileSync(git,['-C',fs.realpathSync(path.join(f.app,'next')),'rev-parse','HEAD'],{encoding:'utf8'}).trim();
  assert.equal(deployed,f.revision,'deploy code and scripts from the same fetched checkout');f.unchanged();
});

test('promotion updates the entry script after success and rolls back on service failure',t=>{
  for (const fail of [false,true]) {
    const f=fixture(t,fail?{TEST_PROMOTE_FAIL:'1'}:{}),result=f.run('server-update.sh',['--promote']);
    assert.equal(result.status,fail?1:0,result.stderr+result.stdout);
    assert.equal(path.basename(fs.realpathSync(path.join(f.app,'current')))==='stable',fail);
    assert.equal(fs.existsSync(path.join(f.app,'installed-entry')),!fail);f.unchanged();
  }
});

test('direct candidate deployment still fetches once and build failure preserves stable',t=>{
  for (const fail of [false,true]) {
    const f=fixture(t,fail?{TEST_BUILD_FAIL:'1'}:{}),result=f.run('release-deploy.sh',['main']);
    assert.equal(result.status,fail?1:0,result.stderr+result.stdout);assert.equal(f.clones(),1);
    assert.equal(path.basename(fs.realpathSync(path.join(f.app,'current'))),'stable');f.unchanged();
  }
});

test('both deployment entry points stop a stalled clone before building',t=>{
  for(const script of ['server-update.sh','release-deploy.sh']) {
    const f=fixture(t,{TEST_CLONE_HANG:'1',BLOG_GIT_CLONE_TIMEOUT:'1s'});
    const result=f.run(script);
    assert.equal(result.status,124,result.stderr+result.stdout);
    assert.match(result.stderr,/拉取失败.*124/);
    assert.equal(f.clones(),1);
    assert(!fs.existsSync(path.join(f.app,'next')));
    assert(!fs.existsSync(path.join(f.app,'shared/data/build.json')));
    assert.equal(path.basename(fs.realpathSync(path.join(f.app,'current'))),'stable');
    f.unchanged();
  }
});

test('reused checkout rejects ignored local payloads before touching shared data',t=>{
  const f=fixture(t),checkout=path.join(f.root,'prepared');execFileSync(git,['clone','-q',f.source,checkout]);
  fs.writeFileSync(path.join(checkout,'.env'),'TEST_ONLY=1');
  const result=f.run('release-deploy.sh',['main'],{BLOG_RELEASE_SOURCE:checkout});
  assert.notEqual(result.status,0,'refuse to consume a checkout with local payloads');
  assert(fs.existsSync(path.join(checkout,'.env')));assert(!fs.existsSync(path.join(f.app,'shared/data/build.json')));f.unchanged();
});

test('legacy media import is configured only when needed and preserves explicit settings',t=>{
  for (const existing of [null,'', '/custom/legacy']) {
    const f=fixture(t);
    fs.mkdirSync(path.join(f.app,'shared/static/uploads'),{recursive:true});
    const envFile=path.join(f.app,'shared/blog-admin.env');
    if (existing!==null) fs.appendFileSync(envFile,'RUNTIME_STATIC_DIR='+existing+'\n');
    const releases=[];
    for (let attempt=0;attempt<2;attempt++) {
      const result=f.run('server-update.sh');assert.equal(result.status,0,result.stderr+result.stdout);
      releases.push(fs.realpathSync(path.join(f.app,'next')));
    }
    assert.notEqual(releases[0],releases[1],'same-second updates must keep separate release directories');
    for (const release of releases) assert(fs.existsSync(path.join(release,'.git')),'previous candidate remains intact');
    const entries=fs.readFileSync(envFile,'utf8').split('\n').filter(line=>line.startsWith('RUNTIME_STATIC_DIR='));
    assert.deepEqual(entries,['RUNTIME_STATIC_DIR='+(existing===null?path.join(f.app,'shared/static'):existing)]);
    f.unchanged();
  }
  const fresh=fixture(t),result=fresh.run('server-update.sh');assert.equal(result.status,0,result.stderr+result.stdout);
  assert(!fs.readFileSync(path.join(fresh.app,'shared/blog-admin.env'),'utf8').includes('RUNTIME_STATIC_DIR='));
});


test('same-second bundle imports keep separate candidates and pre-import backups',t=>{
  const f=fixture(t),bundleRoot=path.join(f.root,'bundle'),runtime=path.join(bundleRoot,'runtime');
  fs.mkdirSync(bundleRoot);
  fs.cpSync(f.source,path.join(bundleRoot,'source'),{recursive:true});
  for (const name of ['cmd/server','internal/server','frontend/site']) fs.mkdirSync(path.join(bundleRoot,'source',name),{recursive:true});
  for (const name of ['data/auth/users.json','data/content/articles.json','data/community/friends.json','data/settings/site.json']) {
    const file=path.join(runtime,name);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,'{}');
  }
  for (const name of ['posts','friends','tags']) fs.mkdirSync(path.join(runtime,'content',name),{recursive:true});
  const bundle=path.join(f.root,'bundle.tar.gz');
  execFileSync('tar',['-C',bundleRoot,'-czf',bundle,'source','runtime']);
  const candidates=[],assetVersions=[];
  for (let attempt=0;attempt<2;attempt++) {
    const result=attempt===0 ? f.run('release-from-bundle.sh',[bundle]) :
      spawnSync('bash',['-s','--',bundle],{env:f.env,encoding:'utf8',input:fs.readFileSync(path.join(f.source,'deploy/release-from-bundle.sh'))});
    assert.equal(result.status,0,result.stderr+result.stdout);
    candidates.push(fs.realpathSync(path.join(f.app,'next')));
    assetVersions.push(JSON.parse(fs.readFileSync(path.join(f.app,'shared/data/build.json'),'utf8')).asset_version);
    assert.equal(path.basename(fs.realpathSync(path.join(f.app,'current'))),'stable');
  }
  assert.notEqual(candidates[0],candidates[1]);
  assert.notEqual(assetVersions[0],assetVersions[1],'bundle resource versions must also remain unique');
  for (const candidate of candidates) assert.equal(fs.realpathSync(path.join(candidate,'published')),path.join(candidate,'build/public'));
  const backups=fs.readdirSync(path.join(f.app,'backups')).map(name=>path.join(f.app,'backups',name));
  assert.equal(backups.length,2,'keep both pre-import snapshots');
  assert(backups.some(file=>execFileSync('tar',['-tzf',file],{encoding:'utf8'}).includes('data/keep.json')),'the original runtime snapshot was not overwritten');
});

// Exercise real Git push/receive and file:// cloning. Only SSH transport and
// system management are simulated, with no network or access to /root.
function localPush(t) {
  const f = fixture(t);
  const bare = path.join(f.root, 'incoming.git');
  const target = 'root@fixture.invalid:/root/songline-blog.git';
  execFileSync(git, ['-C', f.source, 'remote', 'add', 'server', target]);
  f.env.TEST_BARE = bare;
  fs.writeFileSync(path.join(f.root, 'bin/ssh'), `#!/usr/bin/env bash
set -eu
case " $* " in
  *" -G "*|*" -O exit "*) exit 0 ;;
esac
[[ " $* " == *" root@fixture.invalid "* ]] || exit 90
cmd="\${!#}"
case "$cmd" in
  "python3 -I -B -"|"python3 -I -B - --apply") exec bash -c "$cmd" ;;
  "bash -se") sed "s|/root/songline-blog.git|$TEST_BARE|g" | bash -se ;;
  "git-receive-pack '/root/songline-blog.git'") exec "$TEST_REAL_GIT" receive-pack "$TEST_BARE" ;;
  "flock -n /root/songline-blog.git/deploy.lock "*)
    [[ "$cmd" == *"BLOG_REPOSITORY_URL=file:///root/songline-blog.git "* ]] || exit 91
    exec bash -c "\${cmd//\\/root\\/songline-blog.git/$TEST_BARE}" ;;
  *) echo "Unexpected transport command: $cmd" >&2; exit 92 ;;
esac
`, {mode:0o755});
  return {...f, bare};
}

test('direct push initializes a bare remote, transfers committed main only and never deploys implicitly', t => {
  const f = localPush(t);
  fs.writeFileSync(path.join(f.source,'.env'),'LOCAL_ONLY=1');
  fs.writeFileSync(path.join(f.source,'go.mod'),'uncommitted');
  const result = f.run('push-server.sh');
  assert.equal(result.status, 0, result.stderr + result.stdout);
  const remote = (...args) => execFileSync(git,['--git-dir', f.bare, ...args],{encoding:'utf8'}).trim();
  assert.equal(remote('rev-parse','refs/heads/main'), f.revision);
  assert.equal(remote('show','main:go.mod'),'module fixture');
  assert.equal(remote('ls-tree','main','.env'),'');
  assert.equal(remote('config','receive.denyNonFastForwards'),'true');
  assert(!fs.existsSync(path.join(f.app,'next')));
  assert.equal(f.clones(),0);
  f.unchanged();
});

test('subsequent direct pushes build locally and promote only on request', t => {
  const f = localPush(t);
  for(const mode of ['--candidate','--promote']) {
    execFileSync(git,['-C',f.source,'commit','--allow-empty','-qm','Update '+mode]);
    const result = f.run('push-server.sh',[mode]);
    assert.equal(result.status,0,result.stderr+result.stdout);
    const next = fs.realpathSync(path.join(f.app,'next'));
    const head = dir => execFileSync(git,['-C',dir,'rev-parse','HEAD'],{encoding:'utf8'}).trim();
    assert.equal(head(next),head(f.source));
    assert.equal(fs.realpathSync(path.join(f.app,'current'))===next,mode==='--promote');
    f.unchanged();
  }
  assert.equal(f.clones(),2);
});

test('unexpected server revision stops before candidate build', t => {
  const f=fixture(t);
  const result=f.run('server-update.sh',['--promote'],{BLOG_EXPECTED_REVISION:'0'.repeat(40)});
  assert.notEqual(result.status,0);
  assert.match(result.stderr,/本次推送不一致/);
  assert(!fs.existsSync(path.join(f.app,'next')));
  assert(!fs.existsSync(path.join(f.app,'shared/data/build.json')));
  f.unchanged();
});

function dualPublish(t) {
  const f = localPush(t);
  const origin = path.join(f.root,'origin.git');
  execFileSync(git,['init','--bare','-q','-b','main',origin]);
  execFileSync(git,['-C',f.source,'remote','add','origin',origin]);
  const head = dir => execFileSync(git,['-C',dir,'rev-parse','HEAD'],{encoding:'utf8'}).trim();
  return {...f,origin,head};
}

function makeHistory(f, count) {
  return Array.from({length:count}, (_, n) => {
    const name = '2026010100000'+n+'-a123456'+(n ? '-ABC123' : '');
    const dir = path.join(f.app,'releases',name);
    const base = n ? path.join(dir,'runtime') : dir;
    fs.mkdirSync(path.join(base,'content'),{recursive:true});
    for (const key of ['data','content/posts','content/friends','content/tags']) {
      fs.mkdirSync(path.join(f.app,'shared',key),{recursive:true});
      fs.symlinkSync(path.join(f.app,'shared',key),path.join(base,key));
    }
    fs.mkdirSync(path.join(dir,'deploy'));
    fs.writeFileSync(path.join(dir,'deploy/release-promote.sh'),'');
    fs.mkdirSync(path.join(dir,'build/public'),{recursive:true});
    fs.writeFileSync(path.join(dir,'blog-admin'),'binary');
    fs.writeFileSync(path.join(dir,'build/public/index.html'),'homepage');
    fs.symlinkSync('build/public',path.join(dir,'published'));
    return dir;
  });
}

test('streamed cleanup on an old server previews first and protects active versions, data and unrelated directories',t=>{
  const f=localPush(t),history=makeHistory(f,9);
  const active=history.slice(1,3);
  fs.unlinkSync(path.join(f.app,'current'));
  fs.symlinkSync(active[0],path.join(f.app,'current'));
  fs.symlinkSync(active[1],path.join(f.app,'next'));
  const releases=path.join(f.app,'releases');
  const stale=path.join(releases,'.build-20260101000000-abc123');
  fs.mkdirSync(path.join(stale,'source/.git'),{recursive:true});
  fs.utimesSync(stale,1,1);
  const preserve=['.bundle-20260101000000-abc123','.build-20260102000000-abc123','other','20250101000000-abcdef0'];
  for(const name of preserve) fs.mkdirSync(path.join(releases,name));
  fs.symlinkSync(path.join(f.app,'shared'),path.join(releases,'20250101000001-abcdef0'));
  const preview=f.run('push-server.sh',['--prune-preview']);
  assert.equal(preview.status,0,preview.stderr);
  assert.match(preview.stdout,/仅预览/);
  assert.match(preview.stdout,/待清理目录约占/);
  assert(history.every(dir=>fs.existsSync(dir)));
  const result=f.run('push-server.sh',['--prune-apply']);
  assert.equal(result.status,0,result.stderr);
  assert.deepEqual(history.map(dir=>fs.existsSync(dir)),[false,true,true,false,true,true,true,true,true]);
  assert(!fs.existsSync(stale));
  assert(preserve.every(name=>fs.existsSync(path.join(releases,name))));
  assert(!fs.existsSync(f.bare),'cleanup must not initialize or push a repository');
  f.unchanged();
});

test('cleanup rejects dangling live links, unsafe retention, concurrent deploys and independent runtime data',t=>{
  const f=localPush(t),history=makeHistory(f,3);
  const apply=()=>f.run('push-server.sh',['--prune-apply']);
  f.env.BLOG_KEEP_RELEASES='0';
  assert.notEqual(apply().status,0);
  f.env.BLOG_KEEP_RELEASES='1';
  fs.symlinkSync('missing',path.join(f.app,'next'));
  assert.notEqual(apply().status,0);
  fs.unlinkSync(path.join(f.app,'next'));
  const locked=spawnSync('flock',['-n',f.app,'bash',path.join(f.source,'deploy/push-server.sh'),'--prune-apply'],{env:f.env,encoding:'utf8'});
  assert.notEqual(locked.status,0);
  assert.match(locked.stderr,/已有发布/);
  assert(history.every(dir=>fs.existsSync(dir)));
  const localData=path.join(history[0],'data');
  fs.unlinkSync(localData);fs.mkdirSync(localData);
  assert.equal(apply().status,0);
  assert(fs.existsSync(localData));
  assert(!fs.existsSync(history[1]));
  f.unchanged();
});

test('disk preflight aborts before fetching and leaves both releases and shared data alone',t=>{
  const f=fixture(t,{BLOG_MIN_FREE_MIB:'99999999'});
  for(const name of ['server-update.sh','release-deploy.sh','release-from-bundle.sh']){
    const result=f.run(name,name==='release-from-bundle.sh'?['archive']:[]);
    assert.notEqual(result.status,0);
    assert.match(result.stderr,/磁盘空间不足/);
  }
  assert(!fs.existsSync(f.log));
  assert(!fs.existsSync(path.join(f.app,'shared/data/build.json')));
  assert.deepEqual(fs.readdirSync(path.join(f.app,'releases')),['stable']);
  f.unchanged();
});

test('startup error rejects even a nonempty homepage, rolls back and skips cleanup until success',t=>{
  const f=fixture(t,{BLOG_KEEP_RELEASES:'1',BLOG_HEALTH_WAIT_SECONDS:'10'});
  const history=makeHistory(f,2);
  for(const port of ['8081','8080']){
    const result=f.run('server-update.sh',['--promote'],{TEST_STARTUP_FAIL:port});
    assert.equal(result.status,1,result.stderr+result.stdout);
    assert.match(result.stderr,/首次站点构建失败/);
    assert.equal(path.basename(fs.realpathSync(path.join(f.app,'current'))),'stable');
    assert(history.every(dir=>fs.existsSync(dir)));
  }
  const result=f.run('server-update.sh',['--promote']);
  assert.equal(result.status,0,result.stderr);
  assert.doesNotMatch(result.stderr,/清理未完成/);
  assert(!fs.existsSync(history[0]));
  assert(fs.existsSync(path.join(f.app,'releases/stable')));
  f.unchanged();
});

test('publish pins the same commit on both remotes and production even when main advances', t => {
  const f=dualPublish(t);
  const result=f.run('publish.sh',[],{TEST_ADVANCE_MAIN:'1'});
  assert.equal(result.status,0,result.stderr+result.stdout);
  assert.notEqual(f.head(f.source),f.revision);
  for(const dir of [f.origin,f.bare,path.join(f.app,'current')]) assert.equal(f.head(dir),f.revision);
  assert.match(result.stdout,/GitHub 已同步/);
  assert.match(result.stdout,/服务器正式版已上线/);
  f.unchanged();
});

test('offline GitHub does not stop deployment and the exact commit can be retried separately', t => {
  const f=dualPublish(t);
  fs.renameSync(f.origin,f.origin+'.offline');
  const result=f.run('publish.sh');
  assert.equal(result.status,0,result.stderr+result.stdout);
  assert.match(result.stderr,/GitHub 同步失败/);
  assert(result.stderr.includes('git push origin '+f.revision+':refs/heads/main'));
  assert.equal(f.head(path.join(f.app,'current')),f.revision);
  fs.renameSync(f.origin+'.offline',f.origin);
  execFileSync(git,['-C',f.source,'push','-q','origin',f.revision+':refs/heads/main']);
  assert.equal(f.head(f.origin),f.revision);
  assert.equal(f.clones(),1);
});

test('server starts before a hung GitHub push times out, candidate mode leaves production alone', t => {
  const f=dualPublish(t);
  const result=f.run('publish.sh',['--candidate'],{TEST_ORIGIN_HANG:'1',BLOG_GITHUB_TIMEOUT_SECONDS:'4'});
  assert.equal(result.status,0,result.stderr+result.stdout);
  assert(fs.existsSync(path.join(f.app,'concurrent')),'candidate started while origin was pending');
  assert.match(result.stderr,/GitHub 推送超时/);
  assert.match(result.stdout,/服务器候选版已通过健康检查/);
  assert.equal(f.head(path.join(f.app,'next')),f.revision);
  assert.equal(path.basename(fs.realpathSync(path.join(f.app,'current'))),'stable');
});

test('successful GitHub push cannot mask a failed promotion and rollback', t => {
  const f=dualPublish(t);
  const result=f.run('publish.sh',[],{TEST_PROMOTE_FAIL:'1'});
  assert.equal(result.status,1,result.stderr+result.stdout);
  assert.equal(f.head(f.origin),f.revision);
  assert.match(result.stdout,/GitHub 已同步/);
  assert.match(result.stderr,/服务器发布未成功完成/);
  assert.equal(path.basename(fs.realpathSync(path.join(f.app,'current'))),'stable');
  f.unchanged();
});
