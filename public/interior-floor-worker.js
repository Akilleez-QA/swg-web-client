import {rasterFloor} from './interior-floor.js';

self.onmessage=event=>{
  const data=event?.data;
  if(!data || typeof data!=='object')return;
  const {id,input}=data;
  const output=rasterFloor(input);
  self.postMessage({id,output},output?[output.pixels.buffer]:[]);
};
