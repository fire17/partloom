// These examples use the same editable block and dimension format as AI designs.
export const scultaExamples = [
  {
    title: 'Sculta · זוג גלגלי שיניים בתנועה',
    operations: [
      {
        label: 'גלגל מניע · 18 שיניים',
        code: `const m=param("module",1.5,1.4,2.2,0.1)
const H=param("height",6,4,12,0.5)
const hole=param("bore",6,4,8,0.1)
const extra=param("separation",0.4,0.25,0.8,0.05)
const angle=param("motion",0,0,1,0.01)*40
const distance=27*m+extra
const gearShape=n=>sculta("gear("+n+",module="+m+",h="+H+",bore="+hole/2+")")
mechanism(2,"Z",[18,36])
add(gearShape(18),[0,0,H/2],[0,0,angle])`,
      },
      {
        label: 'גלגל מונע · 36 שיניים',
        code: `const phase=5-angle/2
add(gearShape(36),[distance,0,H/2],[0,0,phase])`,
      },
      {
        label: 'פתחים וקצוות משופעים',
        code: `const port=sculta("box("+7*m+","+4.6*m+","+(H+4)+") | bevel(vertical,"+1.7*m+",6)")
ring(8,a=>{
  const r=a+rad(phase)
  cut(port,[distance+11*m*cos(r),11*m*sin(r),H/2],[0,0,r*180/PI])
})
ring(6,a=>cut(cylinder(1.15*m,H+4),[5.2*m*cos(a+rad(angle)),5.2*m*sin(a+rad(angle)),H/2]))
for(const x of [0,distance]){
  cut(cylinder(hole/2-0.2,1.6,hole/2+1.4),[x,0,H])
  probe("axis "+x,[x,0,-2],[x,0,H+2],0)
}
detail("mesh",30,72,3.2,-0.12,0)`,
      },
    ],
  },
  {
    title: 'Sculta · מארז מאוורר עם תושבות',
    operations: [
      {
        label: 'דפנות מעוגלות ורצפה',
        code: `const W=param("width",84,80,120,1)
const D=param("depth",58,52,80,1)
const H=param("height",24,22,40,1)
const wall=param("wall",2,1.8,2.6,0.1)
add(sculta("box("+W+","+D+","+H+") | bevel(vertical,6,8) | shell("+wall+",open_top=true)"),[0,0,H/2])
probe("floor",[1,2,-2],[1,2,H+2],wall,0.05)`,
      },
      {
        label: 'ארבע תושבות שקועות',
        code: `for(const x of [-W/2+9,W/2-9])
 for(const y of [-D/2+9,D/2-9]){
   add(sculta("pipe(4.1,1.7,8,segs=64)"),[x,y,wall+3.5])
   probe("boss",[x,y,-2],[x,y,H+2],wall)
 }`,
      },
      {
        label: 'שני מערכי חריצים',
        code: `const vent=sculta("box(3,10,"+(H-11)+") | bevel(horizontal,1.25,5)")
for(const y of [-D/2,D/2])
 for(let i=-5;i<=5;i++)cut(vent,[i*4.9,y,H/2+1])
detail("vent",0,18,2.1,0,0.08)`,
      },
    ],
  },
  {
    title: 'Sculta · בורג אחיזה מחורץ',
    operations: [
      {
        label: 'ראש אחיזה',
        code: `const R=param("gripRadius",15,13,20,0.5)
const H=param("gripHeight",9,8,15,0.5)
add(sculta("cyl("+R+","+H+",segs=96) | bevel(top_rim,1,4)"),[0,0,H/2])`,
      },
      {
        label: 'חריצי אחיזה רדיאליים',
        code: `const N=param("grooves",32,20,40,1)
ring(N,a=>cut(cylinder(1.1,H+3,1.1,24),[(R+0.45)*cos(a),(R+0.45)*sin(a),H/2]))`,
      },
      {
        label: 'תבריג חיצוני לנסיון',
        code: `const pitch=param("pitch",2,1.8,3,0.1)
const turns=param("turns",8,5,12,1)
add(sculta("thread(5,5.8,"+pitch+","+turns+")"),[0,0,H-0.5])
detail("thread",24,16,2.3,0,-0.18)`,
      },
    ],
  },
  {
    title: 'Sculta · אגרטל אר דקו',
    operations: [
      {
        label: 'בסיס אובלי ועשרים צלעות מניפה',
        code: `const W=param("bodyWidth",76,72,82,1);
const D=param("bodyDepth",44,42,48,1);
const flute=param("fluteDepth",2.05,1.6,2.25,0.05);
const bore=param("neckBore",19,17,20,0.5)/2;
const tiers=param("neckRings",6,5,7,1);
const sx=W/76, sy=D/44;
const ovalPoint=(b,x,y,q)=>{
  const a=b-0.055*sin(2*b), u=sin(a),v=cos(a);
  return [x*u*(1+q*v*v),-y*v*(1+q*u*u)];
};
const exterior=[
 [0,28.7,17.7],[0.22,29.08,18.08],[0.52,29.43,18.43],[0.95,29.6,18.6],
 [2.05,29.6,18.6],[2.45,29.48,18.48],[2.85,29.15,18.15],[3.15,28.65,17.65],
 [3.42,27.65,16.65],[3.68,27.38,16.38],[4.03,27.38,16.38],
 [4.23,27.55,16.55],[4.52,27.65,16.65],[4.85,27.52,16.52],
 [5.15,27.15,16.32],[5.43,26.15,16.05],[5.72,25.6,15.85],
 [8.13,25.6,15.85],[8.38,26.12,16.12],[8.65,26.58,16.46],
 [8.98,26.7,16.58],[9.3,26.52,16.46],[9.55,26.08,16.18],
 [9.85,25.05,15.55],[10.2,24.45,15.1],
 [11.1,24.64,15.2,0.15,0.35,0.08],
 [12.6,25.1,15.5,0.36,0.85,0.14],
 [15,26,16,0.46,1.15,0.22],
 [20,27.85,16.92,0.59,1.45,0.4],
 [29,31.27,18.65,0.76,1.7,1.45],
 [38,34.45,20.23,0.91,2.3,2.7],
 [42,35.72,20.9,0.96,2.75,3.35],
 [46,36.77,21.4,1,3.2,4],
 [49,37.4,21.73,1,3.85,4.45],
 [51,37.73,21.88,1,4.25,4.7],
 [53.5,37.96,21.98,1,4.45,4.95],
 [54.65,38,22,1,4.5,5],
 [55.8,37.84,21.92,1,4.5,5],
 [56.65,37.37,21.7,0.91,4.5,5],
 [57.35,36.45,21.27,0.81,4.35,5],
 [57.95,35.15,20.58,0.67,3.65,4.95],
 [58.65,33.12,19.7,0.35,2.1,4.9],
 [59.1,32.42,19.36,0.16,1.26,4.8],
 [59.58,32.2,19.23,0.13,1.1,4.72],
 [60.25,32.18,19.22,0.12,1.06,4.6],
 [60.54,32.38,19.41,0.12,1.05,4.55],
 [60.87,32.62,19.63,0.12,1.03,4.5],
 [61.25,32.66,19.67,0.12,1,4.45],
 [61.61,32.48,19.5,0.11,0.96,4.4],
 [61.94,32.06,19.18,0.1,0.88,4.35],
 [62.32,31.25,18.86,0.08,0.7,4.2],
 [63.05,28.62,17.92,0.04,0.35,3.95,0.11],
 [63.62,26.94,17.31,0.02,0.18,3.7,0.1],
 [64.15,26.28,17.04,0,0.1,3.48,0.095],
 [64.65,26.16,16.98,0,0.08,3.36,0.095],
 [65.55,26.16,16.98,0,0.06,3.2,0.095],
 [65.85,26.39,17.19,0,0.05,3.15,0.095],
 [66.23,26.52,17.31,0,0.04,3.08,0.095],
 [66.62,26.38,17.18,0,0.03,3,0.095],
 [66.98,25.95,16.94,0,0,2.91,0.09],
 [67.4,24.96,16.58,0,0,2.76,0.085],
 [68.28,21.85,15.45,0,0,2.4,0.07],
 [68.85,20.28,14.94,0,0,2.15,0.06],
 [69.4,19.62,14.73,0,0,1.93,0.055],
 [70,19.43,14.66,0,0,1.72,0.05],
 [70.7,19.22,14.59,0,0,1.48,0.045],
 [71.35,18.54,14.43,0,0,1.2,0.035],
 [72.05,17.04,14.17,0,0,0.89,0.025],
 [72.65,15.45,13.86,0,0,0.56,0.015],
 [73.25,13.96,13.44,0,0,0.25,0.006],
 [73.72,13.25,13.17,0,0,0.08,0.002],
 [74.1,12.95,12.95,0,0,0,0]
];
const outerRows=exterior.map(([z,x,y,g=0,wave=0,lift=0,q=0.12])=>ring(280,b=>{
  const fade=z<68?1:max(0,(74.1-z)/6.1);
  const p=ovalPoint(b,x*(1+(sx-1)*fade),y*(1+(sy-1)*fade),q);
  const f=(1-cos(20*b))/2;
  const groove=0.42*f+0.58*pow(f,4);
  const arch=0.64*f+0.36*pow(f,3);
  const k=1-flute*g*groove/hypot(p[0],p[1]);
  return [p[0]*k,p[1]*k,z+lift*pow(cos(b),2)-wave*arch];
}));
add({shape:"rings",rows:outerRows});`,
      },
      {
        label: 'שורת פנינים סביב הבסיס',
        code: `const pearlPath=b=>ovalPoint(b,25.6*sx,15.85*sy,0.12);
const pearlSteps=720;
const pearlSamples=[];
const distances=[0];
for(let j=0;j<=pearlSteps;j++){
  const p=pearlPath(TAU*j/pearlSteps);
  pearlSamples.push(p);
  if(j>0){
    const v=pearlSamples[j-1];
    distances.push(distances[j-1]+hypot(p[0]-v[0],p[1]-v[1]));
  }
}
const circumference=distances[pearlSteps];
const pearlCount=4*round(circumference/9.6);
const pearl=skin((t,a)=>{
  const lat=(t-0.5)*PI*0.97;
  return [1.035*cos(lat)*cos(a),1.035*cos(lat)*sin(a),1.04*sin(lat)];
},8,16);
for(let j=0;j<pearlCount;j++){
  const s=circumference*j/pearlCount;
  let n=1;
  while(n<pearlSteps && distances[n]<s)n++;
  const t=(s-distances[n-1])/(distances[n]-distances[n-1]);
  const b=TAU*(n-1+t)/pearlSteps;
  const p=pearlPath(b);
  add(pearl,[p[0],p[1],6.925]);
}`,
      },
      {
        label: 'טבעות הצוואר והשפה המעוגלת',
        code: `const neckProfile=[[13.39,73.94],[13.91,74.2],[14.31,74.55],[14.47,74.96],[14.39,75.35],[14.06,75.7],[13.36,75.98],[12.74,76.16]];
const pitch=10.2/tiers;
const tubeR=0.55*pitch;
const collarCenters=Array.from({length:tiers},(_,i)=>[13.18-0.78*i/(tiers-1),76.5+pitch*(i+0.5)]);
const junctions=[];
for(let i=0;i<tiers-1;i++){
  const a=collarCenters[i],b=collarCenters[i+1],dr=b[0]-a[0],dz=b[1]-a[1];
  const d=hypot(dr,dz),h=sqrt(tubeR*tubeR-d*d/4);
  junctions.push([(a[0]+b[0])/2+dz*h/d,(a[1]+b[1])/2-dr*h/d]);
}
for(let i=0;i<tiers;i++){
  const c=collarCenters[i];
  const start=i===0?-PI/2:atan2(junctions[i-1][1]-c[1],junctions[i-1][0]-c[0]);
  const end=i===tiers-1?PI/2:atan2(junctions[i][1]-c[1],junctions[i][0]-c[0]);
  for(let j=i===0?0:1;j<=8;j++){
    const a=mix(start,end,j/8);
    neckProfile.push([c[0]+tubeR*cos(a),c[1]+tubeR*sin(a)]);
  }
}
neckProfile.push([12.25,87.08],[12.1,87.45],[12.05,87.9],[12.05,90.2],[12.13,90.65],[12.37,91.02],[12.88,91.38],[13.33,91.8],[13.61,92.28],[13.72,92.84],[13.7,93.43],[13.56,93.94],[13.27,94.39],[12.89,94.72],[12.47,94.93],[12.08,95]);
const neckPipe='revolve(['+neckProfile.map(p=>'('+p[0].toFixed(5)+','+p[1].toFixed(5)+')').join(',')+'],segs=96)';
add(sculta(neckPipe));`,
      },
      {
        label: 'חלל פנימי ובדיקות עובי',
        code: `const cavity=[
 [4.4,17.8*sx,8.55*sy,0,0.105],
 [4.56,18.65*sx,9.35*sy,0,0.105],
 [4.98,19.41*sx,10.05*sy,0,0.11],
 [5.65,19.91*sx,10.56*sy,0,0.115],
 [6.55,20.1*sx,10.78*sy,0,0.12],
 [9.5,20.1*sx,10.8*sy,0,0.12],
 [10.8,24.64*sx-4.35,15.25*sy-4.2,0.08,0.12],
 [15,26*sx-4.35,16*sy-4.2,0.22,0.12],
 [20,27.85*sx-4.35,16.92*sy-4.2,0.4,0.12],
 [29,31.27*sx-4.35,18.65*sy-4.2,1.45,0.12],
 [38,34.45*sx-4.35,20.23*sy-4.2,2.7,0.12],
 [42,35.72*sx-4.35,20.9*sy-4.2,3.35,0.12],
 [46,36.77*sx-4.35,21.4*sy-4.2,4,0.12],
 [48.8,37.35*sx-4.35,21.68*sy-4.2,4.4,0.12],
 [50.2,37.52*sx-4.35,21.75*sy-4.2,4.6,0.12],
 [51.6,32.89*sx,17.36*sy,4.72,0.12],
 [52.9,32.13*sx,16.96*sy,4.75,0.12],
 [54,30.98*sx,16.51*sy,4.73,0.12],
 [55.75,28.96*sx,15.76*sy,4.59,0.115],
 [57.5,28.28*sx,15.31*sy,4.35,0.11],
 [59,27.06*sx,14.93*sy,4.02,0.105],
 [60,25.56*sx,14.45*sy,3.75,0.095],
 [61.5,23.64*sx,13.69*sy,3.45,0.09],
 [63,22.36*sx,13.07*sy,3.14,0.08],
 [64,21.15*sx,12.63*sy,2.85,0.07],
 [65,19.22*sx,12.16*sy,2.57,0.06],
 [66,17.3*sx,11.79*sy,2.28,0.05],
 [67,16.05+(sx-1)*13,11.48+(sy-1)*9,1.96,0.04],
 [68,15.16+(sx-1)*10,11.24+(sy-1)*7,1.61,0.03],
 [69,14.11+(sx-1)*7,10.98+(sy-1)*5,1.25,0.02],
 [70,12.85+(sx-1)*4,10.7+(sy-1)*3,0.85,0.015],
 [71,bore+2.05,bore+0.92,0.52,0.008],
 [72,bore+1.1,bore+0.55,0.3,0.004],
 [73.2,bore+0.38,bore+0.24,0.12,0],
 [74.5,bore,bore,0,0],
 [93.68,bore,bore,0,0],
 [94.02,bore+0.045,bore+0.045,0,0],
 [94.38,bore+0.19,bore+0.19,0,0],
 [94.68,bore+0.43,bore+0.43,0,0],
 [94.9,bore+0.76,bore+0.76,0,0],
 [95.06,bore+1.16,bore+1.16,0,0],
 [97,bore+1.16,bore+1.16,0,0]
];
const innerRows=cavity.map(([z,x,y,lift,q])=>ring(120,b=>{
  const p=ovalPoint(b,x,y,q);
  return [p[0],p[1],z+lift*pow(cos(b),2)];
}));
cut({shape:"rings",rows:innerRows});
probe("Flat floor beneath open mouth",[0,0,-3],[0,0,99],4.4,0.08);
probe("Clear neck and continuous cavity",[bore-0.7,0,-3],[bore-0.7,0,99],4.4,0.1);
probe("Opposing neck walls",[-48,0,89],[48,0,89],2*(12.05-bore),0.1);
probe("Opposing fan panel walls",[-48,0.12,34.7],[48,0.12,34.7],8.7,0.15);
detail("Scalloped shoulders and turned collar",28,19,2.15,0,-0.24);
detail("Pearl frieze and stepped foot",-22,12,2.6,0,0.33);`,
      },
    ],
  },
  {
    title: 'Sculta · ידית קשת עם חריצים',
    operations: [
      {
        label: 'רגליות מעוגלות',
        code: `const pitch=param("holePitch",96,80,160,1)
const rise=param("archHeight",31,26,38,1)
const r=param("gripRadius",5.5,5,6,0.25)
const hole=param("holeDiameter",4.4,3.4,5,0.1)
const a=pitch/2-13
const pad=sculta("box(31,19,5) | bevel(vertical,6,8)")
for(const side of [-1,1])add(pad,[side*(a+5),0,2.5])`,
      },
      {
        label: 'עקומת בזייה ושני חריצי אחיזה',
        code: `const h=3+4*(rise-3)/3
const path="bezier([("+(-a)+",0,3),("+(-a)+",0,"+h+"),("+a+",0,"+h+"),("+a+",0,3)],segs=64)"
add(sculta("tube("+path+",r="+r+")"))
const flute=sculta("tube("+path+",r=1.1)")
for(const side of [-1,1])cut(flute,[0,side*(r+0.22),0])`,
      },
      {
        label: 'שיקוע ראשי הברגים ובדיקת פתחים',
        code: `for(const side of [-1,1]){
  const x=side*pitch/2
  cut(cylinder(hole/2,9),[x,0,2.5])
  cut(cylinder(hole/2,3,hole/2+3),[x,0,4.5])
  probe("bore "+x,[x,0,-1],[x,0,48],0)
}
probe("grip",[0,-14,rise],[0,14,rise],2*(r+0.22-1.1),0.15)
detail("seat",30,60,3,-0.32,0.1)`,
      },
    ],
  },
]
