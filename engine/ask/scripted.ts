/**
 * Ask, demo edition: the wording is written in advance, the facts are not.
 *
 * Each question maps to a short plan of tool calls (the same tools the live
 * agent uses). The app runs them against the phone's own history, and the
 * answer is composed from what they return, so every time, count and
 * satellite name in an answer is real. Only the sentence shapes are fixed,
 * which keeps a recorded demo predictable.
 */
import type { Cause, Classified } from '../analysis/classify';
import { busiestWindow, compass } from '../analysis/report';
import { runAskTool, type AskContext } from './tools';

export interface PlannedCall {
  name: string;
  input: Record<string, unknown>;
  /** Shown while the call runs. */
  pending: string;
}

export interface ScriptedAnswer {
  text: string;
  /** Dropout ids to show as tappable chips under the answer. */
  cites: string[];
}

export interface Script {
  id: 'why' | 'tree' | 'fault' | 'wifi' | 'overview';
  plan: (ctx: AskContext) => PlannedCall[];
  answer: (results: unknown[], ctx: AskContext) => ScriptedAnswer;
}

export const DEMO_QUESTIONS = [
  'Why did my connection drop this afternoon?',
  'Is trimming the tree worth it?',
  'Was any of this Starlink’s fault?',
  'Is my Wi-Fi the problem?',
];

// ---------- helpers ----------

const H = 3600e3;

function when(ms: number, now: number) {
  const d = new Date(ms);
  const t = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  const day0 = new Date(now).setHours(0, 0, 0, 0);
  const dayD = new Date(ms).setHours(0, 0, 0, 0);
  const diff = Math.round((day0 - dayD) / 86400e3);
  if (diff === 0) return `at ${t}`;
  if (diff === 1) return `yesterday at ${t}`;
  return `${d.toLocaleDateString('en-US', { weekday: 'long' })} at ${t}`;
}

function secs(s: number) {
  if (s < 90) return `${Math.round(s)} seconds`;
  const m = Math.round(s / 60);
  return `${m} minute${m === 1 ? '' : 's'}`;
}

function count(n: number, one: string, many = `${one}s`) {
  const words = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
  return `${n <= 10 ? words[n] : n} ${n === 1 ? one : many}`;
}

