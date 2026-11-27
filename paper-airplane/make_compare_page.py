"""Builds tutorial/flap-check.html: the builder's flap (as read from photos) vs the intended flap."""
s = open('tutorial/index.html').read()
css = s[s.index('<style>'):s.index('</style>') + 8]
eng = s[s.index('/* ---------- fold animations'):s.index('const ANIMS = [')]
mk = s[s.index('function makeAnim(i){'):s.index('ANIMS.forEach((_,i)=>makeAnim(i));')]

YOURS, IDEAL = -60, 10
LBL = """
  o.push({pts:[[60,-14,4]],kind:'label',text:'spine (thick front edge)',small:true});
  o.push({pts:[[30,96,0]],kind:'label',text:'half-flap',small:true});
  o.push({pts:[[40,30,22]],kind:'label',text:'clip end = left wing',small:true});
  o.push({pts:[[250,-14,80]],kind:'label',text:'fin',small:true});"""
def view(az, el, tab, extra="", nofin=False):
    base = f"plane({{fin:90,tab:{tab},clip:0}})"
    if nofin:  # side views: drop the fin so the wing profile fills the frame
        base += ".filter(P=>!P.pts.some(p=>p[2]>6))"
    return f"{{ az:{az}, el:{el}, dur:3, build:t=>{{ const o={base};{extra} return o; }} }}"
three_q = lambda tab: view(2.55, 0.3, tab, LBL)
side = lambda tab, txt: view(1.5708, 0.05, tab,
    f" o.push({{pts:[[0,38,24]],kind:'label',text:'{txt}'}}); o.push({{pts:[[0,4,16]],kind:'label',text:'nose →',small:true}});", nofin=True)
fix = """{ az:1.5708, el:0.05, dur:6, build:t=>{ const a=seg(t,0.1,0.45), b=seg(t,0.55,0.85);
   const tab = -60*(1-a) + 10*b; const o=plane({fin:90,tab,clip:0}).filter(P=>!P.pts.some(p=>p[2]>6));
   o.push({pts:[[0,38,24]],kind:'label',text: (t<0.5?'1. flatten it':'2. lift ~1/8 in')});
   o.push({pts:[[0,4,16]],kind:'label',text:'nose →',small:true}); return o; }}"""
anims = [three_q(YOURS), three_q(IDEAL), side(YOURS, 'bent down ~60°'), side(IDEAL, 'up 10° (≈⅛ in)'), fix]

def fig(i, cap):
    return f'''<div class="fig"><div class="small"><b>{cap}</b></div><canvas class="anim" id="anim{i}" role="img" aria-label="{cap}"></canvas>
  <div class="diag" id="diag{i}" hidden></div><div class="figbar"><button type="button" id="ap{i}" hidden>-</button><button type="button" id="ar{i}" hidden>-</button><button type="button" id="ad{i}" hidden>-</button></div></div>'''

page = f'''<title>Flap Check</title>
<meta name="claude:viewport-fit-sides" content="cover">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,500;12..96,700;12..96,800&family=IBM+Plex+Sans:wght@400;500;600&family=IBM+Plex+Mono:wght@400;500&display=swap">
{css}
<style>.cmp{{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:20px}} @media (max-width:640px){{.cmp{{grid-template-columns:minmax(0,1fr)}}}} .tag{{font-family:var(--f-mono);font-size:.78rem;letter-spacing:.06em;text-transform:uppercase}} .tag.y{{color:var(--bad)}} .tag.i{{color:var(--good)}}</style>
<div class="wrap">
  <header class="hero">
    <div class="eyebrow">Crooked Flag · flap check</div>
    <h1>Your flap vs. the ideal</h1>
    <p class="lede">The half-flap is the strip along the back edge, on the paper-clip half of the wing. In your table photo it looks bent down steeply. It should tilt up just a little.</p>
  </header>
  <section class="card" aria-labelledby="w-h">
    <h2 id="w-h">Seen from behind, low</h2>
    <div class="cmp">
      <div style="display:grid;gap:8px;min-width:0"><span class="tag y">Yours, as I read your photos</span>{fig(0, "Flap bent down about 60°")}</div>
      <div style="display:grid;gap:8px;min-width:0"><span class="tag i">Ideal</span>{fig(1, "Flap tilted up about 10°")}</div>
    </div>
  </section>
  <section class="card" aria-labelledby="s-h">
    <h2 id="s-h">Seen from the clip end, at table height</h2>
    <p>This is the easiest way to check yours: put your eye level with the table and look at the plane from the paper-clip end. The nose is on the right. (The fin is left out of these side views so the wing edge is easy to see.)</p>
    <div class="cmp">
      <div style="display:grid;gap:8px;min-width:0"><span class="tag y">Yours</span>{fig(2, "Side view: flap hangs down")}</div>
      <div style="display:grid;gap:8px;min-width:0"><span class="tag i">Ideal</span>{fig(3, "Side view: flap barely raised")}</div>
    </div>
  </section>
  <section class="card" aria-labelledby="f-h">
    <h2 id="f-h">The fix</h2>
    <div class="cmp">
      <div style="display:grid;gap:10px;min-width:0"><p>1. Press the flap flat, back in line with the wing.</p><p>2. Lift only its back edge about ⅛ in, a pencil's thickness, above the wing. That is the whole bend.</p><p>3. Leave the other half of the back edge (the fin half) flat.</p><p class="small">The angles in your plane are my estimate from the photos, so if yours looks different from the left-hand pictures, match it to the right-hand ones anyway.</p></div>
      {fig(4, "Flatten, then lift slightly")}
    </div>
  </section>
</div>
<script>
(function(){{
const css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
{eng}
const ANIMS = [
{",\n".join(anims)}
];
{mk}
ANIMS.forEach((_,i)=>makeAnim(i));
}})();
</script>
'''
open('tutorial/flap-check.html', 'w').write(page)
print(len(page))
