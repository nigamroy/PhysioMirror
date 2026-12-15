import { router } from 'expo-router';
import { Component, type ErrorInfo, type ReactNode } from 'react';
import { Image, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import '../i18n';
import { PrimaryButton } from './PrimaryButton';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  error: Error | null;
}

interface ErrorFallbackProps {
  error: Error;
  onTryAgain: () => void;
}

/**
 * Fallback shown when a render error is caught: the generated error
 * illustration, a friendly message and two recovery actions — reset the
 * boundary ("Try again") or bail out to the home route ("Go home").
 */
function ErrorFallback({ error, onTryAgain }: ErrorFallbackProps) {
  const { t } = useTranslation();

  const goHome = () => {
    try {
      onTryAgain();
      router.replace('/');
    } catch {
      /* navigation may not be mounted yet — the reset above still applies */
    }
  };

  return (
    <View
      testID="error-boundary-fallback"
      className="flex-1 items-center justify-center bg-slate-50 px-6"
    >
      <Image
        source={require('../../assets/empty/error.png')}
        className="h-40 w-40"
        resizeMode="contain"
        accessibilityIgnoresInvertColors
      />
      <Text className="mt-6 text-center text-xl font-bold text-slate-900">
        {t('motion.errorBoundary.title')}
      </Text>
      <Text className="mt-2 text-center text-base leading-6 text-slate-600">
        {t('motion.errorBoundary.body')}
      </Text>
      {__DEV__ ? (
        <Text className="mt-3 text-center text-xs text-slate-400" numberOfLines={3}>
          {error.message}
        </Text>
      ) : null}
      <View className="mt-6 self-stretch">
        <PrimaryButton
          testID="error-boundary-retry"
          label={t('motion.errorBoundary.tryAgain')}
          onPress={onTryAgain}
        />
      </View>
      <View className="mt-3 self-stretch">
        <PrimaryButton
          testID="error-boundary-home"
          label={t('motion.errorBoundary.goHome')}
          variant="ghost"
          onPress={goHome}
        />
      </View>
    </View>
  );
}

/**
 * Render-error boundary. Catches errors thrown by its subtree, logs them
 * to the console and swaps in a friendly recovery screen instead of a
 * white-screen crash. Wrap navigators, not individual leaf components.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[ErrorBoundary] caught render error:', error, info.componentStack);
  }

  reset = (): void => {
    this.setState({ error: null });
  };

  render() {
    const { error } = this.state;
    if (error !== null) {
      return <ErrorFallback error={error} onTryAgain={this.reset} />;
    }
    return this.props.children;
  }
}
