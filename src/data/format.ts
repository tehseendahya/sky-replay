import type { Classified } from '~engine/analysis/classify';
import { compass } from '~engine/analysis/report';

export function clock(ms: number, seconds = false) {
  return new Date(ms).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', ...(seconds ? { second: '2-digit' } : {}) });
}

export function dayLabel(ms: number, now = Date.now()) {
  const a = new Date(ms).setHours(0, 0, 0, 0);
  const b = new Date(now).setHours(0, 0, 0, 0);
  const diff = Math.round((b - a) / 86400e3);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Yesterday';
  return new Date(ms).toLocaleDateString('en-US', { weekday: 'long' });
}

export function duration(s: number) {
  if (s < 60) return `${Math.round(s)} s`;
  const m = Math.floor(s / 60);
  const r = Math.round(s % 60);
  if (m < 60) return r && m < 10 ? `${m} min ${r} s` : `${Math.round(s / 60)} min`;
  return `${Math.floor(m / 60)} h ${m % 60} min`;
}

export function minutesPhrase(s: number) {
  const m = Math.round(s / 60);
  if (s < 60) return `${Math.round(s)} seconds`;
  return `${m} minute${m === 1 ? '' : 's'}`;
}

const NUMBER_WORDS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten'];
export const capWord = (n: number) => NUMBER_WORDS[n] ?? String(n);
export const times = (n: number) => (n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`);

/** One sentence explaining a classified dropout, for the detail screen. */
export function explain(d: Classified) {
  const off = `You were offline for ${minutesPhrase(d.durS)}`;
  switch (d.cause) {
    case 'sky': {
      const s = d.blockedSats[0];
      const where = s ? `, ${Math.round(s.el)}° above the horizon to the ${compass(s.az)}` : '';
      return `Your dish lost its satellite to a blocked patch of sky${where}. ${off}, until the next one was assigned.`;
    }
    case 'network':
      return `Your dish had a clear view, but Starlink didn't assign it a satellite. ${off}. This one is on Starlink's side.`;
    case 'wifi':
      return `Your phone couldn't reach the dish, but the dish stayed connected the whole time. ${off} on this device. The problem is your home network, not Starlink.`;
    case 'restart':
      return `The dish restarted, most likely for a software update. ${off} while it rebooted and found satellites.`;
    default:
      return `${off}. There isn't enough evidence to say why.`;
  }
}
