import { AlertCircle, ArrowUpDown, BarChart3, FolderSync, Layers } from 'lucide-react';
import { PWAInstallButton } from './PWAInstallButton';

interface SignedOutLandingProps {
  onSignIn: () => void;
  isSigningIn: boolean;
  notice: string | null;
}

export function SignedOutLanding({
  onSignIn,
  isSigningIn,
  notice,
}: SignedOutLandingProps) {
  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <header className="w-full border-b border-slate-200 bg-white">
        <div className="max-w-6xl mx-auto px-6 h-16 flex items-center justify-between gap-8">
          <span className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
            Sales for Microbiz
          </span>
          <div className="flex items-center gap-4 shrink-0">
            <span className="text-xs text-slate-500 whitespace-nowrap shrink-0 hidden sm:inline">
              Google Drive DBF Sync · Read-Only Access
            </span>
            <PWAInstallButton variant="header" />
          </div>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center px-6 py-12">
        <div className="w-full max-w-5xl grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
          {/* Left column: Value proposition & DBF coverage */}
          <div className="lg:col-span-7 space-y-6">
            <p className="text-xs font-medium text-blue-700 tracking-wide">
              Inventory Operations Workspace
            </p>
            <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 leading-tight">
              Real-time stock visibility and ABC turnover from your Microbiz DBF files.
            </h1>
            <p className="text-base text-slate-600 leading-relaxed max-w-xl">
              Connect your Google Drive folder with read-only permission to automatically parse{' '}
              <span className="font-mono text-sm text-slate-800">product.dbf</span>,{' '}
              <span className="font-mono text-sm text-slate-800">invoice.dbf</span>, and{' '}
              <span className="font-mono text-sm text-slate-800">po_hi.dbf</span> into live stock
              ledgers, supplier vs. department/loss breakdowns, and exportable reports.
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
              <div className="bg-white border border-slate-200 rounded-lg p-4">
                <div className="flex items-center gap-2.5 text-slate-900 font-semibold text-sm mb-1">
                  <Layers className="w-4 h-4 text-blue-700 shrink-0" />
                  Live Stock &amp; Cost Valuation
                </div>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Track on-hand quantities, unit costs, retail margins, and low-stock alerts directly
                  from product.dbf.
                </p>
              </div>

              <div className="bg-white border border-slate-200 rounded-lg p-4">
                <div className="flex items-center gap-2.5 text-slate-900 font-semibold text-sm mb-1">
                  <BarChart3 className="w-4 h-4 text-blue-700 shrink-0" />
                  Revenue ABC &amp; Turnover
                </div>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Customizable A/B/C revenue cutoffs, annualized turnover ratios, days on hand, and
                  CSV/PDF exports.
                </p>
              </div>

              <div className="bg-white border border-slate-200 rounded-lg p-4">
                <div className="flex items-center gap-2.5 text-slate-900 font-semibold text-sm mb-1">
                  <ArrowUpDown className="w-4 h-4 text-blue-700 shrink-0" />
                  Receipts, Transfers &amp; Losses
                </div>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Classify vendors as Supplier, Department (at cost), Breakage, or Theft across
                  po_hi.dbf records.
                </p>
              </div>

              <div className="bg-white border border-slate-200 rounded-lg p-4">
                <div className="flex items-center gap-2.5 text-slate-900 font-semibold text-sm mb-1">
                  <FolderSync className="w-4 h-4 text-blue-700 shrink-0" />
                  Read-Only Drive Sync
                </div>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Your master DBF files in Google Drive are never modified. Snapshots sync privately
                  to your account.
                </p>
              </div>
            </div>
          </div>

          {/* Right column: Sign in card */}
          <div className="lg:col-span-5">
            <div className="bg-white border border-slate-200 rounded-xl p-8">
              <h2 className="text-xl font-bold text-slate-900 mb-2">
                Connect your Google account
              </h2>
              <p className="text-sm text-slate-600 leading-relaxed mb-6">
                Sign in with Google to authorize read-only access to your Microbiz Drive folder and
                load your saved dashboard settings.
              </p>

              {notice && (
                <div
                  role="alert"
                  className="mb-5 flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 px-3.5 py-3 text-xs text-red-800"
                >
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
                  <span>{notice}</span>
                </div>
              )}

              <button
                type="button"
                onClick={onSignIn}
                disabled={isSigningIn}
                className="gsi-material-button w-full"
              >
                <div className="gsi-material-button-content-wrapper">
                  <div className="gsi-material-button-icon">
                    <svg
                      version="1.1"
                      xmlns="http://www.w3.org/2000/svg"
                      viewBox="0 0 48 48"
                      style={{ display: 'block' }}
                    >
                      <path
                        fill="#EA4335"
                        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                      />
                      <path
                        fill="#4285F4"
                        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                      />
                      <path
                        fill="#FBBC05"
                        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                      />
                      <path
                        fill="#34A853"
                        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                      />
                      <path fill="none" d="M0 0h48v48H0z" />
                    </svg>
                  </div>
                  <span>{isSigningIn ? 'Connecting to Google...' : 'Sign in with Google'}</span>
                </div>
              </button>

              <div className="mt-6 pt-5 border-t border-slate-200 space-y-2 text-xs text-slate-500">
                <p className="font-medium text-slate-700">How your data is handled:</p>
                <p>Google Drive (Read-Only) — browse folders and read .dbf inventory tables.</p>
                <p>Local Browser Storage — settings, vendor classifications, and parsed snapshots stay on this device.</p>
              </div>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
