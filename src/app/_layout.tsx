import { Stack } from 'expo-router';
import { DefaultTheme, ThemeProvider } from 'expo-router/react-navigation';
import { StatusBar } from 'expo-status-bar';
import { Appearance } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';

import { DishProvider } from '@/data/dish-provider';
import { colors } from '@/theme';

// The palette is light-only. app.json says so for real builds, but Expo Go
// follows the phone's setting, so pin it here too.
Appearance.setColorScheme('light');

export default function RootLayout() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
    <ThemeProvider value={DefaultTheme}>
    <DishProvider>
      <StatusBar style="dark" />
      <Stack screenOptions={{ contentStyle: { backgroundColor: colors.background } }}>
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="drop/[id]" options={{ title: '', headerBackButtonDisplayMode: 'minimal', headerTransparent: false, headerShadowVisible: false, headerStyle: { backgroundColor: colors.background } }} />
        <Stack.Screen name="connect" options={{ presentation: 'formSheet', title: 'Dish', sheetAllowedDetents: [0.6, 1], sheetGrabberVisible: true, headerShown: false }} />
      </Stack>
    </DishProvider>
    </ThemeProvider>
    </GestureHandlerRootView>
  );
}
