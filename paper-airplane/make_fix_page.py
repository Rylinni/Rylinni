"""Builds tutorial/fix-my-build.html: a fix-it guide for a plane whose fin was creased on the
straight template line. Reuses the stylesheet and fold-animation engine from index.html."""
import re
s = open('tutorial/index.html').read()
css = s[s.index('<style>'):s.index('</style>') + 8]
eng = s[s.index('/* ---------- fold animations'):s.index('const ANIMS = [')]
mk = s[s.index('function makeAnim(i){'):s.index('ANIMS.forEach((_,i)=>makeAnim(i));')]
# plane(): make the crease slant a parameter (0 = the straight crease you already made)
p0 = eng.index('function plane('); p1 = eng.index('\n}\n', p0) + 3
body = eng[p0:p1].replace('function plane({fin=0, tab=0, clip=null}={}){', 'function plane({fin=0, tab=0, clip=null, sl=SL, oldCrease=false}={}){')
body = re.sub(r'\bSL\b(?!\s*=)', 'sl', body).replace('sl=sl', 'sl=SL')
body = body.replace("    out.push(...box(0,279,0,20,-S,0,'roll').slice(1)); return out; }",
  "    out.push(...box(0,279,0,20,-S,0,'roll').slice(1));\n    if(oldCrease) out.push({pts:[[209,0,0.3],[209,76,0.3]],kind:'oldcrease'});\n    return out; }")
eng = eng[:p0] + body + eng[p1:]
mk = mk.replace("const OVER=['line','pencil','dot','ghost','clip','ghostpoly','arc','label'];",
                "const OVER=['line','pencil','dot','ghost','clip','ghostpoly','arc','label','oldcrease'];")
mk = mk.replace("      else if(P.kind==='label'){",
  "      else if(P.kind==='oldcrease'){ const a=S(P.v[0]), b=S(P.v[1]); g.beginPath(); g.moveTo(a[0],a[1]); g.lineTo(b[0],b[1]); g.strokeStyle=C.ink2; g.lineWidth=1.6; g.stroke(); }\n      else if(P.kind==='label'){")

steps = [
 ("Unfold the fin flat",
  "Fold the fin back down so the whole strip lies flat, printed side up, spine underneath. Smooth the old crease flat with your thumb. You will make a new crease in the next step, so a faint line left from the old one is fine.",
  """{ az:2.45, el:0.62, dur:4, build:t=>plane({fin:90*(1-seg(t,0.15,0.7)), sl:0}) }"""),
 ("Mark the new back point",
  "Find where the old crease meets the <b>back</b> edge of the wing (the edge with the half-flap strip). Measure <span class=\"dim\">½ in</span> from there toward the <b>right</b> tip (the fin end) and make a pencil dot on the back edge. Leave the front end of the old crease alone: the new crease starts at that same point on the spine.",
  """{ az:-0.15, el:1.25, dur:4, build:t=>{ const o=plane({oldCrease:true});
     if(seg(t,0.1,0.3)>0){ o.push({pts:[[209,-1,0.4]],kind:'dot'}); o.push({pts:[[209,-12,0]],kind:'label',text:'front point: keep',small:true}); }
     const m=seg(t,0.4,0.75); if(m>0){ o.push({pts:[[209,79,0.4],[209+SL*m,79,0.4]],kind:'arc'}); o.push({pts:[[209+SL*m,77,0.4]],kind:'dot'}); }
     if(m>=1) o.push({pts:[[209+SL+4,92,0]],kind:'label',text:'½ in toward the fin end',small:true});
     return o; }}"""),
 ("Crease the slanted line",
  "Lay a ruler from the front point to your new dot and crease hard along it with a fingernail, through all the layers of the spine. The grey line in the animation is your old crease. The new one starts at the same point and ends ½ in further out.",
  """{ az:-0.15, el:1.25, dur:4, build:t=>{ const o=plane({oldCrease:true}); const u=seg(t,0.15,0.75);
     o.push({pts:[[209,-1,0.4]],kind:'dot'}); o.push({pts:[[209+SL,77,0.4]],kind:'dot'});
     if(u>0){ o.push({pts:[[209,0,0.5],[209+SL*u,76*u,0.5]],kind:'line'}); if(u<1) o.push({pts:[[209+SL*u,76*u,0.6]],kind:'pencil'}); }
     return o; }}"""),
 ("Fold the fin back up on the new crease",
  "Fold the fin straight <b>up</b> along the new slanted crease and run a fingernail along it again. The back of the fin now sits ½ in further out than the front: that is the 10° splay, and the crease holds it. Pinch the front corner where the spine twists slightly. In your photo the fin was curling over: run it gently between thumb and finger until it is flat and stands straight up, because a curled fin acts like a rudder and tightens the turn.",
  """{ az:2.45, el:0.62, dur:5, build:t=>{ const o=plane({fin:90*seg(t,0.1,0.65)});
     o.push({pts:[[209,0,0],[209,76,0],[209,76,70],[209,0,70]],kind:'ghostpoly'});
     const g=seg(t,0.7,0.85); if(g>0){ const arc=[]; for(let k=0;k<=12;k++){const b=10*g*k/12*Math.PI/180; arc.push([209+76*Math.sin(b),76*Math.cos(b),0.5]);}
       o.push({pts:arc,kind:'arc'}); o.push({pts:[[209+SL+8,84,0]],kind:'label',text:'10°'}); }
     o.push({pts:[[209,-6,74]],kind:'label',text:'dashed: where your old fin stood',small:true}); return o; }}"""),
 ("Bend up the half-flap",
  "Your print already marks this: the shaded strip on the back edge, left half only. Crease along its dashed line and bend it <b>up</b> about 10°, a gentle lift.",
  """{ az:-0.95, el:0.32, dur:4, build:t=>plane({fin:90,tab:12*seg(t,0.2,0.7)}) }"""),
 ("Clip the far-left corner",
  "Slide the paper clip over the spine at the <b>left front</b> corner, the end opposite the fin, flush with the tip.",
  """{ az:-0.7, el:0.6, dur:4, build:t=>plane({fin:90,tab:12,clip:-70*(1-seg(t,0.1,0.65))}) }"""),
 ("Balance it from your real front edge",
  "Your rolls drifted about 3/16 in, so ignore the printed crosshair's front-to-back position. Measure from the plane's actual front edge (the rolled spine): balance it on a fingertip <span class=\"dim\">¾ in</span> behind that edge and <span class=\"dim\">4⅝ in</span> from the left tip. It should sit roughly level. Tips back: squeeze the spine tighter. Tips toward the fin: push the clip further onto the left corner.",
  """{ az:-0.6, el:0.35, dur:5, build:t=>{
   const cx=118.5, cy=19, e=Math.exp(-t*4.2), r=0.25*e*Math.sin(t*26), q=0.15*e*Math.cos(t*21);
   const R=p=>{let x=p[0]-cx,y=p[1]-cy,z=p[2]+4; let y1=y*Math.cos(q)-z*Math.sin(q), z1=y*Math.sin(q)+z*Math.cos(q);
     let x2=x*Math.cos(r)-z1*Math.sin(r), z2=x*Math.sin(r)+z1*Math.cos(r); return [x2+cx,y1+cy,z2-4];};
   const o=mapP(plane({fin:90,tab:12,clip:0}),R);
   o.push(...box(cx-7,cx+7,cy-7,cy+7,-90,-8.8-4,'finger')); o.push({pts:[[cx,cy,-8.6-4]],kind:'dot'}); return o; }}"""),
]
step_html = "\n".join(
 f'''<div class="step"><div class="txt"><div class="num">{i+1}</div><h3>{t}</h3><p>{d}</p></div>
  <div class="fig"><canvas class="anim" id="anim{i}" role="img" aria-label="Animation: {t}"></canvas>
  <div class="diag" id="diag{i}" hidden></div>
  <div class="figbar"><button type="button" id="ap{i}">Pause</button><button type="button" id="ar{i}">Replay</button><button type="button" id="ad{i}" hidden>-</button></div></div></div>'''
 for i, (t, d, _) in enumerate(steps))
