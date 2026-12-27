// @ts-nocheck
import { inflateRawSync, crc32 } from 'node:zlib';
// ZIP (nama file mentah dipertahankan) dan LCF (chunk tak dikenal dipertahankan)
const u16=(b,o)=>b[o]|b[o+1]<<8, u32=(b,o)=>(u16(b,o)|u16(b,o+2)<<16)>>>0;
const bytes=async b=>new Uint8Array(await b.arrayBuffer());
const cat=a=>{const o=new Uint8Array(a.reduce((n,x)=>n+x.length,0));let p=0;for(const x of a){o.set(x,p);p+=x.length}return o};
const same=(a,b)=>a.length===b.length&&a.every((v,i)=>v===b[i]);
const fail=m=>{throw Error(m)};

async function readZip(f){
  if(f.size>1.5e9)fail('ZIP melebihi 1,5 GB');
  const t=await bytes(f.slice(-65557));let e=t.length-22;
  while(e>=0&&u32(t,e)!==0x06054b50)e--;
  if(e<0)fail('File ZIP tidak valid');
  const n=u16(t,e+10),off=u32(t,e+16);
  if(n===65535||off===0xffffffff)fail('ZIP64 tidak didukung');
  const c=await bytes(f.slice(off,off+u32(t,e+12))),list=[];
  for(let p=0,i=0;i<n;i++){
    if(u32(c,p)!==0x02014b50)fail('Daftar isi ZIP rusak');
    const nl=u16(c,p+28),en={flags:u16(c,p+8),method:u16(c,p+10),time:u32(c,p+12),crc:u32(c,p+16),csize:u32(c,p+20),usize:u32(c,p+24),lho:u32(c,p+42),raw:c.slice(p+46,p+46+nl)};
    en.name=new TextDecoder(en.flags&2048?'utf-8':'shift_jis').decode(en.raw);
    if(en.flags&1)fail('ZIP berpassword tidak didukung');
    if(/(^|[\/\\])\.\.([\/\\]|$)|^[\/\\]|^[a-z]:/i.test(en.name))fail('Path berbahaya di ZIP: '+en.name);
    list.push(en);p+=46+nl+u16(c,p+30)+u16(c,p+32);
  }
  return list;
}
async function packed(f,en){const h=await bytes(f.slice(en.lho,en.lho+30)),s=en.lho+30+u16(h,26)+u16(h,28);return f.slice(s,s+en.csize)}
async function unzip(f,en){
  if(en.usize>1e8)fail('File data terlalu besar: '+en.name);
  let out=await bytes(await packed(f,en));
  if(en.method===8)out=new Uint8Array(inflateRawSync(out,{maxOutputLength:en.usize||1}));
  else if(en.method)fail('Metode kompresi tidak didukung: '+en.name);
  if(out.length!==en.usize||crc32(out)!==en.crc)fail('File rusak: '+en.name);
  return out;
}
const le=(...f)=>{const a=[];for(let i=0;i<f.length;i+=2)for(let k=0;k<f[i];k++)a.push(f[i+1]>>>(8*k)&255);return new Uint8Array(a)};
async function writeZip(f,list,changed){
  const out=[],cd=[];let off=0;
  for(const en of list){
    const nw=changed.get(en),data=nw||await packed(f,en),flags=en.flags&2048;
    const meta=[2,flags,2,nw?0:en.method,4,en.time,4,nw?crc32(nw):en.crc,4,nw?nw.length:en.csize,4,nw?nw.length:en.usize,2,en.raw.length];
    out.push(le(4,0x04034b50,2,20,...meta,2,0),en.raw,data);
    cd.push(le(4,0x02014b50,2,20,2,20,...meta,2,0,2,0,2,0,2,0,4,0,4,off),en.raw);
    off+=30+en.raw.length+(nw?nw.length:en.csize);
  }
  const c=cat(cd);
  return new Blob([...out,c,le(4,0x06054b50,2,0,2,0,2,list.length,2,list.length,4,c.length,4,off,2,0)],{type:'application/zip'});
}

function reader(b){let p=0;const r={
  int(){let v=0,c;do{if(p>=b.length)fail('Data LCF terpotong');c=b[p++];v=v*128+(c&127)}while(c&128);return v},
  take(n){if(p+n>b.length)fail('Data LCF terpotong');return b.subarray(p,p+=n)},
  str(){return r.take(r.int())},end:()=>p>=b.length,peek:()=>b[p]};return r}
const ber=v=>{const a=[v%128];while((v=Math.floor(v/128)))a.unshift(v%128|128);return new Uint8Array(a)};
const sized=b=>[ber(b.length),b];
function rStruct(r){const s={c:[],term:false};while(!r.end()){const id=r.int();if(!id){s.term=true;break}s.c.push([id,r.str()])}return s}
const wStruct=s=>cat([...s.c.flatMap(([id,d])=>[ber(id),...sized(d)]),s.term?ber(0):new Uint8Array()]);
const DB={11:[1,2,67],12:[1,2,3,4],13:[1,2],14:[1],18:[1,51,52,53,54,55],30:[1]};

