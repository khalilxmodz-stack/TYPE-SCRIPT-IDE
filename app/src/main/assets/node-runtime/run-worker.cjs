"use strict";
const fs=require("node:fs"),path=require("node:path"),Module=require("node:module");
const {pathToFileURL}=require("node:url");
const {workerData,parentPort}=require("node:worker_threads");
const entry=path.resolve(workerData.entry),root=path.resolve(workerData.root);
parentPort.unref();
function format(value){
  if(typeof value==="string")return value;
  if(typeof value==="undefined")return "undefined";
  if(typeof value==="bigint")return value.toString()+"n";
  if(value instanceof Error)return value.stack||value.message;
  try{
    const seen=new WeakSet();
    return JSON.stringify(value,(_key,item)=>{
      if(typeof item==="bigint")return item.toString()+"n";
      if(item&&typeof item==="object"){if(seen.has(item))return "[Circular]";seen.add(item);}
      return item;
    },2)??String(value);
  }catch{try{return String(value);}catch{return "[Unprintable]";}}
}
function output(level,args){try{parentPort.postMessage({type:"output",level,text:args.map(format).join(" ")});}catch{}}
function write(level,chunk,callback){
  output(level,[Buffer.isBuffer(chunk)?chunk.toString():String(chunk)]);
  if(typeof callback==="function")callback();return true;
}
process.stdout.write=(chunk,encoding,callback)=>write("log",chunk,typeof encoding==="function"?encoding:callback);
process.stderr.write=(chunk,encoding,callback)=>write("error",chunk,typeof encoding==="function"?encoding:callback);
for(const [key,value] of Object.entries(workerData.env||{}))process.env[key]=String(value);
global.console={
  log:(...args)=>output("log",args),info:(...args)=>output("info",args),debug:(...args)=>output("info",args),
  warn:(...args)=>output("warning",args),error:(...args)=>output("error",args),dir:value=>output("log",[value]),
  table:value=>output("log",[value]),trace:(...args)=>output("info",["Trace:",...args]),
  assert(condition,...args){if(!condition)output("error",["Assertion failed:",...args]);},
  clear(){output("system",["Console cleared."]);}
};
process.argv=Array.isArray(workerData.argv)?workerData.argv.map(String):[process.execPath,entry];
process.env.TS_STUDIO_PROJECT_ROOT=root;
async function execute(){
  const extension=path.extname(entry).toLowerCase();
  let packageType="commonjs",directory=path.dirname(entry);
  while(directory.startsWith(root)){
    try{const p=JSON.parse(fs.readFileSync(path.join(directory,"package.json"),"utf8"));if(p.type==="module")packageType="module";break;}catch{}
    if(directory===root)break;directory=path.dirname(directory);
  }
  const esm=extension===".mjs"||extension===".mts"||((extension===".js"||extension===".ts")&&packageType==="module");
  if(esm){const url=pathToFileURL(entry);url.searchParams.set("tsstudioRun",String(workerData.runId));await import(url.href);}
  else{delete require.cache[entry];Module._load(entry,null,true);}
  parentPort.postMessage({type:"loaded"});
}
async function waitForDebuggerStart(){
  const inspector=require("node:inspector");
  inspector.open(0,"127.0.0.1",false);
  const url=inspector.url();
  if(!url)throw new Error("Node.js Inspector did not provide a local WebSocket endpoint.");
  parentPort.ref();
  parentPort.postMessage({
    type:"debug_ready",
    url,
    entryUrl:pathToFileURL(entry).href,
    rootUrl:pathToFileURL(root+path.sep).href
  });
  await new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>{
      parentPort.off("message",onMessage);
      reject(new Error("Debugger did not connect and start the program within 90 seconds."));
    },90000);
    const onMessage=(message)=>{
      if(message&&message.type==="debug_start"){
        clearTimeout(timer);
        parentPort.off("message",onMessage);
        resolve();
      }
    };
    parentPort.on("message",onMessage);
  });
  parentPort.unref();
  return inspector;
}

async function start(){
  let inspector=null;
  try{
    if(workerData.debug)inspector=await waitForDebuggerStart();
    await execute();
  }finally{
    if(inspector){
      try{inspector.close();}catch{}
    }
  }
}
start().catch(error=>{
  parentPort.postMessage({type:"error",text:error&&(error.stack||error.message)||String(error)});
  process.exitCode=1;
});