/** "a", "a and b", "a, b and c". */
function list(items: string[]) {
  return items.length < 2 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function ofCause(drops: Classified[], cause: Cause, now: number, hours = 168) {
  return drops.filter((d) => d.cause === cause && d.startMs >= now - hours * H).sort((a, b) => b.startMs - a.startMs);
}

type Summary = { total: number; by_cause: Partial<Record<Cause, { count: number; seconds: number }>>; by_hour_of_day: Record<string, Partial<Record<Cause, number>>> };
type Patches = { patches: { direction: string; from_az: number; to_az: number; up_to_elevation_deg: number; percent_of_sky: number }[] };

// ---------- the scripts ----------

/** "Why did it drop?" picks its dropout from the list, then reads its evidence. */
function planWhy(ctx: AskContext): PlannedCall[] {
  const target = latest(ctx);
  const calls: PlannedCall[] = [{ name: 'list_dropouts', input: { hours_back: 24, limit: 10 }, pending: 'Reading today’s dropouts' }];
  if (target) calls.push({ name: 'get_dropout', input: { id: target.id }, pending: `Checking the evidence for ${when(target.startMs, ctx.now).replace(/^at /, '')}` });
  if (target?.cause === 'sky') calls.push({ name: 'sky_obstructions', input: {}, pending: 'Reading the obstruction map' });
  return calls;
}

function latest(ctx: AskContext) {
  const noon = new Date(ctx.now).setHours(12, 0, 0, 0);
  const recent = ctx.drops.filter((d) => d.startMs >= ctx.now - 24 * H).sort((a, b) => b.startMs - a.startMs);
  return recent.find((d) => d.startMs >= noon) ?? recent[0];
}

function answerWhy(ctx: AskContext): ScriptedAnswer {
  const d = latest(ctx);
  if (!d) return { text: 'Your connection hasn’t dropped in the last 24 hours, so there’s nothing to explain. If something felt slow, that wasn’t a full dropout.', cites: [] };
  const t = `${cap(when(d.startMs, ctx.now))} you were offline for ${secs(d.durS)}.`;
  const reported = d.evidence.find((e) => /dish reported/i.test(e.label))?.value;
  switch (d.cause) {
    case 'sky': {
      const sat = d.blockedSats[0];
      const sameToday = ofCause(ctx.drops, 'sky', ctx.now, 24).length;
      const where = sat ? `${sat.name} was ${Math.round(sat.el)}° up in the ${compass(sat.az)}, right where your obstruction map shows something in the way` : 'the satellite it was using passed behind the blocked part of your sky';
      return {
        text: `${t} Your dish was connected to a satellite that was moving behind an obstruction: ${where}. ${reported ? 'The dish confirmed it and reported the view as obstructed. ' : ''}${sameToday > 1 ? `That’s ${count(sameToday, 'dropout')} from the same spot today. ` : ''}Tap below to replay it.`,
        cites: [d.id],
      };
    }
    case 'network':
      return { text: `${t} Your dish had a clear view the whole time; Starlink just didn’t schedule a satellite for your dish. Nothing at your house caused it, and moving the dish wouldn’t help.`, cites: [d.id] };
    case 'wifi':
      return { text: `${t} Starlink was fine: the dish stayed connected the whole time. Your phone lost the dish, so the problem was your home Wi-Fi. Restarting the router or moving closer to it is the place to start.`, cites: [d.id] };
    case 'restart':
      return { text: `${t} The dish restarted, and it takes a minute or so to find satellites again. One restart now and then is normal, often a software update. If it keeps happening, check the power cable.`, cites: [d.id] };
    default:
      return { text: `${t} I can’t tell what caused this one: the dish and your phone don’t agree, and nothing in the sky lines up. Tap below to see the evidence.`, cites: [d.id] };
  }
}

const why: Script = { id: 'why', plan: planWhy, answer: (_results, ctx) => answerWhy(ctx) };

const tree: Script = {
  id: 'tree',
  plan: () => [
    { name: 'sky_obstructions', input: {}, pending: 'Reading the obstruction map' },
    { name: 'summarize', input: { days: 7 }, pending: 'Adding up the last 7 days' },
  ],
  answer: ([obs, sum], ctx) => {
    const p = (obs as Patches).patches[0];
    const s = sum as Summary;
    const sky = s.by_cause.sky ?? { count: 0, seconds: 0 };
    if (!p || !sky.count) return { text: 'Your dish’s view looks clear: nothing blocked caused a dropout this week, so trimming wouldn’t change anything you’d notice.', cites: [] };
    const biggest = (Object.entries(s.by_cause) as [Cause, { count: number; seconds: number }][]).sort((a, b) => b[1].seconds - a[1].seconds)[0][0];
    const others = (['network', 'wifi', 'restart'] as Cause[]).map((c) => [c, s.by_cause[c]?.count ?? 0] as const).filter(([, n]) => n);
    const rest = others.length ? ` The ${list(others.map(([c, n]) => `${n} ${c === 'network' ? 'network gap' : c === 'wifi' ? 'Wi-Fi drop' : 'restart'}${n === 1 ? '' : 's'}`))} wouldn’t change.` : '';
    const verdict = biggest === 'sky' ? 'Yes. It’s the biggest cause of your dropouts, and the only one you can fix yourself.' : 'It would help, but it isn’t your biggest problem.';
    const cites = ofCause(ctx.drops, 'sky', ctx.now).slice(0, 3).map((d) => d.id);
    return {
      text: `${verdict} Something blocks your view to the ${p.direction}, from ${p.from_az}° to ${p.to_az}° and up to ${p.up_to_elevation_deg}° above the horizon. This week it caused ${count(sky.count, 'dropout')} out of ${s.total}, ${secs(sky.seconds)} offline. Clearing it would have prevented all of those.${rest}`,
      cites,
    };
  },
};

const fault: Script = {
  id: 'fault',
  plan: () => [
    { name: 'summarize', input: { days: 7 }, pending: 'Adding up the last 7 days' },
    { name: 'list_dropouts', input: { hours_back: 168, cause: 'network' }, pending: 'Finding gaps on Starlink’s side' },
  ],
  answer: ([sum], ctx) => {
    const s = sum as Summary;
    const net = s.by_cause.network ?? { count: 0, seconds: 0 };
    const n = (c: Cause) => s.by_cause[c]?.count ?? 0;
    if (!net.count) return { text: `None of it. All ${s.total} dropouts this week had a cause on your side: blocked sky, your Wi-Fi, or the dish restarting.`, cites: [] };
    const peak = busiestWindow(ofCause(ctx.drops, 'network', ctx.now), 'network');
    const restParts = [n('sky') && `${n('sky')} from blocked sky`, n('restart') && `${n('restart')} from the dish restarting`, n('wifi') && `${n('wifi')} from your Wi-Fi`].filter(Boolean) as string[];
    return {
      text: `Some of it. ${cap(count(net.count, 'dropout'))} out of ${s.total} this week ${net.count === 1 ? 'was' : 'were'} on Starlink’s side: your dish had a clear view, but no satellite was scheduled for it, ${secs(net.seconds)} in total.${peak && peak.share >= 0.5 ? ` Most happened ${peak.label}, when the network in your area is busiest.` : ''}${restParts.length ? ` The other ${s.total - net.count}: ${list(restParts)}.` : ''} The Report tab has a message ready for support with these times.`,
      cites: ofCause(ctx.drops, 'network', ctx.now).slice(0, 4).map((d) => d.id),
    };
  },
};

const wifi: Script = {
  id: 'wifi',
  plan: () => [
    { name: 'list_dropouts', input: { hours_back: 168, cause: 'wifi' }, pending: 'Checking when your phone lost the dish' },
    { name: 'summarize', input: { days: 7 }, pending: 'Adding up the last 7 days' },
  ],
  answer: ([list, sum], ctx) => {
    const l = list as { total: number };
    const s = sum as Summary;
    const w = ofCause(ctx.drops, 'wifi', ctx.now);
    if (!l.total) return { text: `No. Your phone reached the dish every time it checked this week. All ${s.total} dropouts happened between the dish and space, not inside your house.`, cites: [] };
    const sec = w.reduce((a, d) => a + d.durS, 0);
    return {
      text: `Sometimes. ${cap(count(l.total, 'time'))} this week your phone couldn’t reach the dish while the dish itself stayed connected, ${secs(sec)} in total. The most recent was ${when(w[0].startMs, ctx.now)}. Starlink wasn’t involved in those, so restarting your router or moving it closer is the fix.`,
      cites: w.slice(0, 3).map((d) => d.id),
    };
  },
};

const overview: Script = {
  id: 'overview',
  plan: () => [
    { name: 'summarize', input: { days: 7 }, pending: 'Adding up the last 7 days' },
    { name: 'sky_obstructions', input: {}, pending: 'Reading the obstruction map' },
  ],
  answer: ([sum, obs]) => {
    const s = sum as Summary;
    const p = (obs as Patches).patches[0];
    const parts = (['sky', 'network', 'wifi', 'restart'] as Cause[])
      .map((c) => [c, s.by_cause[c]] as const)
      .filter(([, v]) => v?.count)
      .sort((a, b) => b[1]!.seconds - a[1]!.seconds)
      .map(([c, v]) => `${v!.count} ${c === 'sky' ? 'from blocked sky' : c === 'network' ? 'on Starlink’s network' : c === 'wifi' ? 'from your Wi-Fi' : 'from restarts'}`);
    return {
      text: `I can only answer from your dish’s own history, so here’s what it shows. This week you had ${s.total} dropouts: ${parts.join(', ')}.${p ? ` The fixable part is the blocked sky to the ${p.direction}.` : ''} Try asking about a specific time, the tree, or your Wi-Fi.`,
      cites: [],
    };
  },
};

/** Pick a script for a question. Anything unrecognized gets the overview. */
export function pickScript(question: string): Script {
  const q = question.toLowerCase();
  if (/tree|trim|cut|obstruct|block|move the dish|branch/.test(q)) return tree;
  if (/wi-?fi|router|my network|mesh/.test(q)) return wifi;
  if (/fault|starlink|network|outage|blame|their/.test(q)) return fault;
  if (/why|what happened|drop|disconnect|cut out|call|zoom|afternoon|morning|tonight|lost/.test(q)) return why;
  return overview;
}

/** Run one planned tool call against the phone's data. */
export function runPlanned(call: PlannedCall, ctx: AskContext) {
  return runAskTool(call.name, call.input, ctx);
}
