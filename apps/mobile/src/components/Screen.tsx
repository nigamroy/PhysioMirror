import { useEffect, useState, type ReactElement, type ReactNode } from 'react';
import { Keyboard, Platform, ScrollView, View, type RefreshControlProps } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

interface ScreenProps {
  children: ReactNode;
  /** Wrap content in a ScrollView (default true). */
  scroll?: boolean;
  /** Pull-to-refresh control forwarded to the ScrollView. */
  refreshControl?: ReactElement<RefreshControlProps>;
}

const ZERO_INSETS = { top: 0, bottom: 0, left: 0, right: 0 };

/**
 * Extra bottom inset while the software keyboard is open. Edge-to-edge
 * layout makes `adjustResize` a no-op — the IME overlays the window — so
 * scrolled screens grow their bottom padding instead, letting the focused
 * input scroll above the keyboard. Android only reports didShow/didHide.
 */
function useKeyboardInset(): number {
  const [height, setHeight] = useState(0);
  useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', (e) => setHeight(e.endCoordinates.height));
    const hide = Keyboard.addListener('keyboardDidHide', () => setHeight(0));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  return Platform.OS === 'ios' ? 0 : height;
}

/** Page shell: safe-area padding + optional scroll. */
export function Screen({ children, scroll = true, refreshControl }: ScreenProps) {
  // `?? ZERO_INSETS` keeps jest renders safe when the context is unmocked.
  const insets = useSafeAreaInsets() ?? ZERO_INSETS;
  const keyboard = useKeyboardInset();
  const style = {
    paddingTop: insets.top + 8,
    paddingBottom: insets.bottom + 16 + keyboard,
  };

  if (!scroll) {
    // Non-scroll screens handle the keyboard themselves (e.g. coach's
    // KeyboardAvoidingView) — adding the inset here would double-lift.
    return (
      <View
        className="flex-1 bg-slate-50 px-5"
        style={{ paddingTop: insets.top + 8, paddingBottom: insets.bottom + 16 }}
      >
        {children}
      </View>
    );
  }
  return (
    <ScrollView
      className="flex-1 bg-slate-50"
      contentContainerClassName="px-5"
      contentContainerStyle={style}
      keyboardShouldPersistTaps="handled"
      refreshControl={refreshControl}
    >
      {children}
    </ScrollView>
  );
}
