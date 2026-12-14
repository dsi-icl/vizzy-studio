export const guest = String.raw`
import {createInterface} from 'node:readline';
const input=createInterface({input:process.stdin,crlfDelay:Infinity});
const send=console.log.bind(console);
let logs=[], trace=false;
function describe(value){
    try {return (typeof value==='string'?value:JSON.stringify(value)??String(value)).slice(0,384)}
    catch{return '[unprintable]'}
}
for(const level of ['log','debug','info','warn','error','trace','dir','table']){
    console[level]=(...args)=>{
        if(trace&&logs.length<8)logs.push(level+' '+args.slice(0,8).map(describe).join(' ').slice(0,384));
    };
}
send('ready');
for await(const line of input){
 try {
    const packet=JSON.parse(line);
    if(typeof packet.code==='string'){
        trace=packet.trace===true;
        (0,eval)(packet.code+'\n//# sourceURL=vizzy.js');
        if(typeof globalThis.invoke!=='function')throw Error('Missing entry point');
        send('loaded');
    }else{
        const result=await globalThis.invoke(...packet.args);
        send(JSON.stringify({result:result??null,logs:logs.length?logs:undefined}));
        logs=[];
    }
 }catch(error){
    if(!trace){send('failed');break}
    send(JSON.stringify({logs,exception:describe(error?.message??error),stack:String(error?.stack??'').slice(0,2048)}));
    break;
 }
}
`;
