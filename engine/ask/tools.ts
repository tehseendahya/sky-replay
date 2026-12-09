/**
 * "Ask": questions about your connection, answered only from your dish's data.
 *
 * The phone runs the agent loop and these tools locally against its own
 * history; the server only relays messages to Claude (so the API key never
 * ships in the app, and the raw history never leaves the phone, only the tool
 * results the model asks for).
 */
import type { Cause, Classified } from '../analysis/classify';
import { blockedPatches, byHourOfDay, CAUSE_LABEL, compass, totalsByCause } from '../analysis/report';
import type { HistoryStore } from '../store/history-store';

export const ASK_SYSTEM = `You answer questions about one person's Starlink connection, using only the tools provided, which read their dish's own history on their phone.

Rules:
- Every number or claim must come from a tool result in this conversation. If the tools can't answer, say what you don't know.
- When you mention a specific dropout, cite it as [drop:<id>] right after the claim so the app can link to it.
- Plain language for a non-technical person. Two to five short sentences. No headings, no bullet lists unless comparing several items.
- Times are local; say "yesterday at 2:41 PM", not timestamps.
- Causes: "sky" = something physical blocking the dish's view; "network" = Starlink didn't schedule a satellite; "wifi" = their home network, not Starlink; "restart" = the dish rebooted.
- If something is fixable by them (move the dish, trim a tree, restart the router), say what. If it's Starlink's side, say so and suggest the Report tab.`;

export interface ToolDef {
  name: string;
  description: string;
  input_schema: Record<string, unknown>;
}

const CAUSES = ['sky', 'network', 'wifi', 'restart', 'unknown'];

export const ASK_TOOLS: ToolDef[] = [
  {
    name: 'list_dropouts',
    description: 'List dropouts in a time range, newest first, with id, local start time, duration, cause and confidence.',
    input_schema: {
      type: 'object',
      properties: {
        hours_back: { type: 'number', description: 'How far back to look, in hours (max 168).' },
        cause: { type: 'string', enum: CAUSES, description: 'Only this cause.' },
        limit: { type: 'number', description: 'Max rows (default 20).' },
      },
      required: ['hours_back'],
      additionalProperties: false,
    },
  },
  {
    name: 'get_dropout',
    description: 'Full evidence for one dropout: what the dish reported, Wi-Fi status, satellites crossing blocked sky.',
    input_schema: {
      type: 'object',
      properties: { id: { type: 'string' } },
      required: ['id'],
      additionalProperties: false,
    },
  },
  {
    name: 'summarize',
    description: 'Totals by cause (count and seconds offline) and dropouts by hour of day, over the last N days.',
    input_schema: {
      type: 'object',
      properties: { days: { type: 'number', description: '1 to 7.' } },
      required: ['days'],
      additionalProperties: false,
    },
  },
  {
    name: 'sky_obstructions',
    description: "Where the dish's view of the sky is blocked: compass direction, height above the horizon, share of the sky.",
    input_schema: { type: 'object', properties: {}, additionalProperties: false },
  },
];

export interface AskContext {
  drops: Classified[];
  store: HistoryStore;
  now: number;
}

function when(ms: number, now: number) {
  const d = new Date(ms);
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const dayDiff = Math.round((today.getTime() - new Date(d).setHours(0, 0, 0, 0)) / 86400e3);
  const day = dayDiff === 0 ? 'today' : dayDiff === 1 ? 'yesterday' : d.toLocaleDateString('en-US', { weekday: 'long' });
  return `${day} ${d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}`;
}

function row(d: Classified, now: number) {
  return { id: d.id, when: when(d.startMs, now), seconds: Math.round(d.durS), cause: d.cause, confidence: Math.round(d.confidence * 100) / 100 };
}

export function runAskTool(name: string, input: Record<string, unknown>, ctx: AskContext): { result: unknown; label: string } {
  const { drops, now } = ctx;
  switch (name) {
    case 'list_dropouts': {
      const hours = Math.min(168, Math.max(1, Number(input.hours_back ?? 24)));
      const cause = input.cause as Cause | undefined;
      const limit = Math.min(50, Number(input.limit ?? 20));
      const rows = drops
        .filter((d) => d.startMs >= now - hours * 3600e3 && (!cause || d.cause === cause))
        .sort((a, b) => b.startMs - a.startMs);
      return {
        label: `Read ${rows.length} dropout${rows.length === 1 ? '' : 's'}${cause ? ` (${CAUSE_LABEL[cause].toLowerCase()})` : ''} from the last ${hours < 48 ? `${hours} h` : `${Math.round(hours / 24)} days`}`,
        result: { total: rows.length, rows: rows.slice(0, limit).map((d) => row(d, now)) },
      };
    }
    case 'get_dropout': {
      const d = drops.find((x) => x.id === input.id);
      if (!d) return { label: 'Looked up a dropout (not found)', result: { error: 'No dropout with that id' } };
      return {
        label: `Checked the evidence for ${when(d.startMs, now)}`,
        result: {
          ...row(d, now),
          evidence: d.evidence,
          satellites_in_blocked_sky: d.blockedSats.map((s) => ({ name: s.name, direction: compass(s.az), elevation_deg: Math.round(s.el) })),
        },
      };
    }
    case 'summarize': {
      const days = Math.min(7, Math.max(1, Number(input.days ?? 7)));
      const sel = drops.filter((d) => d.startMs >= now - days * 86400e3);
      const t = totalsByCause(sel);
      const hours = byHourOfDay(sel);
      return {
        label: `Summarized ${sel.length} dropouts over ${days} day${days === 1 ? '' : 's'}`,
        result: {
          days,
          total: sel.length,
          by_cause: Object.fromEntries(Object.entries(t).filter(([, v]) => v.count).map(([k, v]) => [k, { count: v.count, seconds: Math.round(v.seconds) }])),
          by_hour_of_day: Object.fromEntries(hours.map((h, i) => [i, Object.fromEntries(Object.entries(h).filter(([, n]) => n))]).filter(([, h]) => Object.keys(h as object).length)),
        },
      };
    }
    case 'sky_obstructions': {
      const p = blockedPatches(ctx.store);
      return {
        label: 'Read the obstruction map',
        result: p.length
          ? { patches: p.slice(0, 4).map((x) => ({ direction: x.direction, from_az: x.azFrom, to_az: x.azTo, up_to_elevation_deg: x.elMax, percent_of_sky: Math.round(x.fractionOfSky * 1000) / 10 })) }
          : { patches: [], note: 'No blocked sky recorded yet.' },
      };
    }
    default:
      return { label: `Unknown tool ${name}`, result: { error: `Unknown tool ${name}` } };
  }
}
