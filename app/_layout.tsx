import { useEffect } from 'react';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import * as SplashScreen from 'expo-splash-screen';
import { QueryClientProvider } from '@tanstack/react-query';
import { AuthProvider, useAuth } from '../context/AuthContext';
import PushTapHandler from '../components/PushTapHandler';
import { queryClient } from '../lib/saved-data';

// The splash screen stays up while the phone reads what it saved, so the first
// screen people see already has their church's posts on it, not a spinner.
SplashScreen.preventAutoHideAsync().catch(() => {});

/** Never keep the splash screen up longer than this, whatever happens. */
const SPLASH_AT_MOST_MS = 4000;

function HideSplashWhenReady() {
  const { isLoading } = useAuth();
  useEffect(() => {
    if (!isLoading) SplashScreen.hideAsync().catch(() => {});
  }, [isLoading]);
  useEffect(() => {
    const timer = setTimeout(() => SplashScreen.hideAsync().catch(() => {}), SPLASH_AT_MOST_MS);
    return () => clearTimeout(timer);
  }, []);
  return null;
}

export default function RootLayout() {
  return (
    // One cache of what was loaded, saved on the phone (lib/saved-data.ts).
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <HideSplashWhenReady />
        {/* Dark clock and battery icons on our light pages. expo-router drew this
            itself until SDK 56; without it Android shows them in white. */}
        <StatusBar style="auto" />
        {/* A tapped push notification opens the group or post it is about. */}
        <PushTapHandler />
        <Stack screenOptions={{ headerShown: false }}>
          <Stack.Screen name="(tabs)" />
          <Stack.Screen name="login" />
          <Stack.Screen name="forgot-password" />
          <Stack.Screen name="signup" />
          <Stack.Screen name="find-church" />
          {/* Shown in place of the tabs while the church is locked: nothing to go back to. */}
          <Stack.Screen name="locked" options={{ headerBackVisible: false, gestureEnabled: false }} />
          <Stack.Screen name="profile" />
          <Stack.Screen name="about" />
          <Stack.Screen name="notifications" />
          <Stack.Screen name="notification-thread" />
          <Stack.Screen name="create-post" />
          {/* From the menu under the person's picture, for App admins and whoever runs the church. */}
          <Stack.Screen name="app-admins" />
          <Stack.Screen name="group-leaders" />
        </Stack>
      </AuthProvider>
    </QueryClientProvider>
  );
}
