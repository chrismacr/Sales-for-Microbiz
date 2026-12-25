import { WifiOff } from 'lucide-react';
import { useOnlineStatus } from '../hooks/useOnlineStatus';

export function OfflineIndicator() {
  const isOnline = useOnlineStatus();

  if (isOnline) return null;

  return (
    <div
      role="status"
      className="fixed bottom-4 left-4 z-50 flex items-center gap-2.5 rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs font-medium text-amber-950 shadow-sm"
    >
      <WifiOff className="w-4 h-4 text-amber-700 shrink-0" />
      <span>Offline mode — showing saved local inventory. Drive sync resumes when back online.</span>
    </div>
  );
}
