'use strict';
// A tiny live map in your web browser (no extra installs). Open http://localhost:3000 while the bot runs.
// Colours follow Trouser Streak: new = red, old = green, being updated = yellow, old generation = orange.
const http = require('http');

const PAGE = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Trail follower</title>
<style>
body{margin:0;font:14px system-ui,sans-serif;background:#111;color:#ddd}
#bar{padding:8px 12px;background:#1b1b1b;border-bottom:1px solid #333;white-space:pre-wrap}
canvas{display:block;width:100vw;height:calc(100vh - 140px);background:#000}
#legend span{display:inline-block;width:12px;height:12px;margin:0 4px 0 12px;vertical-align:middle}
#ev{position:fixed;right:8px;bottom:8px;max-width:45vw;max-height:30vh;overflow:auto;background:#000c;padding:6px;font-size:12px}
</style></head><body>
<div id="bar">connecting...</div>
<div id="legend" style="padding:4px 12px"><span style="background:#d33"></span>new<span style="background:#3c3"></span>old (trail)<span style="background:#dd3"></span>being updated<span style="background:#e83"></span>old generation<span style="background:#a5e"></span>block update<span style="background:#fff"></span>bot<span style="background:#3af"></span>target</div>
<canvas id="c"></canvas><div id="ev"></div>
<script>
const C={new:'#d33',old:'#3c3',beingUpdated:'#dd3',oldGeneration:'#e83',blockUpdate:'#a5e'};
const cv=document.getElementById('c'),g=cv.getContext('2d');
async function tick(){
  try{
    const s=await (await fetch('state.json')).json();
    const st=s.status;
    document.getElementById('bar').textContent=st.position?
      'pos '+st.position.x+', '+st.position.y+', '+st.position.z+'  |  '+st.dimension+'  |  mode: '+st.mode+(st.decision?' ('+st.decision.reason+')':'')+
      '\\nflight: '+st.flight.state+'  speed '+st.flight.speed+' b/s  elytra '+(st.flight.elytraDurability??'?')+' (+'+st.flight.spareElytras+' spare)  |  chunks known '+st.chunksKnown+'  |  possible bases '+st.bases+(st.enabled?'':'  |  PAUSED')
      :'waiting for the bot to join...';
    const w=cv.width=cv.clientWidth,h=cv.height=cv.clientHeight;
    g.fillStyle='#000';g.fillRect(0,0,w,h);
    if(!st.position)return;
    const px=Math.max(2,Math.floor(Math.min(w,h)/(2*s.radius+1)));
    const ox=w/2-(st.position.x/16)*px, oz=h/2-(st.position.z/16)*px;
    for(const c of s.chunks){g.fillStyle=C[c.type]||'#555';g.fillRect(ox+c.x*px,oz+c.z*px,px-1,px-1);}
    for(const b of s.bases){g.strokeStyle='#fff';g.lineWidth=2;g.strokeRect(ox+b.chunkX*px-2,oz+b.chunkZ*px-2,px+3,px+3);}
    if(st.decision&&st.decision.target){g.fillStyle='#3af';g.beginPath();g.arc(ox+st.decision.target.x/16*px,oz+st.decision.target.z/16*px,5,0,7);g.fill();}
    g.fillStyle='#fff';g.beginPath();g.arc(w/2,h/2,6,0,7);g.fill();
    if(st.headingDeg!==null){const a=st.headingDeg*Math.PI/180;g.strokeStyle='#fff';g.beginPath();g.moveTo(w/2,h/2);g.lineTo(w/2+Math.cos(a)*30,h/2+Math.sin(a)*30);g.stroke();}
    document.getElementById('ev').innerHTML=s.events.slice(-12).reverse().map(e=>'<div>'+e.at.slice(11,19)+' '+e.type+' '+(e.x??'')+(e.z!==undefined?', '+e.z:'')+'</div>').join('');
  }catch(e){document.getElementById('bar').textContent='lost contact with the bot ('+e.message+')';}
}
setInterval(tick,2000);tick();
</script></body></html>`;

function startWeb({ host, port, follower, detector, log }) {
  const RADIUS = 40; // chunks shown around the bot
  const server = http.createServer((req, res) => {
    if (req.url === '/' || req.url.startsWith('/?')) {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(PAGE);
      return;
    }
    if (req.url.startsWith('/state.json')) {
      const status = follower.status();
      const chunks = [];
      if (status.position) {
        const t = detector.tracker();
        const bx = Math.floor(status.position.x / 16), bz = Math.floor(status.position.z / 16);
        for (let x = bx - RADIUS; x <= bx + RADIUS; x++) for (let z = bz - RADIUS; z <= bz + RADIUS; z++) {
          const type = t.known(x, z);
          if (type) chunks.push({ x, z, type });
        }
      }
      const bases = detector.bases().filter((b) => b.dimension === status.dimension);
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify({ status, chunks, bases, events: follower.recentEvents(), radius: RADIUS }));
      return;
    }
    res.writeHead(404); res.end('not found');
  });
  server.on('error', (e) => log(`⚠️ live map could not start on port ${port}: ${e.message} (set web.port in config.json to another number, or web.enabled to false)`));
  server.listen(port, host, () => log(`🗺️ live map: open http://${host === '0.0.0.0' ? 'localhost' : host}:${port} in your web browser.`));
  return server;
}

module.exports = { startWeb };
