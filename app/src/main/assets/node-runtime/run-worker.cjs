"use strict";
const fs=require("node:fs"),path=require("node:path"),Module=require("node:module");
const {pathToFileURL}=require("node:url");
const {workerData,parentPort}=require("node:worker_threads");
const entry=path.resolve(workerData.entry),root=path.resolve(workerData.root);
parentPort.unref();
function fmt(v){
 if(typeof v==="string")return v;if(typeof v==="undefined")return "undefined";if(typeof v==="bigint")return v+"n";
 if(v instanceof Error)return v.stack||v.message;
 try{const seen=new WeakSet();return JSON.stringify(v,(_k,x)=>{if(typeof x==="bigint")return x+"n";if(x&&typeof x==="object"){if(seen.has(x))return "[Circular]";seen.add(x);}return x;},2)??String(v);}
 catch{try{return String(v);}catch{return "[Unprintable]";}}
}
function out(level,args){try{parentPort.postMessage({type:"output",level,text:args.map(fmt).join(" ")});}catch{}}
function write(level,chunk,cb){out(level,[Buffer.isBuffer(chunk)?chunk.toString():String(chunk)]);if(typeof cb==="function")cb();return true;}
process.stdout.write=(c,e,cb)=>write("log",c,typeof e==="function"?e:cb);
process.stderr.write=(c,e,cb)=>write("error",c,typeof e==="function"?e:cb);
global.console={log:(...a)=>out("log",a),info:(...a)=>out("info",a),debug:(...a)=>out("info",a),warn:(...a)=>out("warning",a),error:(...a)=>out("error",a),dir:v=>out("log",[v]),table:v=>out("log",[v]),trace:(...a)=>out("info",["Trace:",...a]),assert:(c,...a)=>{if(!c)out("error",["Assertion failed:",...a]);},clear:()=>out("system",["Console cleared."])};
process.argv=[process.execPath,entry,...(workerData.args||[])];process.env.TS_STUDIO_PROJECT_ROOT=root;
async function run(){
 let type="commonjs",dir=path.dirname(entry);
 while(dir.startsWith(root)){
  try{const p=JSON.parse(fs.readFileSync(path.join(dir,"package.json"),"utf8"));if(p.type==="module")type="module";break;}catch{}
  if(dir===root)break;dir=path.dirname(dir);
 }
 const ext=path.extname(entry).toLowerCase();
 const esm=ext===".mjs"||ext===".mts"||((ext===".js"||ext===".ts")&&type==="module");
 if(esm){const url=pathToFileURL(entry);url.searchParams.set("tsstudioRun",String(workerData.runId));await import(url.href);}
 else{delete require.cache[entry];Module._load(entry,null,true);}
 parentPort.postMessage({type:"loaded"});
}
run().catch(e=>{parentPort.postMessage({type:"error",text:e&& (e.stack||e.message)||String(e)});process.exitCode=1;});
