export const guest = String.raw`
import {createInterface} from 'node:readline';
const input=createInterface({input:process.stdin,crlfDelay:Infinity});
console.log('ready');
for await(const line of input){
 try {
    const packet=JSON.parse(line);
    if(typeof packet.code==='string'){
        (0,eval)(packet.code);
        if(typeof globalThis.invoke!=='function')throw Error();
        console.log('loaded');
    }else{
        const result=await globalThis.invoke(...packet.args);
        console.log(JSON.stringify({result:result??null}));
    }
 }catch{ console.log('failed');break }
}
`;
