import { usePWAInstallContext } from '../contexts/PWAInstallContext';

export function usePWAInstall() {
  const ctx = usePWAInstallContext();
  return {
    isInstallable: ctx.isInstallable,
    isInstalled: ctx.isInstalled,
    isIOS: ctx.isIOS,
    isIOSSafari: ctx.isIOSSafari,
    isAndroid: ctx.isAndroid,
    isDismissed: ctx.isDismissed,
    isBusy: ctx.isBusy,
    isMicBusy: ctx.isMicBusy,
    isInIframe: ctx.isInIframe,
    install: ctx.triggerDownloadApp,
    openSheet: ctx.openSheet,
    closeSheet: ctx.closeSheet,
    dismissForSevenDays: ctx.dismissForSevenDays,
    setBusyActivity: ctx.setBusyActivity,
  };
}
