"use strict";
const fs=require("node:fs"),path=require("node:path");
const {Worker}=require("node:worker_threads");
const [rootArg,ipcArg,npmArg,statusArg]=process.argv.slice(2);
const root=fs.realpathSync(path.resolve(rootArg||process.cwd())),ipc=path.resolve(ipcArg||root);
const npmCli=path.resolve(npmArg||""),statusFile=path.resolve(statusArg||path.join(ipc,"runtime-status.json"));
const commands=path.join(ipc,"commands"),events=path.join(ipc,"events.ndjson");
const runWorker=path.join(__dirname,"run-worker.cjs"),npmWorker=path.join(__dirname,"npm-worker.cjs");
const gitWorker=path.join(__dirname,"git-worker.cjs");
const gitPackageRoot=path.join(__dirname,"git/node_modules/isomorphic-git");
fs.mkdirSync(commands,{recursive:true});fs.mkdirSync(ipc,{recursive:true});
if(!fs.existsSync(events))fs.writeFileSync(events,"");
process.chdir(root);process.env.HOME=process.env.HOME||root;
process.env.TS_STUDIO_PROJECT_ROOT=root;
let activeRun=null,activeNpm=null,activeGit=null,activeRunId=null,activeRunIsNpm=false,activeRunIsDebug=false,stoppingRunId=null,sequence=0;

