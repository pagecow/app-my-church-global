import React from 'react';
import { StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import { Button, EmptyState, Notice } from './ui';

/**
 * What a screen says when the phone has no internet. In words, because a
 * spinner that never stops, or "No posts yet", looks like a broken app: people
 * call the church about it. Every screen that loads from the server uses these.
 */

/** Over a screen showing what was saved: everything still works except loading anything new. */
export function OfflineNotice({ style }: { style?: StyleProp<ViewStyle> }) {
  return (
    <Notice
      kind="neutral"
      message="No internet connection. Showing what was saved."
      style={[styles.notice, style]}
    />
  );
}

/** In place of a list when there is no internet and nothing was saved yet. */
export function OfflineEmpty({ onTryAgain }: { onTryAgain?: () => void }) {
  return (
    <EmptyState
      icon="cloud-offline-outline"
      title="No internet connection"
      hint="Check that Wi-Fi or mobile data is turned on. This loads by itself when the phone is back online."
    >
      {onTryAgain ? <Button label="Try again" kind="tinted" onPress={onTryAgain} style={styles.button} /> : null}
    </EmptyState>
  );
}

const styles = StyleSheet.create({
  notice: { marginBottom: 10 },
  button: { marginTop: 16, alignSelf: 'center' },
});
