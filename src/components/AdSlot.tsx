import React, { useEffect, useRef } from 'react';
import { ADSENSE_SLOT_REGEX, useAdSense } from '../context/AdSenseContext';

declare global {
  interface Window {
    adsbygoogle?: unknown[];
  }
}

export type AdPlacement = 'dashboard' | 'library' | 'archive';

interface AdSlotProps {
  placement: AdPlacement;
  className?: string;
}

/**
 * Policy-compliant responsive Google AdSense container.
 * Renders NOTHING unless:
 *  1) Admin has explicitly confirmed Google AdSense approval (isApproved === true)
 *  2) A valid Publisher ID (ca-pub-XXXXXXXXXXXXXXXX) is configured
 *  3) A numeric Ad Unit Slot ID is configured for this placement
 * Never renders fake ads, placeholders, or intrusive overlays near buttons/tests/MCQs.
 */
export function AdSlot({ placement, className = '' }: AdSlotProps) {
  const { settings, isAdSenseActive } = useAdSense();
  const insRef = useRef<HTMLModElement | null>(null);
  const pushedKeyRef = useRef<string>('');

  const slotId =
    placement === 'dashboard'
      ? settings.dashboardSlotId
      : placement === 'library'
        ? settings.librarySlotId
        : settings.archiveSlotId;

  const hasValidSlot = Boolean(slotId && ADSENSE_SLOT_REGEX.test(slotId));
  const shouldRender = isAdSenseActive && hasValidSlot;
  const renderKey = `${settings.publisherId}:${slotId || ''}`;

  useEffect(() => {
    if (!shouldRender || !insRef.current) return;
    if (pushedKeyRef.current === renderKey) return;

    try {
      (window.adsbygoogle = window.adsbygoogle || []).push({});
      pushedKeyRef.current = renderKey;
    } catch {
      // AdSense script may still be initializing or blocked by a browser extension
    }
  }, [shouldRender, renderKey]);

  if (!shouldRender) {
    return null;
  }

  return (
    <aside
      aria-label="Advertisement"
      className={`my-6 pt-4 border-t border-slate-200/60 dark:border-violet-500/15 ${className}`}
    >
      <div className="glass-card rounded-2xl p-3 sm:p-4 overflow-hidden">
        <p className="text-[10px] font-medium uppercase tracking-wider text-slate-400 dark:text-violet-300/60 mb-2 text-center">
          Advertisement
        </p>
        <div className="min-h-[90px] w-full flex items-center justify-center">
          <ins
            ref={insRef}
            className="adsbygoogle"
            style={{ display: 'block', width: '100%' }}
            data-ad-client={settings.publisherId}
            data-ad-slot={slotId}
            data-ad-format="auto"
            data-full-width-responsive="true"
          />
        </div>
      </div>
    </aside>
  );
}