function status(state,message){
  try{fs.writeFileSync(statusFile,JSON.stringify({status:state,message:message||"",node:process.version,arch:process.arch,updatedAt:Date.now()}));}catch{}
}
function emit(type,data){
  const line=JSON.stringify({type,timestamp:Date.now(),...(data||{})})+"\n";
  try{if(fs.existsSync(events)&&fs.statSync(events).size>4*1024*1024)fs.writeFileSync(events,"");fs.appendFileSync(events,line);}catch{}
}
function resolveEntry(value){
  if(typeof value!=="string"||!value||value.length>512||path.isAbsolute(value)||value.includes("\\"))throw Error("Invalid entry path.");
  const real=fs.realpathSync(path.resolve(root,value));
  if(real!==root&&!real.startsWith(root+path.sep))throw Error("Entry file is outside the project.");
  if(!fs.statSync(real).isFile())throw Error("Entry is not a file.");
  if(![".js",".cjs",".mjs",".ts",".cts",".mts"].includes(path.extname(real).toLowerCase()))throw Error("Unsupported Node.js file extension.");
  return real;
}
function readPackage(){
  const packagePath=path.join(root,"package.json");
  if(!fs.existsSync(packagePath))return{path:packagePath,data:{name:"project",version:"1.0.0",scripts:{}}};
  return{path:packagePath,data:JSON.parse(fs.readFileSync(packagePath,"utf8"))};
}
function tokenizeScript(command){
  const source=String(command||"").trim();
  if(!source)throw Error("This npm script is empty.");
  const tokens=[];let token="",quote=null,escaped=false,started=false;
  for(let i=0;i<source.length;i++){
    const ch=source[i];
    if(escaped){token+=ch;escaped=false;started=true;continue;}
    if(ch==="\\"){escaped=true;started=true;continue;}
    if(quote){if(ch===quote)quote=null;else token+=ch;started=true;continue;}
    if(ch==="\""||ch==="'"){quote=ch;started=true;continue;}
    if(/[;&|<>]/.test(ch)||ch===String.fromCharCode(96))throw Error("This script uses shell operators or redirection. Android's embedded runtime runs one Node.js command without a shell.");
    if(/\s/.test(ch)){if(started){tokens.push(token);token="";started=false;}continue;}
    token+=ch;started=true;
  }
  if(escaped)token+="\\";
  if(quote)throw Error("This npm script contains an unclosed quote.");
  if(started)tokens.push(token);
  if(!tokens.length)throw Error("Unable to read the npm script command.");
  return tokens;
}
function findPackageBinary(name){
  const modules=path.join(root,"node_modules");
  if(!fs.existsSync(modules))throw Error("Command '"+name+"' was not found. Install its package first.");
  const dirs=[];
  for(const item of fs.readdirSync(modules,{withFileTypes:true})){
    if(item.name.startsWith("."))continue;
    const full=path.join(modules,item.name);
    if(item.name.startsWith("@")&&item.isDirectory()){
      for(const scoped of fs.readdirSync(full,{withFileTypes:true}))if(scoped.isDirectory())dirs.push(path.join(full,scoped.name));
    }else if(item.isDirectory())dirs.push(full);
  }
  for(const dir of dirs){
    try{
      const manifest=JSON.parse(fs.readFileSync(path.join(dir,"package.json"),"utf8"));
      const bin=manifest.bin;let target=null;
      if(typeof bin==="string"&&String(manifest.name||"").split("/").pop()===name)target=bin;
      else if(bin&&typeof bin==="object")target=bin[name]||null;
      if(target){
        const real=fs.realpathSync(path.resolve(dir,target));
        if(real.startsWith(root+path.sep)&&fs.statSync(real).isFile())return real;
      }
    }catch{}
  }
  throw Error("Executable '"+name+"' was not found in installed package binaries. Install it or use node file.js.");
}
function resolveScript(command,extraArgs){
  const tokens=tokenizeScript(command);let executable=tokens.shift();
  if(executable==="node"||executable==="nodejs"||executable===process.execPath){
    executable=tokens.shift();if(!executable)throw Error("Put a JavaScript entry file after node in the npm script.");
  }else if(!(executable.startsWith("./")||executable.startsWith("../")||/\.(js|cjs|mjs|ts|cts|mts)$/.test(executable))){
    executable=findPackageBinary(executable);
  }
  const relative=path.isAbsolute(executable)?path.relative(root,executable):executable;
  return{entry:resolveEntry(relative),args:[...tokens,...(Array.isArray(extraArgs)?extraArgs.map(String):[])]};
}
function startWorker(entry,args,meta={}){
  if(activeRun||activeNpm||activeGit||stoppingRunId){
    emit(meta.isNpm?"npm_output":"run_error",{level:"error",text:"Another Node.js task is already running or stopping."});
    if(meta.isNpm)emit("npm_finished",{code:1});return false;
  }
  const id=String(Date.now())+"-"+(++sequence);activeRunId=id;activeRunIsNpm=!!meta.isNpm;activeRunIsDebug=!!meta.debug;
  try{
    activeRun=new Worker(runWorker,{stdin:true,workerData:{entry,root,runId:id,argv:[process.execPath,entry,...args.map(String)],env:meta.env||{},debug:!!meta.debug}});
  }catch(e){
    activeRun=null;activeRunId=null;activeRunIsNpm=false;activeRunIsDebug=false;
    emit(meta.isNpm?"npm_output":"run_error",{level:"error",text:e.stack||e.message});
    if(meta.isNpm)emit("npm_finished",{code:1});return false;
  }
  emit("run_started",{runId:id,entry:path.relative(root,entry),isNpm:!!meta.isNpm,isDebug:!!meta.debug});
  const worker=activeRun;
  worker.on("message",m=>{
    if(!m||typeof m!=="object")return;
    if(m.type==="debug_ready")emit("debug_ready",{runId:id,url:String(m.url||""),entryUrl:String(m.entryUrl||""),rootUrl:String(m.rootUrl||"")});
    else if(m.type==="output")emit("run_output",{runId:id,level:m.level||"log",text:String(m.text||"").slice(0,12000)});
    else if(m.type==="error")emit("run_error",{runId:id,text:String(m.text||"Runtime error")});
    else if(m.type==="loaded")emit("system",{runId:id,text:"Entry module loaded."});
  });
  worker.on("error",e=>emit("run_error",{runId:id,text:e.stack||e.message}));
  worker.on("exit",code=>{
    if(activeRun===worker){activeRun=null;activeRunId=null;}
    const wasStopped=stoppingRunId===id;if(wasStopped)stoppingRunId=null;
    const finalCode=wasStopped?130:(Number(code)||0),wasNpm=activeRunIsNpm||!!meta.isNpm;
    activeRunIsNpm=false;activeRunIsDebug=false;emit("run_finished",{runId:id,code:finalCode});
    if(wasNpm)emit("npm_finished",{code:finalCode});
  });
  return true;
}
function runProject(command){
  try{startWorker(resolveEntry(command.entry),Array.isArray(command.args)?command.args:[],{debug:command.debug===true});}
  catch(e){emit("run_error",{text:e.message});}
}
function stopProject(){
  if(activeGit){
    const task=activeGit;activeGit=null;
    task.finished=true;
    emit("system",{text:"Git operation stopped by the user."});
    emit("git_finished",{code:130,operation:task.operation});
    task.worker.terminate().catch(()=>{});
    return;
  }
  if(activeNpm){
    const worker=activeNpm;activeNpm=null;
    emit("system",{text:"npm operation stopped by the user."});
    emit("npm_finished",{code:130});
    worker.terminate().catch(()=>{});
    return;
  }
  if(!activeRun){emit("system",{text:"No Node.js task is running."});return;}
  const worker=activeRun,id=activeRunId;activeRun=null;activeRunId=null;stoppingRunId=id;activeRunIsNpm=false;activeRunIsDebug=false;
  worker.terminate().catch(()=>{});
}
function sendStdin(command){
  if(!activeRun||!activeRun.stdin){emit("system",{text:"The running program has no available stdin stream."});return;}
  if(command.action==="stdin_eof"){activeRun.stdin.end();emit("system",{text:"stdin closed (EOF)."});return;}
  const value=String(command.text||"");
  if(value.length>8000){emit("system",{text:"Input exceeds the 8,000 character limit."});return;}
  try{activeRun.stdin.write(value);}catch(e){emit("system",{text:"stdin write failed: "+e.message});}
}
function runNpmScript(packages){
  let project;try{project=readPackage();}catch(e){emit("npm_output",{level:"error",text:"package.json: "+e.message});emit("npm_finished",{code:1});return;}
  const scripts=project.data.scripts&&typeof project.data.scripts==="object"?project.data.scripts:{};
  const name=packages[0]||"";
  if(!name){
    const names=Object.keys(scripts);
    emit("npm_output",{level:"info",text:names.length?"Available scripts:\n"+names.map(k=>"  "+k+"  →  "+scripts[k]).join("\n"):"No scripts are defined in package.json."});
    emit("npm_finished",{code:0});return;
  }
  const script=scripts[name];
  if(typeof script!=="string"||!script.trim()){
    emit("npm_output",{level:"error",text:"Missing npm script '"+name+"'. Run npm run to list available scripts."});
    emit("npm_finished",{code:1});return;
  }
  let resolved;try{resolved=resolveScript(script,packages.slice(1));}
  catch(e){emit("npm_output",{level:"error",text:e.message});emit("npm_finished",{code:1});return;}
  const env={
    npm_lifecycle_event:name,npm_lifecycle_script:script,npm_package_json:project.path,
    npm_package_name:String(project.data.name||""),npm_package_version:String(project.data.version||""),
    npm_config_user_agent:"npm/11.21.3 node/"+process.versions.node
  };
  emit("npm_started",{operation:"run",script:name});
  emit("npm_output",{level:"system",text:"> "+(project.data.name||"project")+"@"+(project.data.version||"1.0.0")+" "+name+"\n> "+script});
  startWorker(resolved.entry,resolved.args,{isNpm:true,env});
}
function runNpm(command){
  if(activeRun||activeNpm||activeGit||stoppingRunId){emit("npm_output",{level:"error",text:"Stop the running project before changing packages."});emit("npm_finished",{code:1});return;}
  if(!fs.existsSync(npmCli)){emit("npm_output",{level:"error",text:"Bundled npm CLI is missing."});emit("npm_finished",{code:1});return;}
  const operation=String(command.operation||""),packages=Array.isArray(command.packages)?command.packages.map(String):[];
  if(operation==="run"||operation==="start"){runNpmScript(operation==="start"?["start",...packages]:packages);return;}
  let args;
  const common=["--ignore-scripts","--no-audit","--no-fund","--progress=false"];
  if(operation==="install"){
    args=["install",...packages,...common];
  }else if(operation==="ci"){
    args=["ci",...common];
  }else if(operation==="uninstall"){
    if(!packages.length){emit("npm_output",{level:"error",text:"Package name required."});emit("npm_finished",{code:1});return;}
    args=["uninstall",...packages,...common];
  }else if(operation==="update"){
    args=["update",...packages,...common];
  }else if(operation==="outdated"){
    args=["outdated",...packages,"--no-audit","--no-fund","--progress=false"];
  }else if(operation==="list"){
    args=["list","--depth=0","--no-audit","--no-fund","--progress=false"];
  }else{emit("npm_output",{level:"error",text:"Unsupported npm operation."});emit("npm_finished",{code:1});return;}
  emit("npm_started",{operation});
  try{activeNpm=new Worker(npmWorker,{workerData:{npmCli,root,args},argv:[npmCli,...args]});}
  catch(e){activeNpm=null;emit("npm_output",{level:"error",text:e.stack||e.message});emit("npm_finished",{code:1});return;}
  const worker=activeNpm;
  worker.on("message",m=>{if(m&&m.type==="output")emit("npm_output",{level:m.level||"log",text:String(m.text||"").slice(0,12000)});});
  worker.on("error",e=>emit("npm_output",{level:"error",text:e.stack||e.message}));
  worker.on("exit",code=>{if(activeNpm!==worker)return;activeNpm=null;emit("npm_finished",{code:Number(code)||0});});
}

