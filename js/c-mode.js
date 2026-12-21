const root=document.documentElement;
const mode=()=>window.mcMode;
let canvas,context,timer,width=0,height=0,lastSignal=0,smoothed=0,bassFloor=0,lastRing=0,lastSpark=0;
let particles;
const columns=Array.from({length:24},()=>({height:0,velocity:0,peak:0}));
let lastFrame=0;
const rings=[],sparks=[];
const activeBursts=new Set();
const lastEffect=new Map();
const limits={
    subtle:{stars:35,travelers:6,pieces:8,gain:.64},
    full:{stars:75,travelers:14,pieces:18,gain:.92},
    overdrive:{stars:340,travelers:64,pieces:76,gain:1.36}
};

function palette(){return mode().colors([]);}
function intensity(){return limits[mode().settings.intensity];}
function activeMeter(){
    return document.querySelector(".player-panel:not([hidden]) .c-mode-meter");
}
function showSpace(){
    return !root.hasAttribute("data-player-obscured")&&
        (!root.classList.contains("effects-suspended")||document.body.hasAttribute("data-player-focus"));
}
function canDraw(){
    return mode().animated()&&(showSpace()||Boolean(activeMeter()));
}
function updateColumns(bands,drive,seconds){
    for(const [index,column] of columns.entries()){
        const reading=bands?.[index]||0;
        const treble=index/(columns.length-1);
        const corrected=Math.max(0,(reading-(.105-treble*.06))/.88);
        const target=Math.min(1.12,Math.pow(corrected,1.18)*drive*(1+treble*.49));
        column.velocity+=(target-column.height)*(target>column.height?330:200)*seconds;
        column.velocity*=Math.exp(-15*seconds);
        column.height=Math.max(0,Math.min(1.16,column.height+column.velocity*seconds));
        column.peak=Math.max(column.height,column.peak-seconds*.62);
    }
}
function drawStacks(ctx,colors,{x,y,w,h,total=columns.length,rows=10,opacity=1,mirror=false}){
    const slot=w/total;
    const pitch=h*.78/rows;
    const barWidth=slot*.68, unit=Math.max(1,pitch-2.1), floor=y+h*.82;
    for(let i=0;i<total;i++){
        const ratio=(mirror?total-1-i:i)/(total-1);
        const index=Math.round(ratio*(columns.length-1));
        const bar=columns[index];
        const left=x+slot*(i+.16);
        const live=Math.min(rows,bar.height*rows);
        const cap=Math.min(rows+.9,bar.peak*rows);
        const bandColor=Math.round(ratio*(colors.length-1));
        const color=colors[bandColor];
        for(let row=0;row<rows;row++){
            const amount=Math.min(1,Math.max(0,live-row));
            ctx.fillStyle=color;
            ctx.globalAlpha=opacity*(amount?(.38+.59*amount):.085);
            const top=floor-(row+1)*pitch;
            ctx.fillRect(left,top,barWidth,unit);
            if(amount){
                ctx.fillStyle=colors[(bandColor+1+Math.floor(row/4))%colors.length];
                ctx.globalAlpha=opacity*.78*amount;
                ctx.fillRect(left,top,barWidth,Math.min(2,unit*.36));
            }
            if(row<3){
                ctx.fillStyle=color;
                ctx.globalAlpha=opacity*.23*amount*(1-row/3);
                ctx.fillRect(left+row*.25,floor+4+row*pitch*.55,barWidth-row*.5,Math.max(1,unit*.35));
            }
        }
        if(cap>.4){
            ctx.fillStyle=color;
            ctx.globalAlpha=opacity*.95;
            ctx.fillRect(left,floor-cap*pitch-3,barWidth,Math.max(1.5,pitch*.14));
        }
    }
    ctx.globalAlpha=1;
}
function paintMeter(colors){
    const meter=activeMeter();
    const ctx=meter?.getContext("2d");
    if(!ctx)return;
    ctx.clearRect(0,0,meter.width,meter.height);
    drawStacks(ctx,colors,{x:12,y:5,w:meter.width-24,h:meter.height-9,rows:9});
}
function cancelBursts(){
    for(const burst of activeBursts){
        for(const animation of burst.getAnimations({subtree:true}))animation.cancel();
        burst.remove();
    }
    activeBursts.clear();
    for(const animation of document.getAnimations())if(animation.id==="c-mode-track")animation.cancel();
}
function mount(){
    if(canvas)return;
    canvas=document.createElement("canvas");
    canvas.className="c-mode-space";
    canvas.setAttribute("aria-hidden","true");
    document.body.prepend(canvas);
    context=canvas.getContext("2d",{alpha:true});
    particles=Array.from({length:limits.overdrive.stars},()=>({
        x:Math.random(),y:Math.random(),size:.55+Math.random()*1.55,phase:Math.random()*Math.PI*2
    }));
}
function resize(){
    if(!canvas)return;
    width=innerWidth;
    height=innerHeight;
    const scale=Math.min(1,1280/Math.max(1,width),800/Math.max(1,height));
    canvas.width=Math.max(1,Math.round(width*scale));
    canvas.height=Math.max(1,Math.round(height*scale));
    context?.setTransform(canvas.width/Math.max(1,width),0,0,canvas.height/Math.max(1,height),0,0);
    if(!canDraw())draw(false);
}
function draw(animated){
    if(!context||!width||!height)return;
    const now=performance.now();
    const time=animated?now/1000:0;
    const colors=palette();
    if(!colors.length)return;
    const quality=intensity(),drive=quality.gain;
    const reading=animated&&window.multiCataPlayer?.visualSignal?.();
    const delta=lastFrame?Math.min(.04,(now-lastFrame)/1000):.028;
    lastFrame=now;
    if(!animated)for(const column of columns)Object.assign(column,{height:0,velocity:0,peak:0});
    else updateColumns(reading?.bands,drive,delta);
    paintMeter(colors);
    if(!showSpace())return;
    const bass=reading?.bass||0, mid=reading?.middle||0, high=reading?.treble||0;
    const hasAudio=bass+mid+high>.03;
    if(hasAudio)lastSignal=now;
    const overdrive=mode().settings.intensity==="overdrive";
    const volume=(bass*.5+mid*.35+high*.15);
    smoothed=hasAudio?smoothed*.56+volume*.44:smoothed*.7;
    const energy=Math.min(1,smoothed*drive);
    if(hasAudio&&bass>bassFloor+(overdrive ? .046 : .09)&&bass>.24&&now-lastRing>=(overdrive?185:380)){
        rings.push({time:now,energy:Math.min(1,bass*drive),color:colors[Math.floor(now/400)%colors.length]});
        if(rings.length>5)rings.shift();
        lastRing=now;
    }
    bassFloor=hasAudio?bassFloor*.92+bass*.08:0;
    if(overdrive&&hasAudio&&high>.16&&now-lastSpark>62){
        const count=Math.round(12+high*36+mid*17);
        for(let i=0;i<count&&sparks.length<320;i++){
            const left=Math.random()<.5;
            sparks.push({
                time:now,life:460+Math.random()*530,
                x:(left ? .05+Math.random()*.13 : .82+Math.random()*.13)*width,
                y:(.13+Math.random()*.78)*height,
                vx:(left?1:-1)*(35+Math.random()*95),
                vy:-18-Math.random()*90,
                color:colors[Math.floor(Math.random()*colors.length)]
            });
        }
        lastSpark=now;
    }
    context.clearRect(0,0,width,height);
    const span=Math.min(width,height);
    for(let i=0;i<quality.stars;i++){
        const star=particles[i];
        const alpha=.42+.31*Math.sin(time*(.65+i%4*.12)+star.phase);
        const x=(star.x+(animated?time*.004*(1+i%3):0))%1*width;
        const y=star.y*height;
        const size=star.size*(1+energy*.65);
        context.fillStyle=colors[i%colors.length];
        context.globalAlpha=alpha;
        if(i%9===0){
            context.fillRect(x-size*1.7,y-.5,size*3.4,1);
            context.fillRect(x-.5,y-size*1.7,1,size*3.4);
        }else context.fillRect(x,y,size,size);
    }
    const bankHeight=Math.min(height*.48,370)*(overdrive?1:.78);
    if(width>=760){
        const gutter=Math.min(width*.205,218);
        const rows=overdrive?14:10;
        drawStacks(context,colors,{x:12,y:height-bankHeight-10,w:gutter,h:bankHeight,total:13,rows,opacity:.9});
        drawStacks(context,colors,{x:width-gutter-12,y:height-bankHeight-10,w:gutter,h:bankHeight,total:13,mirror:true,rows,opacity:.9});
    }else{
        const mobileHeight=Math.min(height*.29,158);
        drawStacks(context,colors,{x:7,y:height-mobileHeight,w:width-14,h:mobileHeight,rows:8,opacity:.83});
    }
    if(animated){
        const centerY=height*.62;
        for(let i=0;i<(hasAudio?quality.travelers:Math.ceil(quality.travelers/4));i++){
            const angle=time*(.16+energy*.42)+i*Math.PI*2/quality.travelers;
            const x=width*.5+Math.cos(angle)*width*(.44+i%3*.024);
            const y=centerY+Math.sin(angle)*height*.27;
            context.strokeStyle=colors[i%colors.length];
            context.lineWidth=1.2+energy*1.5;
            context.globalAlpha=.38+energy*.34;
            context.beginPath();context.moveTo(x,y);
            context.lineTo(x+Math.sin(angle)*(7+energy*17),y-Math.cos(angle)*8);
            context.stroke();
        }
        for(let i=sparks.length-1;i>=0;i--){
            const spark=sparks[i],age=now-spark.time;
            if(age>=spark.life){sparks.splice(i,1);continue;}
            const travel=age/1000;
            context.strokeStyle=spark.color;
            context.lineWidth=1+high*2;
            context.globalAlpha=(1-age/spark.life)*.78;
            context.beginPath();
            context.moveTo(spark.x+spark.vx*travel,spark.y+spark.vy*travel);
            context.lineTo(spark.x+spark.vx*(travel-.09),spark.y+spark.vy*(travel-.09));
            context.stroke();
        }
        while(rings.length&&now-rings[0].time>1300)rings.shift();
        for(const ring of rings){
            const phase=(now-ring.time)/1300;
            context.strokeStyle=ring.color;
            context.lineWidth=1+ring.energy*4;
            context.globalAlpha=(1-phase)*(.24+ring.energy*.46);
            context.beginPath();
            context.ellipse(width*.5,centerY,span*(.1+phase*1.6),span*(.04+phase*.7),-.22,0,Math.PI*2);
            context.stroke();
        }
    }
    context.globalAlpha=1;
}
function step(){
    timer=0;
    if(!canDraw())return;
    draw(true);
    timer=setTimeout(step,performance.now()-lastSignal<550?(mode().settings.intensity==="overdrive"?28:40):85);
}
export function refresh(){
    clearTimeout(timer);
    timer=0;
    if(!mode().settings.enabled){
        canvas?.remove();canvas=null;context=null;width=0;height=0;
        rings.length=0;sparks.length=0;lastSignal=0;cancelBursts();
        return;
    }
    mount();
    if(!width||width!==innerWidth||height!==innerHeight)resize();
    if(canDraw())step();
    else{rings.length=0;sparks.length=0;cancelBursts();draw(false);}
}
function center(element){
    const box=element?.getBoundingClientRect();
    if(!box||!box.width||!box.height||box.bottom<0||box.top>=innerHeight)return null;
    return {x:box.left+box.width/2,y:box.top+box.height/2};
}
function sendBurst(kind,anchor,target){
    const origin=center(anchor);
    if(!origin)return;
    const destination=center(target),colors=palette(),quality=intensity();
    const layer=document.createElement("span");
    layer.className="c-mode-burst";
    layer.setAttribute("aria-hidden","true");
    layer.style.left=origin.x+"px";
    layer.style.top=origin.y+"px";
    activeBursts.add(layer);document.body.append(layer);
    const total=kind==="save"?Math.min(quality.pieces,mode().settings.intensity==="overdrive"?34:16):quality.pieces;
    const animations=[];
    for(let i=0;i<total;i++){
        const part=document.createElement(kind==="save"&&i===0?"b":"i");
        if(part.tagName==="B")part.textContent="♥";
        part.style.color=colors[i%colors.length];
        layer.append(part);
        const angle=i*Math.PI*2/total,spread=(34+i%7*10)*quality.gain;
        const endX=destination?destination.x-origin.x:Math.cos(angle)*spread;
        const endY=destination?destination.y-origin.y:Math.sin(angle)*spread-18;
        const dx=destination?endX*.46+Math.sin(angle)*spread*.63:endX*.64;
        const dy=destination?endY*.48+Math.cos(angle)*spread*.6:endY*.7;
        animations.push(part.animate([
            {transform:"translate(0,0) scale(.3)",opacity:0},
            {transform:"translate("+dx+"px,"+dy+"px) scale(1.2)",opacity:1,offset:.45},
            {transform:"translate("+endX+"px,"+endY+"px) rotate("+i*39+"deg) scale(.32)",opacity:0}
        ],{duration:kind==="album"?610:490,delay:i%8*17,easing:"ease-out",fill:"both"}));
    }
    Promise.allSettled(animations.map(animation=>animation.finished)).then(()=>{
        activeBursts.delete(layer);layer.remove();
    });
}
function trackWave(){
    for(const [i,selector] of [".player-panel:not([hidden]), .mini-player:not([hidden])",".site-header",".flight-deck, main"].entries()){
        const surface=document.querySelector(selector);
        if(!surface||!center(surface))continue;
        surface.getAnimations().filter(animation=>animation.id==="c-mode-track").forEach(animation=>animation.cancel());
        const color=palette()[(2*i)%palette().length];
        const wave=surface.animate([
            {outlineColor:"transparent"},
            {outlineColor:color,offset:.35},
            {outlineColor:"transparent"}
        ],{duration:940,delay:i*180,easing:"ease-out"});
        wave.id="c-mode-track";
    }
}
export function effect(kind,anchor,target){
    if(!mode().animated())return;
    const time=performance.now(),previous=lastEffect.get(kind)??-1000;
    if(time-previous<(kind==="track"?1050:240))return;
    lastEffect.set(kind,time);
    if(kind==="track")trackWave();
    else sendBurst(kind,anchor,target);
}
document.addEventListener("click",event=>{
    if(!mode().animated())return;
    const frame=event.target.closest(".art-preview,.release-cover");
    if(!frame)return;
    frame.classList.remove("c-foil");
    requestAnimationFrame(()=>{if(mode().animated())frame.classList.add("c-foil");});
});
document.addEventListener("pointermove",event=>{
    if(event.pointerType!=="mouse"||!mode().animated())return;
    const frame=event.target.closest(".art-preview,.release-cover");
    if(!frame)return;
    const box=frame.getBoundingClientRect();
    frame.style.setProperty("--c-glint",(event.clientX-box.left)/box.width*100+"%");
},{passive:true});
window.addEventListener("resize",resize);
document.addEventListener("visibilitychange",refresh);
window.addEventListener("cmodepanelchange",refresh);
new MutationObserver(refresh).observe(root,{attributeFilter:["class","data-player-obscured"]});
