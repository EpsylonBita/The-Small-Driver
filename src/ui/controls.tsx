import React, {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useState,
} from 'react';
import {
  AccessibilityInfo,
  Animated,
  Easing,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  Vibration,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import {
  controlRadius,
  createThemedStyles,
  legacyShadow,
  panelRadius,
  shadows,
} from './theme';
import { useTheme } from './ThemeProvider';

const MotionContext = createContext(true);
export const useReducedMotion = () => useContext(MotionContext);

export function PressFeedbackProvider({ children }: React.PropsWithChildren) {
  const [reduced, setReduced] = useState(true);
  useEffect(() => {
    let active = true;
    let receivedEvent = false;
    const subscription = AccessibilityInfo.addEventListener(
      'reduceMotionChanged',
      enabled => {
        receivedEvent = true;
        setReduced(enabled);
      },
    );
    AccessibilityInfo.isReduceMotionEnabled()
      .then(enabled => {
        if (active && !receivedEvent) {
          setReduced(enabled);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
      subscription.remove();
    };
  }, []);
  return <MotionContext value={reduced}>{children}</MotionContext>;
}

const icons = {
  scan: require('./icons/scan.png'),
  map: require('./icons/map.png'),
  call: require('./icons/call.png'),
  back: require('./icons/back.png'),
  next: require('./icons/next.png'),
};

export function Icon({
  name,
  primary = false,
}: {
  name: keyof typeof icons;
  primary?: boolean;
}) {
  const { colors } = useTheme();
  const tint = primary ? colors.yellowInk : name === 'next' ? colors.muted : colors.ink;
  const size = name === 'next' ? 18 : name === 'back' ? 20 : 22;
  return (
    <Image
      accessible={false}
      source={icons[name]}
      style={{
        width: size,
        height: size,
        tintColor: tint,
      }}
    />
  );
}

type ButtonVariant =
  | 'raised'
  | 'primary'
  | 'primaryLong'
  | 'primaryMap'
  | 'primaryHuge'
  | 'small'
  | 'choice'
  | 'link'
  | 'back';

interface ButtonProps {
  label: string;
  onPress: () => void;
  variant?: ButtonVariant;
  busy?: boolean;
  disabled?: boolean;
  checked?: boolean;
  trailingLabel?: string;
  icon?: keyof typeof icons;
  /** State colour (founder, 03/12/2026): a coloured outline and the same colour as light behind. */
  tone?: ButtonTone;
  /** Fills the height its row gives it, so buttons of different kinds side by side line up. */
  stretch?: boolean;
  style?: StyleProp<ViewStyle>;
}

type ButtonTone = 'danger' | 'success';

// Raised and pressed glow per tone and theme. Light keeps the neutral depth under the colour.
const toneGlow: Record<ButtonTone, Record<'light' | 'dark', [string, string]>> = {
  danger: {
    light: [
      '0 1px 2px rgba(24,24,27,.08), 0 6px 16px -4px rgba(225,29,72,.45), 0 12px 24px -10px rgba(225,29,72,.35)',
      '0 1px 3px rgba(225,29,72,.35)',
    ],
    dark: ['0 0 18px -2px rgba(251,113,133,.5)', '0 0 8px -2px rgba(251,113,133,.45)'],
  },
  success: {
    light: [
      '0 1px 2px rgba(24,24,27,.08), 0 6px 16px -4px rgba(21,128,61,.42), 0 12px 24px -10px rgba(21,128,61,.32)',
      '0 1px 3px rgba(21,128,61,.35)',
    ],
    dark: ['0 0 18px -2px rgba(74,222,128,.45)', '0 0 8px -2px rgba(74,222,128,.4)'],
  },
};

export function Button({
  label,
  onPress,
  variant = 'raised',
  busy = false,
  disabled = false,
  checked,
  trailingLabel,
  icon,
  tone,
  stretch = false,
  style,
}: ButtonProps) {
  const { scheme, colors } = useTheme();
  const buttonStyles = buttonStylesByTheme[scheme];
  const dark = scheme === 'dark';
  const [motion] = useState(() => {
    const progress = new Animated.Value(0);
    return {
      progress,
      scale: progress.interpolate({
        inputRange: [0, 1],
        outputRange: [1, 0.97],
      }),
      raised: progress.interpolate({ inputRange: [0, 1], outputRange: [1, 0] }),
    };
  });
  const reduced = useReducedMotion();
  const choice = variant === 'choice';
  const primary =
    variant === 'primary' ||
    variant === 'primaryLong' ||
    variant === 'primaryMap' ||
    variant === 'primaryHuge' ||
    (choice && checked === true);
  const flat = variant === 'link' || variant === 'back';
  const animateShadow = !dark && !reduced && !flat && !legacyShadow;
  const glow = tone && !primary && !flat ? toneGlow[tone][scheme] : null;
  const raisedShadow = glow ? glow[0] : primary ? shadows.yellow : shadows.raised;
  const sunkShadow = glow ? glow[1] : primary ? shadows.yellowPressed : shadows.pressed;
  const animate = (toValue: number) => {
    if (!reduced) {
      Animated.timing(motion.progress, {
        toValue,
        duration: 120,
        easing: Easing.bezier(0.2, 0, 0, 1),
        useNativeDriver: true,
        isInteraction: false,
      }).start();
    }
  };

  useEffect(() => {
    if (reduced || busy || disabled) {
      motion.progress.setValue(0);
    }
  }, [reduced, busy, disabled, motion]);

  return (
    <Animated.View
      style={[style, !reduced && { transform: [{ scale: motion.scale }] }]}
    >
      <Pressable
        accessibilityLabel={label}
        accessibilityRole={choice ? 'radio' : 'button'}
        accessibilityState={{
          disabled: disabled || busy,
          busy,
          ...(choice ? { checked } : {}),
        }}
        disabled={disabled || busy}
        onPress={onPress}
        onPressIn={() => animate(1)}
        onPressOut={() => animate(0)}
        style={({ pressed }) => [
          buttonStyles.base,
          stretch && buttonStyles.stretch,
          !flat && buttonStyles.raised,
          primary && buttonStyles.primary,
          choice && buttonStyles.choice,
          trailingLabel && buttonStyles.withTrailingLabel,
          variant === 'primaryLong' && buttonStyles.primaryLong,
          variant === 'primaryHuge' && buttonStyles.primaryHuge,
          variant === 'small' && buttonStyles.small,
          flat && buttonStyles.flat,
          variant === 'back' && buttonStyles.back,
          pressed &&
            !flat &&
            (primary ? buttonStyles.primaryPressed : buttonStyles.pressed),
          !flat &&
            !dark &&
            !animateShadow && {
              boxShadow: pressed ? sunkShadow : raisedShadow,
            },
          pressed && flat && buttonStyles.flatPressed,
          glow && {
            borderWidth: 2,
            borderColor: tone === 'danger' ? colors.rose : colors.green,
          },
          glow && dark && { boxShadow: pressed ? sunkShadow : raisedShadow },
        ]}
      >
        {animateShadow && (
          <>
            <Animated.View
              pointerEvents="none"
              style={[
                buttonStyles.shadowLayer,
                choice && buttonStyles.choiceShadow,
                { boxShadow: raisedShadow, opacity: motion.raised },
              ]}
            />
            <Animated.View
              pointerEvents="none"
              style={[
                buttonStyles.shadowLayer,
                choice && buttonStyles.choiceShadow,
                { boxShadow: sunkShadow, opacity: motion.progress },
              ]}
            />
          </>
        )}
        {icon && <Icon name={icon} primary={dark && primary} />}
        <Text
          style={[
            buttonStyles.label,
            primary && !choice && buttonStyles.primaryLabel,
            choice && buttonStyles.choiceLabel,
            choice && checked && buttonStyles.checkedLabel,
            (variant === 'primaryLong' || variant === 'primaryMap') &&
              buttonStyles.longLabel,
            variant === 'primaryHuge' && buttonStyles.hugeLabel,
            variant === 'small' && buttonStyles.smallLabel,
            variant === 'link' && buttonStyles.linkLabel,
            variant === 'back' && buttonStyles.backLabel,
          ]}
        >
          {label}
        </Text>
        {trailingLabel && (
          <Text style={[buttonStyles.trailingLabel, primary && buttonStyles.checkedLabel]}>
            {trailingLabel}
          </Text>
        )}
      </Pressable>
    </Animated.View>
  );
}

export function Notice({
  children,
  action,
  danger,
  neutral,
  fullWidthAction,
}: React.PropsWithChildren<{
  action?: ButtonProps;
  danger?: boolean;
  neutral?: boolean;
  fullWidthAction?: boolean;
}>) {
  const { scheme, styles } = useTheme();
  const buttonStyles = buttonStylesByTheme[scheme];
  return (
    <View
      style={[
        buttonStyles.notice,
        danger && buttonStyles.noticeDanger,
        neutral && styles.panel,
      ]}
    >
      <Text accessibilityLiveRegion="polite" style={styles.body}>
        {children}
      </Text>
      {action && (
        <Button
          variant="small"
          {...action}
          style={!fullWidthAction && buttonStyles.noticeAction}
        />
      )}
    </View>
  );
}

export function ScreenFrame({
  children,
  order,
}: React.PropsWithChildren<{ order?: boolean }>) {
  const { scheme, styles } = useTheme();
  const buttonStyles = buttonStylesByTheme[scheme];
  return (
    <ScrollView
      style={styles.root}
      contentContainerStyle={[
        buttonStyles.content,
        order && buttonStyles.orderContent,
      ]}
      keyboardShouldPersistTaps="handled"
    >
      {children}
    </ScrollView>
  );
}

export function ThemeSwitch({ label }: { label: string }) {
  const { scheme, toggleTheme } = useTheme();
  const checked = scheme === 'dark';
  const reduced = useReducedMotion();
  const [motion] = useState(() => {
    const initial = checked ? 1 : 0;
    const slide = new Animated.Value(initial);
    const track = new Animated.Value(initial);
    const knob = new Animated.Value(initial);
    const iconTransform = new Animated.Value(initial);
    const iconOpacity = new Animated.Value(initial);
    const starScale = new Animated.Value(initial);
    const starOpacity = new Animated.Value(initial);
    const inputRange = [0, 1];

    return {
      slide,
      track,
      knob,
      iconTransform,
      iconOpacity,
      starScale,
      starOpacity,
      translateX: slide.interpolate({ inputRange, outputRange: [0, 38] }),
      trackColor: track.interpolate({
        inputRange,
        outputRange: ['#e2dfd6', switchYellow],
      }),
      knobColor: knob.interpolate({
        inputRange,
        outputRange: ['#ffffff', switchDark],
      }),
      sunRotation: iconTransform.interpolate({
        inputRange,
        outputRange: ['0deg', '90deg'],
      }),
      sunScale: iconTransform.interpolate({
        inputRange,
        outputRange: [1, 0.4],
      }),
      sunOpacity: iconOpacity.interpolate({ inputRange, outputRange: [1, 0] }),
      moonRotation: iconTransform.interpolate({
        inputRange,
        outputRange: ['-90deg', '0deg'],
      }),
      moonScale: iconTransform.interpolate({
        inputRange,
        outputRange: [0.4, 1],
      }),
      starSize: starScale.interpolate({ inputRange, outputRange: [0.2, 1] }),
    };
  });

  useLayoutEffect(() => {
    const toValue = checked ? 1 : 0;
    const transitions = [
      { value: motion.slide, duration: 280, easing: switchOvershoot },
      { value: motion.track, duration: 260, easing: switchColorEase },
      { value: motion.knob, duration: 260, easing: switchEase },
      { value: motion.iconTransform, duration: 320, easing: switchOvershoot },
      { value: motion.iconOpacity, duration: 180, easing: switchEase },
      {
        value: motion.starScale,
        duration: 260,
        easing: starOvershoot,
        delay: 80,
      },
      {
        value: motion.starOpacity,
        duration: 220,
        easing: switchEase,
        delay: 80,
      },
    ];

    if (reduced) {
      transitions.forEach(({ value }) => value.setValue(toValue));
      return;
    }

    const transition = Animated.parallel(
      transitions.map(({ value, ...timing }) =>
        Animated.timing(value, {
          ...timing,
          toValue,
          useNativeDriver: true,
          isInteraction: false,
        }),
      ),
    );
    transition.start();
    return () => transition.stop();
  }, [checked, reduced, motion]);

  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="switch"
      accessibilityState={{ checked }}
      onPress={() => {
        toggleTheme();
        Vibration.vibrate(10);
      }}
      style={switchStyles.target}
    >
      {({ pressed }) => (
        <View
          pointerEvents="none"
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={StyleSheet.absoluteFill}
        >
          <Animated.View
            style={[switchStyles.track, { backgroundColor: motion.trackColor }]}
          >
            {[
              switchStyles.firstStar,
              switchStyles.secondStar,
              switchStyles.thirdStar,
            ].map(star => (
              <Animated.View
                key={star.left}
                style={[
                  switchStyles.star,
                  star,
                  {
                    opacity: motion.starOpacity,
                    transform: [{ scale: motion.starSize }],
                  },
                ]}
              />
            ))}
          </Animated.View>
          <Animated.View
            style={[
              switchStyles.knob,
              {
                backgroundColor: motion.knobColor,
                transform: [
                  { translateX: motion.translateX },
                  { scale: pressed ? 0.9 : 1 },
                ],
              },
            ]}
          >
            <Animated.View
              needsOffscreenAlphaCompositing
              style={[
                switchStyles.icon,
                {
                  opacity: motion.iconOpacity,
                  transform: [
                    { rotate: motion.moonRotation },
                    { scale: motion.moonScale },
                  ],
                },
              ]}
            >
              <View style={switchStyles.moonDisk}>
                <Animated.View
                  style={[
                    switchStyles.moonCutout,
                    { backgroundColor: motion.knobColor },
                  ]}
                />
              </View>
            </Animated.View>
            <Animated.View
              style={[
                switchStyles.icon,
                {
                  opacity: motion.sunOpacity,
                  transform: [
                    { rotate: motion.sunRotation },
                    { scale: motion.sunScale },
                  ],
                },
              ]}
            >
              <View style={switchStyles.sunRing} />
              {sunRayAngles.map(angle => (
                <View
                  key={angle}
                  style={[
                    StyleSheet.absoluteFill,
                    { transform: [{ rotate: angle }] },
                  ]}
                >
                  <View style={switchStyles.sunRay} />
                </View>
              ))}
            </Animated.View>
          </Animated.View>
        </View>
      )}
    </Pressable>
  );
}

const switchYellow = '#facc15';
const switchDark = '#18181b';
const sunInk = '#16150f';
const switchEase = Easing.bezier(0.25, 0.1, 0.25, 1);
const switchColorEase = Easing.bezier(0.2, 0, 0, 1);
const switchOvershoot = Easing.bezier(0.34, 1.3, 0.64, 1);
const starOvershoot = Easing.bezier(0.34, 1.56, 0.64, 1);
const sunRayAngles = [
  '0deg',
  '45deg',
  '90deg',
  '135deg',
  '180deg',
  '225deg',
  '270deg',
  '315deg',
];

const switchStyles = StyleSheet.create({
  target: { width: 76, height: 48, flexShrink: 0 },
  track: {
    position: 'absolute',
    top: 7,
    left: 0,
    right: 0,
    height: 34,
    borderRadius: 17,
    overflow: 'hidden',
    boxShadow: 'inset 0 1px 2px rgba(24,24,27,0.12)',
  },
  star: { position: 'absolute', borderRadius: 2, backgroundColor: switchDark },
  firstStar: { left: 12, top: 9, width: 3, height: 3 },
  secondStar: { left: 20, top: 20, width: 2, height: 2 },
  thirdStar: { left: 29, top: 11, width: 2, height: 2 },
  knob: {
    position: 'absolute',
    top: 9,
    left: 4,
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
    boxShadow:
      '0 1px 3px rgba(24,24,27,0.28), 0 2px 6px -2px rgba(24,24,27,0.2)',
    elevation: legacyShadow ? 2 : undefined,
  },
  icon: {
    position: 'absolute',
    width: 18,
    height: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sunRing: {
    width: 8,
    height: 8,
    borderRadius: 4,
    borderWidth: 1.6,
    borderColor: sunInk,
  },
  sunRay: {
    position: 'absolute',
    top: 1,
    left: 8.2,
    width: 1.6,
    height: 3.2,
    borderRadius: 0.8,
    backgroundColor: sunInk,
  },
  moonDisk: {
    position: 'absolute',
    top: 1.8,
    left: 1.8,
    width: 14.4,
    height: 14.4,
    borderRadius: 7.2,
    backgroundColor: switchYellow,
    overflow: 'hidden',
  },
  moonCutout: {
    position: 'absolute',
    top: -3.4,
    left: 4.9,
    width: 12.9,
    height: 12.9,
    borderRadius: 6.45,
  },
});

const buttonStylesByTheme = createThemedStyles((colors, dark) => StyleSheet.create({
  content: {
    flexGrow: 1,
    paddingTop: 14,
    paddingHorizontal: 18,
    paddingBottom: 18,
    gap: 14,
  },
  orderContent: { paddingTop: 6, gap: 10 },
  base: {
    minHeight: 52,
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: controlRadius,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  stretch: { flexGrow: 1 },
  raised: {
    backgroundColor: colors.surface,
    ...(dark
      ? { borderWidth: 1, borderColor: colors.border }
      : { elevation: legacyShadow ? 4 : undefined }),
  },
  shadowLayer: {
    ...StyleSheet.absoluteFill,
    borderRadius: controlRadius,
  },
  primary: {
    minHeight: 60,
    backgroundColor: colors.yellow,
    paddingHorizontal: 14,
  },
  primaryLong: { minHeight: 64, paddingHorizontal: 16 },
  primaryHuge: { minHeight: 76 },
  pressed: {
    backgroundColor: colors.pressed,
    elevation: !dark && legacyShadow ? 1 : undefined,
  },
  primaryPressed: {
    backgroundColor: colors.yellowPressed,
    elevation: 0,
  },
  small: { minHeight: 48, paddingHorizontal: 14 },
  choice: {
    minHeight: 50,
    paddingHorizontal: 16,
    borderRadius: 12,
    justifyContent: 'flex-start',
  },
  choiceShadow: { borderRadius: 12 },
  choiceLabel: { textAlign: 'left' },
  withTrailingLabel: { minHeight: 52, justifyContent: 'space-between' },
  trailingLabel: { color: colors.muted, fontSize: 13, fontWeight: '700' },
  checkedLabel: { color: colors.yellowInk },
  flat: { minHeight: 48, paddingHorizontal: 8 },
  flatPressed: { backgroundColor: colors.pressed },
  back: { gap: 4, paddingLeft: 0, paddingRight: 10 },
  label: {
    flexShrink: 1,
    fontSize: 16,
    lineHeight: 21,
    textAlign: 'center',
    fontWeight: '600',
    color: colors.ink,
  },
  primaryLabel: {
    fontSize: 18,
    lineHeight: 23,
    fontWeight: '700',
    color: colors.yellowInk,
  },
  longLabel: { fontSize: 17, lineHeight: 21 },
  hugeLabel: { fontSize: 22, lineHeight: 28, fontWeight: '800' },
  smallLabel: { fontSize: 14, lineHeight: 19 },
  linkLabel: {
    fontSize: 14,
    lineHeight: 19,
    fontWeight: '500',
    color: colors.muted,
    textDecorationLine: 'underline',
  },
  backLabel: { fontSize: 15, lineHeight: 20 },
  notice: {
    paddingVertical: 14,
    paddingHorizontal: 16,
    borderRadius: panelRadius,
    backgroundColor: colors.warnTint,
    ...(dark ? { borderWidth: 1, borderColor: colors.yellow } : null),
    gap: 12,
  },
  noticeDanger: {
    backgroundColor: colors.badTint,
    ...(dark ? { borderColor: colors.rose } : null),
  },
  noticeAction: { alignSelf: 'flex-start', maxWidth: '100%' },
}));
