import {rasterFloor} from './interior-floor.js';

self.onmessage=event=>{
  const data=event?.data;
  if(!data || typeof data!=='object')return;
  const {id,input}=data;
  try{
    const output=rasterFloor(input);
    self.postMessage({id,output},output?[output.pixels.buffer]:[]);
  }catch{
    self.postMessage({id,output:undefined,error:true});
  }
};
