// Inspect bounded portions of the immutable object. read(offset) returns up to 64 KiB.
const ascii=(bytes,at,length)=>String.fromCharCode(...bytes.subarray(at,at+length));
const view=b=>new DataView(b.buffer,b.byteOffset,b.byteLength);
const u32=(b,i)=>view(b).getUint32(i);
const mime={jpg:"image/jpeg",png:"image/png",mp3:"audio/mpeg",wav:"audio/wav",flac:"audio/flac",m4a:"audio/mp4",ogg:"audio/ogg",oga:"audio/ogg",opus:"audio/ogg"};
export function expectedType(ext){return Object.hasOwn(mime,ext)?mime[ext]:null;}

export async function matches(ext,size,read){
    const b=await read(0), tag=(i,n)=>ascii(b,i,n);
    if(b.length<12)return false;
    if(ext==="png"){
        if(![137,80,78,71,13,10,26,10].every((v,i)=>b[i]===v)||b.length<33||tag(12,4)!=="IHDR"||u32(b,8)!==13||!u32(b,16)||!u32(b,20))return false;
        for(let i=8;i+8<=size;){
            const chunk=i+8<=b.length?b.subarray(i):await read(i);
            if(chunk.length<8)return false;
            const len=u32(chunk,0),type=ascii(chunk,4,4);
            if(i+12+len>size||type==="acTL")return false;
            if(type==="IDAT"){
                if(size<45)return false;
                const tail=await read(size-12);
                return tail.length>=12&&u32(tail,0)===0&&ascii(tail,4,4)==="IEND";
            }
            i+=12+len;
        }
        return false;
    }
    if(ext==="jpg"){
        if(b[0]!==255||b[1]!==216)return false;
        for(let i=2;i+4<size;){
            const a=i+10<=b.length?b.subarray(i):await read(i);
            if(a.length<4||a[0]!==255)return false;
            if(a[1]===255){i++;continue;}
            const len=view(a).getUint16(2);
            if(len<2||i+2+len>size)return false;
            if([192,193,194,195,197,198,199,201,202,203,205,206,207].includes(a[1]))return len>=8&&a.length>=9&&view(a).getUint16(5)>0&&view(a).getUint16(7)>0;
            i+=len+2;
        }
        return false;
    }
    if(ext==="flac")return b.length>=42&&tag(0,4)==="fLaC"&&(b[4]&127)===0&&b[7]===34&&((u32(b,18)>>>12)>0);
    if(ext==="wav"){
        if(tag(0,4)!=="RIFF"||tag(8,4)!=="WAVE")return false;
        let format=false;
        for(let i=12;i+8<=size;){
            const c=i+24<=b.length?b.subarray(i):await read(i);
            if(c.length<8)return false;
            const n=view(c).getUint32(4,true);
            if(i+8+n>size)return false;
            if(ascii(c,0,4)==="fmt ")format=n>=16&&c.length>=24&&view(c).getUint16(8,true)>0&&view(c).getUint16(10,true)>0&&view(c).getUint32(12,true)>0;
            if(ascii(c,0,4)==="data"&&format&&n>0)return true;
            i+=8+n+(n%2);
        }
        return false;
    }
    if(ext==="mp3"){
        let start=0;
        if(tag(0,3)==="ID3"){
            if(b[3]<2||b[3]>4||b.slice(6,10).some(v=>v>127))return false;
            start=10+b.slice(6,10).reduce((n,v)=>n*128+v,0)+(b[3]===4&&(b[5]&16)?10:0);
        }
        if(start+4>size)return false;
        const frame=start+4<=b.length?b.subarray(start):await read(start);
        return frame.length>=4&&frame[0]===255&&(frame[1]&224)===224&&(frame[1]&24)!==8&&(frame[1]&6)!==0&&(frame[2]&12)!==12&&(frame[2]>>4)!==15;
    }
    if(["ogg","oga","opus"].includes(ext)){
        if(tag(0,4)!=="OggS"||b[4]!==0||!(b[5]&2)||!b[26])return false;
        const n=27+b[26];
        return (tag(n,8)==="OpusHead"&&b[n+9]>0)||(ext!=="opus"&&tag(n,7)==="\x01vorbis"&&b[n+11]>0);
    }
    if(ext==="m4a"){
        if(tag(4,4)!=="ftyp")return false;
        let audio=false,video=false,media=false,boxes=0;
        async function scan(start,end){
            let pos=start;
            while(pos+8<=end){
                if(++boxes>512)return false;
                const box=await read(pos);
                if(box.length<8)return false;
                let len=u32(box,0),head=8;const type=ascii(box,4,4);
                if(len===1){if(box.length<16)return false;len=Number(view(box).getBigUint64(8));head=16;}
                if(len===0)len=end-pos;
                if(len<head||pos+len>end)return false;
                if(type==="mdat"&&len>head)media=true;
                if(["moov","trak","mdia"].includes(type)){if(!await scan(pos+head,pos+len))return false;}
                if(type==="hdlr"&&box.length>=head+12){const handler=ascii(box,head+8,4);audio ||= handler==="soun";video ||= handler==="vide";}
                pos+=len;
            }
            return pos===end;
        }
        return await scan(0,size)&&media&&audio&&!video;
    }
    return false;
}
