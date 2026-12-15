import { Worker, isMainThread, parentPort } from 'node:worker_threads';
import { Assets } from './assets.js';

// File access, rig construction and compression can take several game ticks
// on a cold drive. Keep them off the thread handling network timestamps.
export class VisualAssets extends Assets {
  #worker;
  #pending=new Map();

  #start() {
    const worker=new Worker(new URL(import.meta.url));
    this.#worker=worker;
    worker.on('message',({key,resource})=>{
      if(worker!==this.#worker)return;
      this.#pending.get(key)?.resolve(resource);
      this.#pending.delete(key);
    });
    const stop=()=>{
      if(worker!==this.#worker)return;
      this.#worker=undefined;
      for(const request of this.#pending.values())request.resolve();
      this.#pending.clear();
    };
    worker.on('error',stop);
    worker.on('exit',stop);
    worker.unref();
  }

  resource(key) {
    if(typeof key!=='string' || !/^[a-f0-9]{24}$/.test(key))return;
    if(this.#pending.has(key))return this.#pending.get(key).promise;
    if(!this.#worker)this.#start();
    const request=Promise.withResolvers();
    this.#pending.set(key,request);
    this.#worker.postMessage({key,source:this.sourceFor(key)});
    return request.promise;
  }

  close() {
    return this.#worker?.terminate();
  }
}

if(!isMainThread){
  const assets=new Assets();
  parentPort.on('message',({key,source})=>{
    try{
      // Only the gateway can supply a source. Textures have no source in
      // the gateway and must have been registered by a model in this worker.
      if(typeof source==='string')assets.register(source);
      else if(source)assets.character(source.template,source.wearables,source.values);
      parentPort.postMessage({key,resource:assets.resource(key)});
    }catch{
      parentPort.postMessage({key});
    }
  });
}