function runGit(command){
  const operation=String(command.operation||"");
  if(activeRun||activeNpm||activeGit||stoppingRunId){
    emit("git_output",{level:"error",text:"Stop the active Node.js, npm or Git task before starting another Git operation."});
    return;
  }
  if(!fs.existsSync(gitWorker)||!fs.existsSync(gitPackageRoot)){
    emit("git_output",{level:"error",text:"The bundled Git runtime is missing. Reinstall or rebuild TS Studio."});
    emit("git_finished",{code:1,operation});
    return;
  }
  try{
    const worker=new Worker(gitWorker,{workerData:{root,packageRoot:gitPackageRoot,command}});
    activeGit={worker,operation,finished:false};
  }catch(error){
    activeGit=null;
    emit("git_output",{level:"error",text:error.stack||error.message});
    emit("git_finished",{code:1,operation});
    return;
  }
  const task=activeGit;
  const worker=task.worker;
  emit("git_started",{operation});
  worker.on("message",message=>{
    if(!message||typeof message!=="object")return;
    if(message.type==="started")emit("system",{text:"Git "+operation+" started."});
    else if(message.type==="output")emit("git_output",{level:message.level||"info",text:String(message.text||"").slice(0,5000)});
    else if(message.type==="result")emit("git_result",{operation,result:message.result||{}});
    else if(message.type==="error")emit("git_output",{level:"error",text:String(message.message||"Git operation failed.")});
    else if(message.type==="finished"){
      task.finished=true;
      if(activeGit===task)activeGit=null;
      emit("git_finished",{operation,code:Number(message.code)||0});
    }
  });
  worker.on("error",error=>{
    emit("git_output",{level:"error",text:error.stack||error.message});
  });
  worker.on("exit",code=>{
    if(task.finished)return;
    task.finished=true;
    if(activeGit===task)activeGit=null;
    emit("git_finished",{operation,code:Number(code)||1});
  });
}

