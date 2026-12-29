// Local synthetic test signal and RIFF tags; no external media or upload.
function wav(title='潮汐之间 · Between the Tides',artist='Songline'){
 const rate=16000,n=rate*40;
 const chunk=(id,data)=>{const h=Buffer.alloc(8);h.write(id);h.writeUInt32LE(data.length,4);return Buffer.concat([h,data,Buffer.alloc(data.length&1)]);};
 const info=title?chunk('LIST',Buffer.concat([Buffer.from('INFO'),chunk('INAM',Buffer.from(title+'\0')),chunk('IART',Buffer.from(artist+'\0'))])):Buffer.alloc(0);
 const b=Buffer.alloc(44+info.length+n*2);
 b.write('RIFF');b.writeUInt32LE(b.length-8,4);b.write('WAVEfmt ',8);b.writeUInt32LE(16,16);
 b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);b.writeUInt32LE(rate,24);b.writeUInt32LE(rate*2,28);
 b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);info.copy(b,36);b.write('data',36+info.length);b.writeUInt32LE(n*2,40+info.length);
 for(let i=0;i<n;i++)b.writeInt16LE(Math.round(7000*Math.sin(i*2*Math.PI*220/rate)+2500*Math.sin(i*2*Math.PI*1200/rate)),44+info.length+i*2);
 return b;
}
module.exports={wav};
