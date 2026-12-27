// @ts-nocheck
// Pembaca LZH (lh0, lh4-lh7) dengan cek CRC16
const CRC16=Array.from({length:256},(_,n)=>{for(let k=0;k<8;k++)n=n&1?0xa001^(n>>>1):n>>>1;return n});
function unlh(d,size,bits){
  const out=new Uint8Array(size);let p=0,o=0,left=0,C,P;
  const get=n=>{let v=0;while(n--){v=v<<1|(d[p>>3]>>(7-(p&7))&1);p++}return v};
  const tree=len=>{const n=new Array(17).fill(0);for(const l of len)if(l)n[l]++;const s=[];for(let l=1;l<17;l++)len.forEach((x,i)=>{if(x===l)s.push(i)});
    return()=>{let c=0,f=0,x=0;for(let l=1;l<17;l++){c|=get(1);if(c-f<n[l])return s[x+c-f];x+=n[l];f=(f+n[l])<<1;c<<=1}throw Error('LZH rusak')}};
  const small=(nn,nb,sp)=>{const n=get(nb);if(!n){const c=get(nb);return()=>c}const a=new Array(nn).fill(0);
    for(let i=0;i<n;){let c=get(3);if(c===7)while(get(1))c++;a[i++]=c;if(i===sp)i+=get(2)}return tree(a)};
  const main=t=>{const n=get(9);if(!n){const c=get(9);return()=>c}const a=new Array(510).fill(0);
    for(let i=0;i<n;){const c=t();if(c>2)a[i++]=c-2;else i+=c===0?1:c===1?get(4)+3:get(9)+20}return tree(a)};
  while(o<size){
    if(!left){left=get(16);const t=small(19,5,3);C=main(t);P=small(bits+1,bits<14?4:5,-1)}
    left--;const c=C();
    if(c<256){out[o++]=c;continue}
    let q=P();if(q)q=(1<<(q-1))+get(q-1);
    for(let n=c-253;n--&&o<size;o++)out[o]=o>q?out[o-q-1]:32;
  }
  return out;
}
function readLzh(b){
  const w=o=>b[o]|b[o+1]<<8,dw=o=>(w(o)|w(o+2)<<16)>>>0,files=[];let p=0,total=0;
  while(p<b.length&&b[p]){
    const level=b[p+20],method=String.fromCharCode(...b.subarray(p+2,p+7)),orig=dw(p+11);
    let packed=dw(p+7),name=[],dir=[],crc,data,x,n;
    if(level<2){const nl=b[p+21];name=[...b.subarray(p+22,p+22+nl)];crc=w(p+22+nl);data=p+b[p]+2;x=data-2;n=level?w(x):0;x=data}
    else if(level===2){crc=w(p+21);n=w(p+24);x=p+26;data=p+w(p)}
    else throw Error('Header LZH tidak didukung');
    while(n){const body=b.subarray(x+1,x+n-2);if(b[x]===1)name=[...body];if(b[x]===2)dir=[...body].map(c=>c===255?47:c);
      x+=n;if(level===1){data+=n;packed-=n}n=w(x-2)}
    const raw=[...dir,...name];
    for(let i=0;i<raw.length;i++){const c=raw[i];if((c>=0x81&&c<=0x9f)||(c>=0xe0&&c<=0xfc))i++;else if(c===92||c===255)raw[i]=47}
    const isDir=method==='-lhd-',src=b.subarray(data,data+packed),bits={'-lh4-':12,'-lh5-':13,'-lh6-':15,'-lh7-':16}[method];
    total+=orig;if(total>1e9)throw Error('Isi LZH terlalu besar');
    let out=new Uint8Array();
    if(!isDir){
      if(method==='-lh0-')out=src;else if(bits)out=unlh(src,orig,bits);else throw Error('Metode LZH tidak didukung: '+method);
      let c=0;for(const v of out)c=CRC16[(c^v)&255]^(c>>>8);
      if(c!==crc)throw Error('CRC LZH tidak cocok');
    }
    const path=new TextDecoder('shift_jis').decode(new Uint8Array(raw));
    if(/(^|\/)\.\.(\/|$)|^\/|^[a-z]:/i.test(path))throw Error('Path berbahaya di LZH');
    files.push({raw:new Uint8Array(raw),data:out});p=data+packed;
  }
  return files;
}
export { readLzh };
