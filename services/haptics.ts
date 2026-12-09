import { Haptics, ImpactStyle, NotificationType } from '@capacitor/haptics';

export const triggerHaptic = async (type: 'light' | 'medium' | 'heavy' | 'selection' | 'success' | 'warning' = 'light') => {
  try {
    if (type === 'selection') {
      await Haptics.selectionChanged();
      return;
    }

    if (type === 'success') {
      await Haptics.notification({ type: NotificationType.Success });
      return;
    }

    if (type === 'warning') {
      await Haptics.notification({ type: NotificationType.Warning });
      return;
    }

    const styleMap = {
      light: ImpactStyle.Light,
      medium: ImpactStyle.Medium,
      heavy: ImpactStyle.Heavy,
    };

    await Haptics.impact({ style: styleMap[type] || ImpactStyle.Light });
  } catch {
    // Fallback to Web Vibration API if Capacitor Haptics fails or is not natively available
    try {
      if (typeof window !== 'undefined' && 'navigator' in window && typeof navigator.vibrate === 'function') {
        const vibrationDurations = {
          light: 10,
          medium: 20,
          heavy: 40,
          selection: 8,
          success: [15, 50, 15],
          warning: [30, 60, 30],
        };
        navigator.vibrate(vibrationDurations[type] || 10);
      }
    } catch {
      // Graceful silence if vibration is disabled or unsupported
    }
  }
};
