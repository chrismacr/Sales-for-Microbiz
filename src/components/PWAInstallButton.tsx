import { useState } from 'react';
import { Download, Monitor, Share, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  variant?: 'sidebar' | 'header';
  onInstalled?: () => void;
}

export function PWAInstallButton({
  variant = 'sidebar',
  onInstalled,
}: PWAInstallButtonProps) {
  const { isInstallable, isInstalled, isIOS, isInIframe, install } = usePWAInstall();
  const [showHelpModal, setShowHelpModal] = useState(false);

  if (isInstalled) return null;

  const handleClick = async () => {
    if (isInstallable) {
      const accepted = await install();
      if (accepted) {
        onInstalled?.();
      }
      return;
    }
    setShowHelpModal(true);
  };

  const buttonClasses =
    variant === 'sidebar'
      ? 'w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg transition-colors'
      : 'inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg transition-colors whitespace-nowrap shrink-0';

  return (
    <>
      <button type="button" onClick={handleClick} className={buttonClasses}>
        <Download className="w-3.5 h-3.5 shrink-0" />
        <span>Install App</span>
      </button>

      {showHelpModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4"
          onClick={() => setShowHelpModal(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="pwa-install-title"
            className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4 mb-4">
              <div className="flex items-center gap-2.5">
                {isIOS ? (
                  <Share className="w-5 h-5 text-blue-700 shrink-0" />
                ) : (
                  <Monitor className="w-5 h-5 text-blue-700 shrink-0" />
                )}
                <h3 id="pwa-install-title" className="text-base font-bold text-slate-900">
                  Install Sales for Microbiz
                </h3>
              </div>
              <button
                type="button"
                aria-label="Close install instructions"
                onClick={() => setShowHelpModal(false)}
                className="p-1 text-slate-400 hover:text-slate-700 rounded-md"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {isIOS ? (
              <ol className="list-decimal pl-5 space-y-2.5 text-sm text-slate-600 leading-relaxed">
                <li>
                  Open this app directly in <span className="font-semibold text-slate-900">Safari</span>.
                </li>
                <li>
                  Tap the <span className="font-semibold text-slate-900">Share</span> button in the Safari toolbar.
                </li>
                <li>
                  Choose <span className="font-semibold text-slate-900">Add to Home Screen</span>, then tap{' '}
                  <span className="font-semibold text-slate-900">Add</span>.
                </li>
              </ol>
            ) : (
              <div className="space-y-3 text-sm text-slate-600 leading-relaxed">
                {isInIframe && (
                  <p className="rounded-lg border border-blue-200 bg-blue-50 px-3.5 py-2.5 text-xs text-blue-900">
                    Browsers block app installation inside an embedded preview frame. Open your app URL
                    in its own Windows Chrome or Edge tab to trigger the one-click installer.
                  </p>
                )}
                <ol className="list-decimal pl-5 space-y-2">
                  <li>
                    Open <span className="font-semibold text-slate-900">Sales for Microbiz</span> in a
                    standalone <span className="font-semibold text-slate-900">Microsoft Edge</span> or{' '}
                    <span className="font-semibold text-slate-900">Google Chrome</span> tab on Windows.
                  </li>
                  <li>
                    Click <span className="font-semibold text-slate-900">Install App</span> here, or click
                    the install icon on the right side of the browser address bar.
                  </li>
                  <li>
                    Once installed, it runs in its own Windows desktop window, appears in your Start Menu,
                    and keeps your synced inventory available offline.
                  </li>
                </ol>
              </div>
            )}

            <div className="mt-6 flex justify-end">
              <button
                type="button"
                onClick={() => setShowHelpModal(false)}
                className="px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors"
              >
                Got it
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
