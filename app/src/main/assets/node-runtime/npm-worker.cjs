"use strict";
const {workerData,parentPort}=require("node:worker_threads");
parentPort.unref();
function write(level,chunk,cb){parentPort.postMessage({type:"output",level,text:Buffer.isBuffer(chunk)?chunk.toString():String(chunk)});if(typeof cb==="function")cb();return true;}
process.stdout.write=(c,e,cb)=>write("log",c,typeof e==="function"?e:cb);
process.stderr.write=(c,e,cb)=>write("error",c,typeof e==="function"?e:cb);
process.env.npm_config_ignore_scripts="true";process.env.npm_config_audit="false";process.env.npm_config_fund="false";process.env.npm_config_progress="false";process.env.CI="true";
process.argv=[process.execPath,workerData.npmCli,...(workerData.args||[])];
try{require(workerData.npmCli);}catch(e){parentPort.postMessage({type:"output",level:"error",text:e&&(e.stack||e.message)||String(e)});process.exitCode=1;}
