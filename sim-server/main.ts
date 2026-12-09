/**
 * Dish simulator for the laptop.
 *
 *   npm run sim
 *
 * Serves the dish's gRPC-web API on :9201 (the same port a real dish uses), plus
 * a control panel at http://localhost:9201/ for causing dropouts live and
 * watching the protocol traffic.
 */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { networkInterfaces } from 'node:os';
import catalog from '../engine/data/starlink-tle.json';
import { SkyModel, type TleCatalogJson } from '../engine/geometry/sky';
import { DishSim } from '../engine/sim/dish-sim';
import { generateScenario, type TrueCause } from '../engine/sim/scenario';
import { makeDishHandler } from '../engine/sim/server';
import { DISH_SERVICE_PATH } from '../engine/protocol/grpc-web';
import { DEMO_OBSERVER, demoConfig } from './demo-scenario';
import { CONSOLE_HTML } from './console-html';
import { handleAsk } from './ask-proxy';

const PORT = Number(process.env.PORT ?? 9201);

function lanAddress() {
  for (const list of Object.values(networkInterfaces())) {
    for (const a of list ?? []) if (a.family === 'IPv4' && !a.internal) return a.address;
  }
  return 'localhost';
}

const t0 = Date.now();
console.log('Computing a week of real satellite passes over the cabin…');
const sky = new SkyModel(catalog as unknown as TleCatalogJson, DEMO_OBSERVER);
const scenario = generateScenario(sky, demoConfig());
const sim = new DishSim(scenario, sky, { bufferS: Number(process.env.DISH_BUFFER_S ?? 43200) });
sim.obstructionMap(); // warm the obstruction map cache
console.log(`Ready in ${((Date.now() - t0) / 1000).toFixed(1)} s: ${scenario.events.length} dropouts in the last 7 days.`);

// ---------- live log for the control panel (server-sent events) ----------
type LogLine = { t: number; kind: 'req' | 'res' | 'sim' | 'phone' | 'err'; msg: string };
const log: LogLine[] = [];
const listeners = new Set<ServerResponse>();
function emit(kind: LogLine['kind'], msg: string) {
  const line = { t: Date.now(), kind, msg };
  log.push(line);
  if (log.length > 200) log.shift();
  for (const l of listeners) l.write(`data: ${JSON.stringify(line)}\n\n`);
}

let phoneSeenAt = 0;
const handler = makeDishHandler(sim, (c) => {
  phoneSeenAt = Date.now();
  if (c.method === 'get_status') return; // polled every second; too chatty for the log
  emit('req', `→ Handle(${c.method})  ${c.requestBytes} B`);
  emit('res', `← ${c.method === 'get_history' ? 'DishGetHistoryResponse' : c.method === 'dish_get_obstruction_map' ? 'DishGetObstructionMapResponse' : 'Response'}  ${(c.responseBytes / 1024).toFixed(0)} KB  ${c.summary}`);
});

sim.onEvent = (e) => {
  const wait = Math.round((e.startMs - sim.now()) / 1000);
  const when = wait > 2 ? `in ${wait} s, when the next satellite passes behind the obstruction` : 'now';
  emit('sim', `${e.truth} dropout ${when}, ${e.durS} s${e.reported !== null ? ` (dish will report cause ${e.reported})` : ' (dish sees nothing wrong)'}`);
};

function readBody(req: IncomingMessage): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const parts: Buffer[] = [];
    req.on('data', (b: Buffer) => parts.push(b));
    req.on('end', () => resolve(new Uint8Array(Buffer.concat(parts))));
    req.on('error', reject);
  });
}

function json(res: ServerResponse, code: number, body: unknown) {
  res.writeHead(code, { 'content-type': 'application/json', 'access-control-allow-origin': '*' });
  res.end(JSON.stringify(body));
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://x');
  try {
    if (req.method === 'POST' && url.pathname === DISH_SERVICE_PATH) {
      if (sim.wifiDown()) {
        // Simulate the phone's Wi-Fi failing: the request never gets an answer.
        req.socket.destroy();
        return;
      }
      const headers: Record<string, string> = {};
      for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers[k] = v;
      const out = await handler(url.pathname, headers, await readBody(req));
      res.writeHead(out.status, { ...out.headers, 'access-control-allow-origin': '*', 'access-control-expose-headers': 'grpc-status,grpc-message' });
      res.end(Buffer.from(out.body));
      return;
    }
    if (req.method === 'GET' && url.pathname === '/') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(CONSOLE_HTML);
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/state') {
      return json(res, 200, {
        address: `${lanAddress()}:${PORT}`,
        phoneConnected: Date.now() - phoneSeenAt < 5000,
        observer: DEMO_OBSERVER,
        ...(() => {
          const pass = sim.nextBlockedPass(sim.now() + 800);
          if (!pass) return { nextSkyPassS: null, skyWindowS: 0 };
          return { nextSkyPassS: Math.max(0, Math.round((pass.startMs - sim.now()) / 1000)), skyWindowS: pass.forS };
        })(),
        log: log.slice(-40),
      });
    }
    if (req.method === 'GET' && url.pathname === '/api/events') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
      res.write('\n');
      listeners.add(res);
      req.on('close', () => listeners.delete(res));
      return;
    }
    if (req.method === 'POST' && url.pathname === '/api/inject') {
      const { truth } = JSON.parse(Buffer.from(await readBody(req)).toString() || '{}') as { truth: TrueCause };
      if (!['sky', 'network', 'wifi', 'restart'].includes(truth)) return json(res, 400, { error: 'bad truth' });
      if (truth === 'sky') {
        // Only fire when a satellite is behind the obstruction now, so the
        // dropout shows up on the phone in seconds rather than at the next pass.
        const pass = sim.nextBlockedPass(sim.now() + 800, 3);
        if (!pass) return json(res, 409, { error: 'no satellite behind the obstruction right now' });
      }
      return json(res, 200, sim.inject(truth));
    }
    if (req.method === 'POST' && url.pathname === '/api/phone-log') {
      // The app reports what it concluded, so the panel can show it next to the truth.
      const { msg } = JSON.parse(Buffer.from(await readBody(req)).toString() || '{}') as { msg: string };
      emit('phone', msg);
      return json(res, 200, { ok: true });
    }
    if (req.method === 'POST' && url.pathname === '/ask') {
      const body = Buffer.from(await readBody(req)).toString();
      const out = await handleAsk(body);
      return json(res, out.status, out.body);
    }
    if (req.method === 'OPTIONS') {
      res.writeHead(204, { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'POST, GET' });
      res.end();
      return;
    }
    json(res, 404, { error: 'not found' });
  } catch (e) {
    emit('err', String((e as Error).message ?? e));
    json(res, 500, { error: String(e) });
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`\nDish gRPC-web:  http://${lanAddress()}:${PORT}${DISH_SERVICE_PATH}`);
  console.log(`Control panel:  http://localhost:${PORT}/`);
  console.log(`\nIn the app, set the dish address to ${lanAddress()}:${PORT}\n`);
});
