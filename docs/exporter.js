function M({pos:e,faces:t,size:o}){let l=new Uint32Array(e.buffer,e.byteOffset,e.length),n=new Uint32Array(2**Math.ceil(Math.log2(t.length*2))),s=n.length-1,a=0;for(let r=0;r<t.length;r++){let i=r*3,d=e[i]===0?0:l[i],h=e[i+1]===0?0:l[i+1],f=e[i+2]===0?0:l[i+2],m=Math.imul(d,2376512323)^Math.imul(h,3625334849)^Math.imul(f,3407524639),c=(m^m>>>16)&s;for(let T=0;;T++){let g=n[c]-1;if(g<0){t[r]=a,e[a*3]=e[i],e[a*3+1]=e[i+1],e[a*3+2]=e[i+2],n[c]=++a;break}let I=3*g;if(e[i]===e[I]&&e[i+1]===e[I+1]&&e[i+2]===e[I+2]){t[r]=g;break}if(T>=128)throw Error("\u05E1\u05D9\u05D3\u05D5\u05E8 \u05D4\u05E7\u05D5\u05D3\u05E7\u05D5\u05D3\u05D9\u05DD \u05D1\u05E7\u05D5\u05D1\u05E5 STL \u05DE\u05D5\u05E8\u05DB\u05D1 \u05DE\u05D3\u05D9");c=c+1&s}}return{pos:e.subarray(0,a*3),faces:t,size:o}}function A(e){let{pos:t,faces:o,size:l}=e;return t.length===o.length*3&&o.every((n,s)=>n===s)?M({pos:t.slice(),faces:o.slice(),size:l}):e}var E=(e,t=30)=>["\u05E7\u05D5\u05D8\u05E8 \u05D7\u05D9\u05E6\u05D5\u05E0\u05D9",t,256,e,"mm"],u=(e,t=5)=>["\u05D2\u05D5\u05D1\u05D4",t,256,e,"mm"],_=e=>["\u05D6\u05D5\u05D5\u05D9\u05EA \u05E4\u05D9\u05EA\u05D5\u05DC",-150,150,e,"\xB0"],w=e=>["\u05DE\u05E1\u05E4\u05E8 \u05E6\u05DC\u05E2\u05D5\u05EA",6,36,e,""];var U=[{id:"vase",name:"\u05D0\u05D2\u05E8\u05D8\u05DC \u05E1\u05E4\u05D9\u05E8\u05DC\u05D9",category:"\u05D1\u05D9\u05EA",color:0,match:/אגרטל|ואזה|(?:^|\s)כד(?:\s|$)|vase/i,params:{h:u(148,80),d:E(106,54),twist:_(82),ribs:w(20)}},{id:"gear",name:"\u05D2\u05DC\u05D2\u05DC \u05E9\u05D9\u05E0\u05D9\u05D9\u05DD",category:"\u05DE\u05DB\u05E0\u05D9\u05E7\u05D4",color:3,match:/שינ[יי]*ם|gear|גלגל/i,params:{d:E(70,26),h:u(14,3),hole:["\u05E7\u05D5\u05D8\u05E8 \u05D7\u05D5\u05E8",3,50,16,"mm"],teeth:["\u05DE\u05E1\u05E4\u05E8 \u05E9\u05D9\u05E0\u05D9\u05D9\u05DD",8,36,16,""]}},{id:"pot",name:"\u05E2\u05E6\u05D9\u05E5 \u05DE\u05D7\u05D5\u05E8\u05E5",category:"\u05D2\u05D9\u05E0\u05D4",color:5,match:/עציץ|שתיל|צמח|planter|pot/i,params:{h:u(86,30),d:E(108,35),ribs:w(26),twist:_(0)}},{id:"pawn",name:"\u05D7\u05D9\u05D9\u05DC \u05E9\u05D7\u05DE\u05D8",category:"\u05DE\u05E9\u05D7\u05E7\u05D9\u05DD",color:1,match:/שחמט|חייל|בובה|pawn|chess|figurine/i,params:{h:u(68,30),d:E(38,20)}},{id:"adapter",name:"\u05DE\u05EA\u05D0\u05DD \u05E6\u05D9\u05E0\u05D5\u05E8",category:"\u05DE\u05DB\u05E0\u05D9\u05E7\u05D4",color:4,match:/צינור|מתאם|pipe|adapter|tube/i,params:{d:E(54,18),h:u(62,25),neck:["\u05E7\u05D5\u05D8\u05E8 \u05E2\u05DC\u05D9\u05D5\u05DF",12,156,34,"mm"],wall:["\u05E2\u05D5\u05D1\u05D9 \u05D3\u05D5\u05E4\u05DF",1,5,3,"mm"]}},{id:"dish",name:"\u05E7\u05E2\u05E8\u05EA \u05E4\u05E8\u05D7",category:"\u05D1\u05D9\u05EA",color:6,match:/קער|צלחת|bowl|dish/i,params:{d:E(130,45),h:u(54,20),ribs:w(10),twist:_(26)}},{id:"test",name:"\u05D3\u05D9\u05E1\u05E7 \u05D1\u05D3\u05D9\u05E7\u05D4",category:"\u05D1\u05D3\u05D9\u05E7\u05D4",color:0,match:/דיסק|טבעת|שייבה|\b(?:test|washer|ring)\b/i,params:{d:E(20,8),h:["\u05D2\u05D5\u05D1\u05D4",1,50,3,"mm"],hole:["\u05E7\u05D5\u05D8\u05E8 \u05D7\u05D5\u05E8",2,70,5,"mm"]}},{id:"cap",name:"\u05DB\u05D9\u05E1\u05D5\u05D9 \u05E2\u05D2\u05D5\u05DC",category:"\u05E8\u05DB\u05D1",color:2,match:/מכסה|כיסוי|פקק|cap|cover/i,params:{d:E(32,14),h:u(12,4),wall:["\u05E2\u05D5\u05D1\u05D9 \u05D3\u05D5\u05E4\u05DF",1,5,2,"mm"]}},{id:"cube",name:"\u05E7\u05D5\u05D1\u05D9\u05D9\u05EA \u05DB\u05D9\u05D5\u05DC",category:"\u05D1\u05D3\u05D9\u05E7\u05D4",color:5,match:/קובי|מלבן|תיבה|cube|box/i,params:{w:["\u05E8\u05D5\u05D7\u05D1",2,256,20,"mm"],l:["\u05D0\u05D5\u05E8\u05DA",2,256,20,"mm"],h:u(20,2)}}];var j=2*Math.PI;function O(e,t,o,l){let n=e[o]-e[t],s=e[o+1]-e[t+1],a=e[o+2]-e[t+2],r=e[l]-e[t],i=e[l+1]-e[t+1],d=e[l+2]-e[t+2],h=s*d-a*i,f=a*r-n*d,m=n*i-s*r,c=Math.sqrt(h*h+f*f+m*m)||1;return[h/c,f/c,m/c]}var y=e=>{if(!Number.isFinite(e))throw Error("Invalid coordinate");return Number(e.toPrecision(9))},p=e=>{let t=String(y(e)).toUpperCase();return t.includes(".")?t:t.includes("E")?t.replace("E",".E"):t+"."};function*b(e,t){let o="";for(let l=0;l<e.length;l++)o+=(l?",":"")+"#"+(t+e[l]),o.length>15e3&&(yield o,o="");yield o}function D({pos:e,faces:t}){let o=e.length/3,l=new Set;for(let r=0;r<t.length;r++){let i=t[r],d=t[r%3===2?r-2:r+1],h=i*o+d;if(i===d||i>=o||d>=o||l.has(h))throw Error("\u05E8\u05E9\u05EA \u05E4\u05D2\u05D5\u05DE\u05D4 \u05D0\u05D5 \u05DB\u05D9\u05D5\u05D5\u05DF \u05E4\u05D0\u05D5\u05EA \u05DC\u05D0 \u05D0\u05D7\u05D9\u05D3. \u05E0\u05E1\u05D5 OpenSCAD.");l.add(h)}for(let r of l)if(!l.has(r%o*o+Math.floor(r/o)))throw Error("\u05D9\u05E9 \u05E7\u05E6\u05D5\u05D5\u05EA \u05E4\u05EA\u05D5\u05D7\u05D9\u05DD \u05D1\u05E8\u05E9\u05EA. \u05E0\u05E1\u05D5 OpenSCAD.");let n=Int32Array.from({length:e.length/3},(r,i)=>i);function s(r){for(;n[r]!==r;)n[r]=n[n[r]],r=n[r];return r}for(let r=0;r<t.length;r+=3){let i=s(t[r]);n[s(t[r+1])]=i,n[s(t[r+2])]=i}let a=new Map;for(let r=0;r<t.length;r+=3){let i=s(t[r]);a.has(i)||a.set(i,[]),a.get(i).push(r)}return[...a.values()]}function*S(e){yield`// Partloom | millimetres | editable assembly scale and part modules
scale_xyz = [1,1,1];
`;for(let t=0;t<e.length;t++){let{pos:o,faces:l}=e[t];yield"module part_"+(t+1)+`() {
polyhedron(points=[
`;let n="";for(let s=0;s<o.length;s+=3)n+=(s?",":"")+"["+y(o[s])+","+y(o[s+1])+","+y(o[s+2])+`]
`,n.length>32e3&&(yield n,n="");yield n+`],faces=[
`,n="";for(let s=0;s<l.length;s+=3)n+=(s?",":"")+"["+l[s]+","+l[s+2]+","+l[s+1]+`]
`,n.length>32e3&&(yield n,n="");yield n+`],convexity=20);
}
`}yield`scale(scale_xyz) {
`+e.map((t,o)=>"  part_"+(o+1)+"();").join(`
`)+`
}
`}function*C(e){yield`ISO-10303-21;
HEADER;
FILE_DESCRIPTION(('Partloom faceted solids, millimetres'),'2;1');
FILE_NAME('Partloom.step','${new Date().toISOString().slice(0,19)}',('Partloom'),('Partloom'),'Partloom','Partloom','');
FILE_SCHEMA(('AUTOMOTIVE_DESIGN'));
ENDSEC;
DATA;
#1=APPLICATION_CONTEXT('automotive design');
#2=APPLICATION_PROTOCOL_DEFINITION('international standard','automotive_design',2000,#1);
#3=PRODUCT_CONTEXT('',#1,'mechanical');
#4=PRODUCT('Partloom','Partloom','',(#3));
#5=PRODUCT_DEFINITION_FORMATION('','',#4);
#6=PRODUCT_DEFINITION_CONTEXT('part definition',#1,'design');
#7=PRODUCT_DEFINITION('design','',#5,#6);
#8=PRODUCT_DEFINITION_SHAPE('','',#7);
#9=(LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.));
#10=(NAMED_UNIT(*) PLANE_ANGLE_UNIT() SI_UNIT($,.RADIAN.));
#11=(NAMED_UNIT(*) SI_UNIT($,.STERADIAN.) SOLID_ANGLE_UNIT());
#12=UNCERTAINTY_MEASURE_WITH_UNIT(LENGTH_MEASURE(1.E-7),#9,'distance_accuracy_value','');
#13=(GEOMETRIC_REPRESENTATION_CONTEXT(3) GLOBAL_UNCERTAINTY_ASSIGNED_CONTEXT((#12)) GLOBAL_UNIT_ASSIGNED_CONTEXT((#9,#10,#11)) REPRESENTATION_CONTEXT('','3D'));
#14=SHAPE_DEFINITION_REPRESENTATION(#8,#15);
`;let t=16,o=[];for(let l of e){let{pos:n,faces:s}=l,a=t,r="";for(let i=0;i<n.length;i+=3)r+="#"+t+++"=CARTESIAN_POINT('',("+p(n[i])+","+p(n[i+1])+","+p(n[i+2])+`));
`,r.length>32e3&&(yield r,r="");yield r,r="";for(let i of D(l)){let d=[];for(let h of i){let f=s[h],m=s[h+1],c=s[h+2];if(f===m||m===c||c===f)throw Error("Degenerate STEP face");r+="#"+t+"=POLY_LOOP('',(#"+(a+f)+",#"+(a+m)+",#"+(a+c)+`));
`,r+="#"+(t+1)+"=FACE_OUTER_BOUND('',#"+t+`,.T.);
`;let T=O(n,f*3,m*3,c*3),g=[0,1,2].map(N=>n[m*3+N]-n[f*3+N]),I=Math.hypot(...g);if(!I||Math.hypot(...T)<.5)throw Error("Degenerate STEP surface");r+="#"+(t+2)+"=DIRECTION('',("+T.map(p).join(",")+`));
`,r+="#"+(t+3)+"=DIRECTION('',("+g.map(N=>p(N/I)).join(",")+`));
`,r+="#"+(t+4)+"=AXIS2_PLACEMENT_3D('',#"+(a+f)+",#"+(t+2)+",#"+(t+3)+`);
`,r+="#"+(t+5)+"=PLANE('',#"+(t+4)+`);
`,r+="#"+(t+6)+"=FACE_SURFACE('',(#"+(t+1)+"),#"+(t+5)+`,.T.);
`,d.push(t+6),t+=7,r.length>32e3&&(yield r,r="")}yield r+"#"+t+"=CLOSED_SHELL('',(",r="",yield*b(d,0),yield`));
#`+(t+1)+"=FACETED_BREP('Part "+(o.length+1)+"',#"+t+`);
`,o.push(t+1),t+=2}}yield"#15=FACETED_BREP_SHAPE_REPRESENTATION('',(",yield*b(o,0),yield`),#13);
ENDSEC;
END-ISO-10303-21;
`}function P(e,t){let o=e.map(A);if(!o.length||o.some(l=>!l.faces.length))throw Error("Missing geometry");return new Blob([...t==="step"?C(o):S(o)],{type:t==="step"?"application/step":"text/plain"})}self.onmessage=({data:e})=>{try{self.postMessage({file:P(e.meshes,e.format)})}catch(t){self.postMessage({error:t.message})}};