function processCommand(c){
  if(!c||typeof c!=="object")return;
  switch(c.action){
    case "run":runProject(c);break;
    case "debug_start":
      if(activeRun&&activeRunIsDebug)activeRun.postMessage({type:"debug_start"});
      else emit("system",{text:"No debugger session is waiting to start."});
      break;
    case "stop":stopProject();break;
    case "stdin":
    case "stdin_eof":sendStdin(c);break;
    case "npm":runNpm(c);break;
    case "git":runGit(c);break;
    default:emit("system",{text:"Unknown command ignored."});
  }
}
function pollCommands(){
  let list=[];try{list=fs.readdirSync(commands).filter(n=>n.endsWith(".cmd")).sort();}catch{return;}
  for(const name of list.slice(0,40)){
    const file=path.join(commands,name);
    try{const raw=fs.readFileSync(file,"utf8");fs.unlinkSync(file);processCommand(JSON.parse(raw));}
    catch(e){try{fs.unlinkSync(file);}catch{}emit("system",{text:"Command error: "+e.message});}
  }
}
status("ready","Embedded Node.js runtime is ready.");
emit("runtime_ready",{version:process.version,arch:process.arch,platform:process.platform,v8:process.versions.v8,npm:"11.21.3"});
setInterval(pollCommands,100);
