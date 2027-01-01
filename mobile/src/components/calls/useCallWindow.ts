import { useMemo, useState } from "react";
import { Animated, PanResponder, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

// Keep the same corner when the window rotates or the video tile changes size.
export function useCallWindow(width: number, height: number, top: number, bottom: number, startLow = false) {
  const screen = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [corner, setCorner] = useState({ right: true, low: startLow });
  const left = insets.left + 12;
  const right = Math.max(left, screen.width - insets.right - width - 12);
  const high = insets.top + top;
  const low = Math.max(high, screen.height - insets.bottom - bottom - height);

  return useMemo(() => {
    const x = corner.right ? right : left;
    const y = corner.low ? low : high;
    const offset = new Animated.ValueXY();
    const clamp = (dx: number, dy: number) => ({
      x: Math.min(right, Math.max(left, x + dx)) - x,
      y: Math.min(low, Math.max(high, y + dy)) - y,
    });
    const reset = () => offset.setValue({ x: 0, y: 0 });
    const responder = PanResponder.create({
      onMoveShouldSetPanResponderCapture: (_, g) => Math.hypot(g.dx, g.dy) > 6,
      onPanResponderGrant: () => offset.stopAnimation(),
      onPanResponderMove: (_, g) => offset.setValue(clamp(g.dx, g.dy)),
      onPanResponderTerminate: reset,
      onPanResponderRelease: (_, g) => {
        const move = clamp(g.dx, g.dy);
        const next = { right: x + move.x >= (left + right) / 2, low: y + move.y >= (high + low) / 2 };
        if (next.right !== corner.right || next.low !== corner.low) setCorner(next);
        else Animated.spring(offset, { toValue: { x: 0, y: 0 }, useNativeDriver: false, overshootClamping: true }).start();
      },
    });
    return {
      handlers: responder.panHandlers,
      style: { position: "absolute" as const, left: x, top: y, width, height, transform: offset.getTranslateTransform() },
    };
  }, [corner, width, height, left, right, high, low]);
}
