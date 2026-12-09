import { Stack } from 'expo-router';

import { colors } from '@/theme';

/**
 * The stack inside each tab: one screen with an iOS large title. `large`
 * false gives a small, solid title bar instead, for screens like Ask where
 * content grows and scrolls programmatically (a transparent collapsing header
 * would let the conversation slide under the title).
 */
export function TabStack({ title, large = true }: { title: string; large?: boolean }) {
  return (
    <Stack
      screenOptions={{
        headerTransparent: large,
        headerShadowVisible: false,
        headerLargeTitleShadowVisible: false,
        headerLargeStyle: { backgroundColor: 'transparent' },
        headerStyle: large ? undefined : { backgroundColor: colors.background },
        headerTitleStyle: { color: colors.label },
        headerLargeTitleStyle: { color: colors.label },
        headerLargeTitleEnabled: large,
        headerBlurEffect: 'none',
        contentStyle: { backgroundColor: colors.background },
      }}>
      <Stack.Screen name="index" options={{ title }} />
    </Stack>
  );
}
