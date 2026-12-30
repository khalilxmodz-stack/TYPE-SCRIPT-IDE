"use strict";
const fs=require("node:fs"), path=require("node:path");
const {Worker}=require("node:worker_threads");
const [rootArg,ipcArg,npmArg,statusArg]=process.argv.slice(2);
const root=path.resolve(rootArg||process.cwd()), ipc=path.resolve(ipcArg||root);
const npmCli=path.resolve(npmArg||""), statusFile=path.resolve(statusArg||path.join(ipc,"runtime-status.json"));
const commands=path.join(ipc,"commands"), events=path.join(ipc,"events.ndjson");
const runWorker=path.join(__dirname,"run-worker.cjs"), npmWorker=path.join(__dirname,"npm-worker.cjs");
fs.mkdirSync(commands,{recursive:true}); fs.mkdirSync(ipc,{recursive:true});
if(!fs.existsSync(events)) fs.writeFileSync(events,"");
process.chdir(root); process.env.HOME=process.env.HOME||root;
process.env.TS_STUDIO_PROJECT_ROOT=root;
let activeRun=null, activeNpm=null, activeRunId=null, stoppingRunId=null, sequence=0;

function status(state,message){
  try { fs.writeFileSync(statusFile,JSON.stringify({status:state,message:message||"",node:process.version,arch:process.arch,updatedAt:Date.now()})); } catch {}
}
function emit(type,data){
  const line=JSON.stringify({type,timestamp:Date.now(),...(data||{})})+"\n";
  try {
    if(fs.existsSync(events)&&fs.statSync(events).size>4*1024*1024) fs.writeFileSync(events,"");
    fs.appendFileSync(events,line);
  } catch {}
}
function resolveEntry(value){
  if(typeof value!=="string"||!value||value.length>512||path.isAbsolute(value)||value.includes("\\")) throw Error("Invalid entry path.");
  const full=fs.realpathSync(path.resolve(root,value));
  if(full!==root&&!full.startsWith(root+path.sep)) throw Error("Entry file is outside the project.");
  if(!fs.statSync(full).isFile()) throw Error("Entry is not a file.");
  if(![".js",".cjs",".mjs",".ts",".cts",".mts"].includes(path.extname(full).toLowerCase())) throw Error("Unsupported Node.js file extension.");
  return full;
}
function runProject(command){
  if(activeRun||activeNpm||stoppingRunId){emit("run_error",{text:"Another Node.js task is already running or stopping."});return;}
  let entry;
  try{entry=resolveEntry(command.entry);}catch(e){emit("run_error",{text:e.message});return;}
  const id=String(Date.now())+"-"+String(++sequence); activeRunId=id;
  try{
    activeRun=new Worker(runWorker,{workerData:{entry,root,runId:id,args:Array.isArray(command.args)?command.args.map(String):[]},argv:[entry,...(Array.isArray(command.args)?command.args.map(String):[])]});
  }catch(e){activeRun=null;activeRunId=null;emit("run_error",{text:e.stack||e.message});return;}
  emit("run_started",{runId:id,entry:path.relative(root,entry)});
  const worker=activeRun;
  worker.on("message",m=>{
    if(!m||typeof m!=="object")return;
    if(m.type==="output")emit("run_output",{runId:id,level:m.level||"log",text:String(m.text||"").slice(0,12000)});
    if(m.type==="error")emit("run_error",{runId:id,text:String(m.text||"Runtime error")});
    if(m.type==="loaded")emit("system",{runId:id,text:"Entry module loaded."});
  });
  worker.on("error",e=>emit("run_error",{runId:id,text:e.stack||e.message}));
  worker.on("exit",code=>{
    if(activeRun===worker){activeRun=null;activeRunId=null;}
    const wasStopped=stoppingRunId===id;
    if(wasStopped)stoppingRunId=null;
    emit("run_finished",{runId:id,code:wasStopped?130:(Number(code)||0)});
  });
}
function stopProject(){
  if(!activeRun){emit("system",{text:"No project is running."});return;}
  const worker=activeRun,id=activeRunId;
  activeRun=null;activeRunId=null;stoppingRunId=id;
  worker.terminate().catch(()=>{});
}
function runNpm(command){
  if(activeRun||activeNpm){emit("npm_output",{level:"error",text:"Stop the running project before changing packages."});return;}
  if(!fs.existsSync(npmCli)){emit("npm_output",{level:"error",text:"Bundled npm CLI is missing."});emit("npm_finished",{code:1});return;}
  const operation=String(command.operation||""), packages=Array.isArray(command.packages)?command.packages.map(String):[];
  let args;
  if(operation==="install"||operation==="uninstall"){
    if(!packages.length){emit("npm_output",{level:"error",text:"Package name required."});return;}
    args=[operation,...packages,"--ignore-scripts","--no-audit","--no-fund","--progress=false"];
  }else if(operation==="list"){args=["list","--depth=0","--no-audit","--no-fund","--progress=false"];}
  else{emit("npm_output",{level:"error",text:"Unsupported npm operation."});return;}
  emit("npm_started",{operation});
  try{activeNpm=new Worker(npmWorker,{workerData:{npmCli,root,args},argv:[npmCli,...args]});}
  catch(e){activeNpm=null;emit("npm_output",{level:"error",text:e.stack||e.message});emit("npm_finished",{code:1});return;}
  const worker=activeNpm;
  worker.on("message",m=>{if(m&&m.type==="output")emit("npm_output",{level:m.level||"log",text:String(m.text||"").slice(0,12000)});});
  worker.on("error",e=>emit("npm_output",{level:"error",text:e.stack||e.message}));
  worker.on("exit",code=>{if(activeNpm===worker)activeNpm=null;emit("npm_finished",{code:Number(code)||0});});
}
function processCommand(c){
  if(!c||typeof c!=="object")return;
  if(c.action==="run")runProject(c);
  else if(c.action==="stop")stopProject();
  else if(c.action==="npm")runNpm(c);
  else emit("system",{text:"Unknown command ignored."});
}
function poll(){
  let list=[];try{list=fs.readdirSync(commands).filter(n=>n.endsWith(".cmd")).sort();}catch{return;}
  for(const name of list.slice(0,40)){
    const file=path.join(commands,name);
    try{const raw=fs.readFileSync(file,"utf8");fs.unlinkSync(file);processCommand(JSON.parse(raw));}
    catch(e){try{fs.unlinkSync(file);}catch{}emit("system",{text:"Command error: "+e.message});}
  }
}
status("ready","Embedded Node.js runtime is ready.");
emit("runtime_ready",{version:process.version,arch:process.arch,platform:process.platform,v8:process.versions.v8,npm:"11.21.3"});
setInterval(poll,100);
