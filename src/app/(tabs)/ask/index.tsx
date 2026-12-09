/**
 * Ask: questions about your connection, answered from the phone's own dish
 * history. Each question runs real tool calls (list_dropouts, get_dropout,
 * summarize, sky_obstructions) against that history; the wording around the
 * results is written in advance so a recorded demo is predictable. Every
 * number, time and satellite name comes from the tools. See engine/ask/scripted.ts.
 */
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Text, TextInput, View, type ScrollViewInstance } from 'react-native';
import Animated, { FadeIn, FadeInDown } from 'react-native-reanimated';

import { CAUSE_LABEL } from '~engine/analysis/report';
import { DEMO_QUESTIONS, pickScript, runPlanned } from '~engine/ask/scripted';
import { useDish } from '@/data/dish-provider';
import { clock, dayLabel, duration } from '@/data/format';
import { causeColor, colors, radius, spacing, type } from '@/theme';

interface Step {
  tool: string;
  label: string;
  done: boolean;
}

interface Turn {
  q: string;
  steps: Step[];
  /** The full answer, once composed; `shown` is how much has streamed in. */
  answer?: string;
  shown: number;
  cites: string[];
  done: boolean;
}

/** "" for today, "Yesterday " or "Mon " otherwise. */
function chipDay(ms: number, now: number) {
  const label = dayLabel(ms, now);
  if (label === 'Today') return '';
  if (label === 'Yesterday') return 'Yesterday ';
  return `${new Date(ms).toLocaleDateString('en-US', { weekday: 'short' })} `;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const jitter = (lo: number, hi: number) => lo + Math.random() * (hi - lo);

/** Roughly the floating tab bar's height, which overlaps the bottom of the scroll view. */
const TAB_BAR_ALLOWANCE = 100;

export default function Ask() {
  const dish = useDish();
  const [turns, setTurns] = useState<Turn[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const scroll = useRef<ScrollViewInstance>(null);
  const viewH = useRef(0);

  const update = (fn: (t: Turn) => Turn) => setTurns((ts) => [...ts.slice(0, -1), fn(ts[ts.length - 1])]);

  async function ask(q: string) {
    if (!q.trim() || busy || !dish.store || !dish.lastSyncMs) return;
    setInput('');
    setBusy(true);
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setTurns((ts) => [...ts, { q, steps: [], shown: 0, cites: [], done: false }]);
    const ctx = { drops: dish.drops, store: dish.store, now: dish.lastSyncMs };
    const script = pickScript(q);
    const plan = script.plan(ctx);
    await sleep(jitter(450, 700));

    // Tool calls, one at a time, each against the phone's own history.
    const results: unknown[] = [];
    for (let i = 0; i < plan.length; i++) {
      update((t) => ({ ...t, steps: [...t.steps, { tool: plan[i].name, label: plan[i].pending, done: false }] }));
      await sleep(jitter(650, 1100));
      const out = runPlanned(plan[i], ctx);
      results.push(out.result);
      update((t) => ({ ...t, steps: t.steps.map((s, k) => (k === i ? { ...s, label: out.label, done: true } : s)) }));
      void Haptics.selectionAsync();
    }
    await sleep(jitter(400, 650));

    // Stream the answer in word by word, pausing a little at punctuation.
    const { text, cites } = script.answer(results, ctx);
    update((t) => ({ ...t, answer: text, cites }));
    const words = text.split(/(?<=\s)/);
    let shown = 0;
    for (const w of words) {
      shown += w.length;
      const at = shown;
      update((t) => ({ ...t, shown: at }));
      await sleep(/[.:!?]\s$/.test(w) ? jitter(140, 220) : /,\s$/.test(w) ? jitter(60, 100) : jitter(18, 42));
    }
    update((t) => ({ ...t, done: true }));
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    setBusy(false);
  }

  return (
    <ScrollView
      ref={scroll}
      onLayout={(e) => (viewH.current = e.nativeEvent.layout.height)}
      // Follow the answer as it streams, but only once it no longer fits above
      // the tab bar (scrollToEnd on content that fits leaves it scrolled past the top).
      onContentSizeChange={(_w, h) => busy && h > viewH.current - TAB_BAR_ALLOWANCE && scroll.current?.scrollToEnd({ animated: true })}
      contentInsetAdjustmentBehavior="automatic"
      automaticallyAdjustKeyboardInsets
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ padding: spacing.md, paddingTop: spacing.xs, gap: 14, paddingBottom: 120 }}>
      {turns.map((t, i) => (
        <View key={i} style={{ gap: 12 }}>
          <View style={{ alignSelf: 'flex-end', maxWidth: '80%', backgroundColor: colors.tint, paddingVertical: 10, paddingHorizontal: 14, borderRadius: 20, borderBottomRightRadius: 6 }}>
            <Text style={{ color: '#fff', fontSize: 17, lineHeight: 22 }}>{t.q}</Text>
          </View>
          {t.steps.length > 0 && (
            <View style={{ gap: 8, paddingHorizontal: spacing.xs }} accessibilityLabel="What it checked">
              {t.steps.map((s, k) => (
                <Animated.View key={k} entering={FadeInDown.duration(220)} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <View style={{ width: 16, alignItems: 'center' }}>
                    {s.done ? <SymbolView name="checkmark.circle.fill" size={15} tintColor={colors.success} /> : <ActivityIndicator size="small" style={{ transform: [{ scale: 0.75 }] }} />}
                  </View>
                  <Text style={{ fontSize: 14, color: s.done ? colors.secondaryLabel : colors.label, flexShrink: 1 }}>
                    {s.label}
                    {s.done ? '' : '…'}
                  </Text>
                  <Text style={{ fontFamily: 'Menlo', fontSize: 11, color: '#AEAEB2' }}>{s.tool}</Text>
                </Animated.View>
              ))}
            </View>
          )}
          {!t.answer && busy && i === turns.length - 1 && t.steps.length > 0 && t.steps.every((s) => s.done) && (
            <Animated.View entering={FadeIn} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: spacing.xs }}>
              <ActivityIndicator size="small" />
              <Text style={{ fontSize: 14, color: colors.secondaryLabel }}>Writing the answer…</Text>
            </Animated.View>
          )}
          {t.answer && (
            <Text selectable style={{ fontSize: 17, lineHeight: 24, paddingHorizontal: spacing.xs }}>
              {t.answer.slice(0, t.shown)}
              {!t.done && <Text style={{ color: colors.tint }}> ●</Text>}
            </Text>
          )}
          {t.done && t.cites.length > 0 && (
            <Animated.View entering={FadeInDown.duration(260)} style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingHorizontal: spacing.xs }}>
              {t.cites.map((id) => {
                const d = dish.dropById(id);
                if (!d) return null;
                return (
                  <Pressable
                    key={id}
                    accessibilityRole="link"
                    accessibilityLabel={`${CAUSE_LABEL[d.cause]} dropout, ${dayLabel(d.startMs)} at ${clock(d.startMs)}`}
                    onPress={() => router.push({ pathname: '/drop/[id]', params: { id } })}
                    style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 6, height: 30, paddingHorizontal: 12, borderRadius: 15, backgroundColor: pressed ? colors.fill : colors.surface })}>
                    <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: causeColor[d.cause] }} />
                    <Text style={{ fontSize: 14, color: colors.tint, fontVariant: ['tabular-nums'] }}>
                      {chipDay(d.startMs, dish.lastSyncMs ?? d.startMs)}{clock(d.startMs)}, {duration(d.durS)}
                    </Text>
                  </Pressable>
                );
              })}
            </Animated.View>
          )}
        </View>
      ))}

      {!busy && (
        <View style={{ gap: spacing.sm, marginTop: turns.length ? 10 : 0 }}>
          <Text style={[type.footnote, { paddingHorizontal: spacing.xs }]}>{turns.length ? 'Ask something else' : 'Try asking'}</Text>
          {DEMO_QUESTIONS.filter((s) => !turns.some((t) => t.q === s)).slice(0, turns.length ? 2 : 3).map((s) => (
            <Pressable key={s} onPress={() => ask(s)} style={({ pressed }) => ({ minHeight: 44, paddingVertical: 10, paddingHorizontal: 14, borderRadius: radius.md, borderCurve: 'continuous', backgroundColor: pressed ? colors.fill : colors.surface, justifyContent: 'center' })}>
              <Text style={{ fontSize: 16 }}>{s}</Text>
            </Pressable>
          ))}
        </View>
      )}

      <View style={{ gap: 6, marginTop: 6 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44, paddingLeft: spacing.md, paddingRight: 6, borderRadius: 22, backgroundColor: colors.surface, boxShadow: '0 0 0 0.5px rgba(0,0,0,0.08)' }}>
          <TextInput
            value={input}
            onChangeText={setInput}
            placeholder="Ask about your connection"
            placeholderTextColor="#8E8E93"
            returnKeyType="send"
            onSubmitEditing={() => ask(input)}
            editable={!busy}
            accessibilityLabel="Ask about your connection"
            style={{ flex: 1, fontSize: 17, paddingVertical: 10 }}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Send"
            disabled={busy || !input.trim()}
            onPress={() => ask(input)}
            style={{ width: 32, height: 32, borderRadius: 16, backgroundColor: busy || !input.trim() ? '#C7C7CC' : colors.tint, alignItems: 'center', justifyContent: 'center' }}>
            <SymbolView name="arrow.up" size={14} tintColor="#fff" weight="bold" />
          </Pressable>
        </View>
        <Text style={[type.caption, { textAlign: 'center' }]}>Answers only use your dish’s data, and say so when it doesn’t know.</Text>
      </View>
    </ScrollView>
  );
}