anims = ",\n".join(a for *_, a in steps)

page = f'''<title>Crooked Flag Fix-Up</title>
<meta name="claude:viewport-fit-sides" content="cover">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,500;12..96,700;12..96,800&family=IBM+Plex+Sans:wght@400;500;600&family=IBM+Plex+Mono:wght@400;500&display=swap">
{css}
<div class="wrap">
  <header class="hero">
    <div class="eyebrow">Fix-up guide · for your build in progress</div>
    <h1>Fixing your fin</h1>
    <p class="lede">You have rolled the spine and folded the fin up on the template's straight line. That straight crease can't hold the 10° splay, so these steps re-crease it on a slant and then finish the plane.</p>
  </header>
  <section class="card" aria-labelledby="where-h">
    <h2 id="where-h">Where your plane is now</h2>
    <div class="grid2">
      <div class="feat"><span class="k">Spine</span><p>Rolled 7 times. The last crease landed about 3/16 in off its printed line. That is fine: in the simulation, an error that size changes the circle by about a foot and keeps the same steady spiral. Step 7 adjusts the balance check for it.</p></div>
      <div class="feat"><span class="k">Fin</span><p>Folded up on the straight printed line, 2¾ in from the right end, and curling over at the top. You will keep its front point and move only its back end ½ in further out.</p></div>
    </div>
  </section>
  <section class="card" aria-labelledby="steps-h">
    <h2 id="steps-h">Seven steps to finish</h2>
    <div class="steps">
{step_html}
    </div>
  </section>
  <section class="card" aria-labelledby="fly-h">
    <h2 id="fly-h">First flights</h2>
    <p>Push it forward level at a brisk walking pace (about 9 mph). It should glide about 20 ft, curving gently right. If it dives, bend the half-flap up a touch more. If it swoops up and stalls, flatten the flap a little. If it rolls left, the flap is too steep. If it corkscrews tightly right, check the clip and that the fin is flat and vertical.</p>
    <p class="small">The full guide, with the physics tests, is the main Crooked Flag page.</p>
  </section>
</div>
<script>
(function(){{
const css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
{eng}
const ANIMS = [
{anims}
];
{mk}
ANIMS.forEach((_,i)=>makeAnim(i));
}})();
</script>
'''
open('tutorial/fix-my-build.html', 'w').write(page)
print(len(page))