// kind: 'ldb' | 'lmu'. Mengembalikan unit teks dan fungsi build()
function parseLCF(data,kind,codec){
  const r=reader(data),magic=r.str(),top=rStruct(r),fin=[],units=[],sigs=[];
  if(!r.end())fail('Ada data sisa di file LCF');
  if(new TextDecoder().decode(magic)!==(kind==='ldb'?'LcfDataBase':'LcfMapUnit'))fail('Header LCF salah');
  const get=(s,id)=>s.c.find(x=>x[0]===id);
  const struct=ch=>{const q=reader(ch[1]),s=rStruct(q);if(!q.end())fail('Struktur LCF tidak dikenal');fin.push(()=>ch[1]=wStruct(s));return s};
  const list=ch=>{if(!ch)return[];const q=reader(ch[1]),a=[];for(let n=q.int();n>0;n--)a.push([q.int(),rStruct(q)]);if(!q.end())fail('Daftar LCF tidak dikenal');
    fin.push(()=>ch[1]=cat([ber(a.length),...a.flatMap(([i,s])=>[ber(i),wStruct(s)])]));return a.map(x=>x[1])};
  const strUnit=(ch,max)=>{if(ch&&ch[1].length)units.push({type:'str',max,text:codec.dec(ch[1]),set:t=>ch[1]=codec.enc(t)})};

  function events(st,sizeId,cmdId){
    const ch=get(st,cmdId);if(!ch||!ch[1].length)return;
    const q=reader(ch[1]),a=[],choices=[];
    while(q.peek()!==0){const c={code:q.int(),indent:q.int(),str:q.str(),params:[]};for(let n=q.int();n>0;n--)c.params.push(q.int());a.push(c)}
    if(q.take(4).some(x=>x)||!q.end())fail('Akhir event command tidak valid');
    let face=false;
    a.forEach((c,i)=>{
      if(c.code===10130)face=c.str.length>0;
      if(c.code===10110){
        const group=[c];while(a[i+group.length]?.code===20110)group.push(a[i+group.length]);
        units.push({type:'msg',width:face?38:50,lines:group.map(x=>codec.dec(x.str)),set:lines=>{
          c.out=lines.map((l,k)=>({code:k%4?20110:10110,indent:c.indent,str:codec.enc(l),params:k%4?[]:c.params}));
          group.slice(1).forEach(x=>x.out=[])}});
      }
      if(c.code===10140){
        const opts=[];
        for(let k=i+1;k<a.length&&!(a[k].indent===c.indent&&a[k].code===20141);k++)if(a[k].indent===c.indent&&a[k].code===20140&&a[k].str.length)opts.push(a[k]);
        const parts=codec.dec(c.str).split('/');
        for(const o of opts){const text=codec.dec(o.str);units.push({type:'str',max:48,text,set:t=>{const j=parts.indexOf(text);t=t.replace(/\//g,'-');o.str=codec.enc(t);if(j>=0){parts[j]=t;c.changed=true}}})}
        choices.push([c,parts]);
      }
      if((c.code===10610||c.code===10620)&&c.str.length)units.push({type:'str',max:20,text:codec.dec(c.str),set:t=>c.str=codec.enc(t)});
    });
    const all=()=>a.flatMap(c=>c.out||[c]);
    sigs.push(()=>all().filter(c=>c.code!==10110&&c.code!==20110).map(c=>[c.code,c.indent,c.params,[10140,20140,10610,10620].includes(c.code)?'':c.str.join()].join(':')).join(';'));
    fin.push(()=>{
      for(const[c,parts]of choices)if(c.changed)c.str=codec.enc(parts.join('/'));
      ch[1]=cat([...all().flatMap(c=>[ber(c.code),ber(c.indent),...sized(c.str),ber(c.params.length),...c.params.map(ber)]),new Uint8Array(4)]);
      const s=get(st,sizeId);if(s)s[1]=ber(ch[1].length);
    });
  }
  let version='2000';
  if(kind==='ldb'){
    for(const[id,s]of top.c.map(x=>[x[0],x])){
      if(DB[id])for(const it of list(s))for(const f of it.c)if(DB[id].includes(f[0]))strUnit(f,f[0]===1?20:50);
      if(id===21)for(const f of struct(s).c)strUnit(f,50);
      if(id===22){const v=get(rStruct(reader(s[1])),10);if(v&&reader(v[1]).int()===2003)version='2003'}
      if(id===25)for(const it of list(s))events(it,21,22);
      if(id===15)for(const it of list(s))for(const p of list(get(it,11)))events(p,11,12);
    }
  }else for(const ev of list(get(top,81)))for(const p of list(get(ev,5)))events(p,51,52);
  const build=()=>{for(let i=fin.length-1;i>=0;i--)fin[i]();return cat([...sized(magic),wStruct(top)])};
  return{units,build,version,signature:()=>sigs.map(s=>s()).join('|')};
}

function makeCodec(cs){
  const d=new TextDecoder(cs),map=new Map(),add=b=>{const c=d.decode(new Uint8Array(b));if([...c].length===1&&c!=='\ufffd'&&!map.has(c))map.set(c,b)};
  for(let i=0;i<256;i++)add([i]);
  if(cs==='shift_jis')for(let a=0x81;a<=0xfc;a++)if(a<0xa0||a>0xdf)for(let b=0x40;b<=0xfc;b++)add([a,b]);
  const codec={lost:0,dec:b=>d.decode(b),enc(s){const o=[];for(const c of s.replace(/[“”]/g,'"').replace(/[‘’]/g,"'").replace(/…/g,'...').replace(/[–—]/g,'-')){
    let m=map.get(c)||map.get(c.normalize('NFD').replace(/\p{M}/gu,''));if(!m){codec.lost++;m=map.get('?')}o.push(...m)}return new Uint8Array(o)}};
  return codec;
}
export { readZip, unzip, writeZip, parseLCF, makeCodec, same, fail };
