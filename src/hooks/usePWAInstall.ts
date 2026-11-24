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
    hasApkFile: ctx.hasApkFile,
    apkSizeBytes: ctx.apkSizeBytes,
    apkUrl: ctx.apkUrl,
    apkMimeType: ctx.apkMimeType,
    directDownloadUrl: ctx.directDownloadUrl,
    directDownloadFilename: ctx.directDownloadFilename,
    install: ctx.triggerDownloadApp,
    notifyDownloadStarted: ctx.notifyDownloadStarted,
    refreshApkStatus: ctx.refreshApkStatus,
    openSheet: ctx.openSheet,
    closeSheet: ctx.closeSheet,
    dismissForSevenDays: ctx.dismissForSevenDays,
    setBusyActivity: ctx.setBusyActivity,
  };
}
