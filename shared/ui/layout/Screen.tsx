import React from 'react';
import { Platform, Pressable, ScrollView, Text, View } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { Edge, SafeAreaView } from 'react-native-safe-area-context';
import { t } from '@/i18n';
import { useFocusOnRouteChange } from '@/shared/hooks';
import { RouteTitle } from '@/shared/ui/components/RouteTitle';
import { useTheme } from '@/shared/ui/theme';

type ScreenProps = {
  children: React.ReactNode;
  padded?: boolean;
  scrollable?: boolean;
  keyboardAware?: boolean;
  bottomOffset?: number;
  safeAreaEdges?: Edge[];
  className?: string;
  contentClassName?: string;
};

/**
 * Nested screens (e.g. a persistent shell wrapping a domain screen) must not
 * create a second `main` landmark, skip link, or route title.
 */
const NestedScreenContext = React.createContext(false);

function SkipLink({ targetRef }: { targetRef: React.RefObject<View | null> }) {
  const { colors } = useTheme();
  const [focused, setFocused] = React.useState(false);

  if (Platform.OS !== 'web') return null;

  return (
    <Pressable
      accessibilityRole="link"
      tabIndex={0}
      pointerEvents={focused ? 'auto' : 'none'}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      onPress={() => {
        const element = targetRef.current as unknown as HTMLElement | null;
        element?.focus?.();
      }}
      style={{
        position: 'absolute',
        left: 8,
        top: 8,
        zIndex: 10,
        paddingHorizontal: 12,
        paddingVertical: 8,
        borderRadius: 6,
        backgroundColor: colors.card,
        opacity: focused ? 1 : 0,
      }}
    >
      <Text style={{ color: colors.text, fontSize: 14 }}>{t('accessibility.skip_to_content')}</Text>
    </Pressable>
  );
}

export function Screen({
  children,
  padded = true,
  scrollable = false,
  keyboardAware = false,
  bottomOffset,
  safeAreaEdges = ['top', 'bottom', 'left', 'right'],
  className,
  contentClassName,
}: ScreenProps) {
  const { colors } = useTheme();
  const containerRef = React.useRef<View>(null);
  useFocusOnRouteChange(containerRef);
  const isNested = React.useContext(NestedScreenContext);
  const landmarkProps = isNested ? {} : { role: 'main' as const };
  const shellChrome = isNested ? null : (
    <>
      <RouteTitle />
      <SkipLink targetRef={containerRef} />
    </>
  );

  let content: React.ReactNode;

  if (scrollable) {
    const contentContainerClassName = `${padded ? 'px-4 pb-8 pt-4' : ''} ${contentClassName ?? ''}`;

    if (keyboardAware) {
      content = (
        <SafeAreaView ref={containerRef} tabIndex={-1} {...landmarkProps} edges={safeAreaEdges} className={className} style={{ flex: 1, backgroundColor: colors.background }}>
          {shellChrome}
          <KeyboardAwareScrollView
            style={{ flex: 1, backgroundColor: colors.background }}
            contentContainerClassName={contentContainerClassName}
            keyboardShouldPersistTaps="handled"
            bottomOffset={bottomOffset}
          >
            {children}
          </KeyboardAwareScrollView>
        </SafeAreaView>
      );
    } else {
      content = (
        <SafeAreaView ref={containerRef} tabIndex={-1} {...landmarkProps} edges={safeAreaEdges} className={className} style={{ flex: 1, backgroundColor: colors.background }}>
          {shellChrome}
          <ScrollView
            style={{ flex: 1, backgroundColor: colors.background }}
            contentContainerClassName={contentContainerClassName}
            keyboardShouldPersistTaps="handled"
          >
            {children}
          </ScrollView>
        </SafeAreaView>
      );
    }
  } else {
    content = (
      <SafeAreaView ref={containerRef} tabIndex={-1} {...landmarkProps} edges={safeAreaEdges} className={className} style={{ flex: 1, backgroundColor: colors.background }}>
        {shellChrome}
        <View style={{ flex: 1, backgroundColor: colors.background }} className={`${padded ? 'px-4 pb-8 pt-4' : ''} ${contentClassName ?? ''}`}>
          {children}
        </View>
      </SafeAreaView>
    );
  }

  return <NestedScreenContext.Provider value>{content}</NestedScreenContext.Provider>;
}
