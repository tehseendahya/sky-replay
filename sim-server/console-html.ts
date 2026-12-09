/** Control panel served at http://localhost:9201/ (matches the Console design). */
export const CONSOLE_HTML = /* html */ `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Dish simulator</title>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; background: #fff; color: #000; font-family: -apple-system, 'SF Pro Text', system-ui, sans-serif; }
  main { max-width: 1100px; height: 100vh; margin: 0 auto; padding: 28px 32px; display: flex; flex-direction: column; gap: 20px; }
  header { display: flex; align-items: flex-end; justify-content: space-between; gap: 24px; flex-wrap: wrap; }
  h1 { margin: 0; font-size: 26px; font-weight: 700; }
  .sub { font-size: 14px; color: #6C6C70; margin-top: 6px; }
  .pill { display: flex; align-items: center; gap: 8px; font-size: 14px; color: #1C1C1E; background: #F2F2F7; border-radius: 10px; padding: 8px 12px; }
  .dot { width: 8px; height: 8px; border-radius: 4px; background: #C7C7CC; }
  .cols { display: flex; gap: 24px; flex: 1; min-height: 0; }
  .left { width: 300px; display: flex; flex-direction: column; gap: 10px; flex-shrink: 0; }
  h2 { font-size: 15px; font-weight: 600; margin: 0; }
  button { text-align: left; display: flex; gap: 12px; align-items: flex-start; padding: 12px 14px; border: none; border-radius: 12px; background: #F2F2F7; font-family: inherit; cursor: pointer; }
  button:hover { background: #E5E5EA; }
  button:active { transform: scale(0.98); }
  button:focus-visible { outline: 2px solid #007AFF; outline-offset: 2px; }
  button[disabled] { opacity: 0.5; cursor: default; }
  .swatch { width: 10px; height: 10px; border-radius: 5px; margin-top: 5px; flex-shrink: 0; }
  .label { font-size: 15px; font-weight: 500; color: #000; display: block; }
  .detail { font-size: 13px; color: #6C6C70; line-height: 1.35; display: block; margin-top: 2px; }
  .note { font-size: 13px; line-height: 1.4; color: #6C6C70; padding-top: 4px; }
  .right { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 10px; }
  .log { flex: 1; min-height: 0; overflow: auto; border-radius: 12px; background: #1C1C1E; padding: 14px 16px; display: flex; flex-direction: column; gap: 7px; font-family: ui-monospace, 'SF Mono', Menlo, monospace; font-size: 12.5px; line-height: 1.35; }
  .row { display: flex; gap: 12px; }
  .row .t { color: #8E8E93; flex-shrink: 0; }
  .row .m { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .req { color: #8E8E93; } .res { color: #E5E5EA; } .phone { color: #FFB340; } .err { color: #FF453A; }
</style>
</head>
<body>
<main>
  <header>
    <div>
      <h1>Dish simulator</h1>
      <div class="sub" id="sub">Loading…</div>
    </div>
    <div class="pill"><span class="dot" id="dot"></span><span id="conn">Starting…</span></div>
  </header>
  <div class="cols">
    <div class="left">
      <h2>Cause a dropout</h2>
      <div id="faults" style="display:flex;flex-direction:column;gap:10px"></div>
      <div class="note">The phone only sees what a real dish would send. It is never told the cause.</div>
    </div>
    <div class="right">
      <div style="display:flex;justify-content:space-between;align-items:baseline"><h2>Traffic</h2><span class="note" style="padding:0">Newest first</span></div>
      <div class="log" id="log" role="log" aria-live="polite"></div>
    </div>
  </div>
</main>
<script>
const FAULTS = [
  { truth: 'sky', label: 'Satellite into blocked sky', detail: 'Waits for the next real satellite behind the tree', color: '#FF9500' },
  { truth: 'network', label: 'Starlink network gap', detail: 'No satellite assigned for a few seconds', color: '#5856D6' },
  { truth: 'wifi', label: 'Wi-Fi failure', detail: 'The phone can no longer reach the dish', color: '#30B0C7' },
  { truth: 'restart', label: 'Software update restart', detail: 'Dish reboots, sample counter resets', color: '#8E8E93' },
];
const faultsEl = document.getElementById('faults');
for (const f of FAULTS) {
  const b = document.createElement('button');
  b.innerHTML = '<span class="swatch" style="background:' + f.color + '"></span><span><span class="label"></span><span class="detail"></span></span>';
  b.querySelector('.label').textContent = f.label;
  b.querySelector('.detail').textContent = f.detail;
  b.onclick = async () => {
    if (f.truth === 'sky' && !b.dataset.ready) return;
    b.disabled = true;
    try { await fetch('/api/inject', { method: 'POST', body: JSON.stringify({ truth: f.truth }) }); }
    finally { setTimeout(() => (b.disabled = false), 1500); }
  };
  faultsEl.appendChild(b);
  f.el = b;
}
function skyReady(inS, forS) {
  const b = FAULTS[0].el;
  const d = b.querySelector('.detail');
  const ready = inS !== null && inS !== undefined && inS <= 2 && forS >= 4;
  b.dataset.ready = ready ? '1' : '';
  b.style.opacity = ready ? '1' : '0.55';
  b.style.outline = ready ? '2px solid #34C759' : '';
  if (ready) { d.textContent = 'Ready: satellite behind the tree, ' + (forS - inS) + ' s left'; d.style.color = '#248A3D'; return; }
  d.style.color = '';
  if (inS === null || inS === undefined) d.textContent = 'Not ready: no satellite behind the tree in the next few minutes';
  else d.textContent = 'Not ready: next satellite behind the tree in ' + (inS >= 60 ? Math.floor(inS / 60) + ':' + String(inS % 60).padStart(2, '0') : inS + ' s');
}
const logEl = document.getElementById('log');
const colorOf = (l) => l.kind === 'sim' ? (FAULTS.find((f) => l.msg.includes(f.truth))?.color ?? '#8E8E93') : null;
function fmt(t) {
  const d = new Date(t);
  return d.toLocaleTimeString('en-GB') + '.' + String(d.getMilliseconds()).padStart(3, '0');
}
function add(l) {
  const r = document.createElement('div');
  r.className = 'row ' + l.kind;
  const c = colorOf(l);
  if (c) r.style.color = c;
  r.innerHTML = '<span class="t"></span><span class="m"></span>';
  r.querySelector('.t').textContent = fmt(l.t);
  r.querySelector('.m').textContent = (l.kind === 'sim' ? 'sim    ' : l.kind === 'phone' ? 'phone  ' : '') + l.msg;
  logEl.prepend(r);
  while (logEl.children.length > 200) logEl.lastChild.remove();
}
async function refresh() {
  const s = await fetch('/api/state').then((r) => r.json()).catch(() => null);
  if (!s) return;
  document.getElementById('sub').textContent = s.observer.name + ' scenario at ' + s.observer.latDeg.toFixed(1) + '° N, using real satellite passes';
  document.getElementById('conn').textContent = 'Serving gRPC-web on ' + s.address + (s.phoneConnected ? ', phone connected' : ', waiting for the phone');
  document.getElementById('dot').style.background = s.phoneConnected ? '#34C759' : '#C7C7CC';
  skyReady(s.nextSkyPassS, s.skyWindowS);
  return s;
}
refresh().then((s) => { for (const l of s?.log ?? []) add(l); });
setInterval(refresh, 1000);
new EventSource('/api/events').onmessage = (e) => add(JSON.parse(e.data));
</script>
</body>
</html>`;
