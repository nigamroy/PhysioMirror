import { useState } from 'react';
import { Animated, Image, Text, useWindowDimensions, View } from 'react-native';
import type {
  FlatList,
  ImageSourcePropType,
  NativeScrollEvent,
  NativeSyntheticEvent,
} from 'react-native';
import type { RefObject } from 'react';

export interface OnboardingPage {
  image: ImageSourcePropType;
  title: string;
  body: string;
}

interface OnboardingPagerProps {
  pages: OnboardingPage[];
  /** Called whenever the settled page changes (0-based). */
  onPageChange?: (index: number) => void;
  /** Optional ref so the parent can scroll programmatically ('Next'). */
  listRef?: RefObject<FlatList<OnboardingPage> | null>;
  testID?: string;
}

/**
 * Horizontal swipe pager for the onboarding slides: full-width pages with
 * an illustration, title and body, plus animated progress dots that widen
 * on the active page.
 */
export function OnboardingPager({ pages, onPageChange, listRef, testID }: OnboardingPagerProps) {
  const { width } = useWindowDimensions();
  // Lazy useState keeps one Animated.Value for the component's lifetime —
  // legal to read during render (unlike useRef().current).
  const [scrollX] = useState(() => new Animated.Value(0));

  const handleScrollEnd = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const index = Math.round(e.nativeEvent.contentOffset.x / width);
    onPageChange?.(index);
  };

  return (
    <View testID={testID} className="flex-1">
      <Animated.FlatList
        ref={listRef}
        data={pages}
        keyExtractor={(_, index) => String(index)}
        horizontal
        pagingEnabled
        getItemLayout={(_, index) => ({ length: width, offset: width * index, index })}
        showsHorizontalScrollIndicator={false}
        bounces={false}
        onScroll={Animated.event([{ nativeEvent: { contentOffset: { x: scrollX } } }], {
          useNativeDriver: false,
        })}
        onMomentumScrollEnd={handleScrollEnd}
        renderItem={({ item }) => (
          <View style={{ width }} className="items-center justify-center px-8">
            <Image
              source={item.image}
              className="h-72 w-full"
              resizeMode="contain"
              accessibilityIgnoresInvertColors
            />
            <Text className="mt-6 text-center text-2xl font-bold text-slate-900">{item.title}</Text>
            <Text className="mt-3 text-center text-base leading-6 text-slate-600">{item.body}</Text>
          </View>
        )}
      />

      {/* Animated progress dots — the active dot widens via scrollX. */}
      <View className="mt-4 flex-row items-center justify-center">
        {pages.map((page, index) => {
          const inputRange = [(index - 1) * width, index * width, (index + 1) * width];
          const dotWidth = scrollX.interpolate({
            inputRange,
            outputRange: [8, 20, 8],
            extrapolate: 'clamp',
          });
          const opacity = scrollX.interpolate({
            inputRange,
            outputRange: [0.3, 1, 0.3],
            extrapolate: 'clamp',
          });
          return (
            <Animated.View
              key={index}
              className="mx-1 h-2 rounded-full bg-sky-700"
              style={{ width: dotWidth, opacity }}
            />
          );
        })}
      </View>
    </View>
  );
}
