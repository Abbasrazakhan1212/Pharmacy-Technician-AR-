import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { doc, onSnapshot, serverTimestamp, setDoc } from 'firebase/firestore';
import { useAuth } from './AuthContext';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import type { AdSenseSettings } from '../types';

export const ADSENSE_PUBLISHER_REGEX = /^ca-pub-\d{16}$/;
export const ADSENSE_SLOT_REGEX = /^\d{6,20}$/;

interface AdSenseContextValue {
  settings: AdSenseSettings;
  isValidPublisherId: boolean;
  isAdSenseActive: boolean;
  loading: boolean;
  saveAdSenseSettings: (next: {
    publisherId: string;
    isApproved: boolean;
    dashboardSlotId: string;
    librarySlotId: string;
    archiveSlotId: string;
  }) => Promise<void>;
}

const ENV_PUBLISHER_ID = String(import.meta.env.VITE_ADSENSE_PUBLISHER_ID || '').trim();
const ENV_APPROVED = String(import.meta.env.VITE_ADSENSE_APPROVED || 'false').toLowerCase() === 'true';

const DEFAULT_SETTINGS: AdSenseSettings = {
  publisherId: ENV_PUBLISHER_ID,
  isApproved: ENV_APPROVED,
  dashboardSlotId: '',
  librarySlotId: '',
  archiveSlotId: '',
};

const AdSenseContext = createContext<AdSenseContextValue>({
  settings: DEFAULT_SETTINGS,
  isValidPublisherId: false,
  isAdSenseActive: false,
  loading: false,
  saveAdSenseSettings: async () => {},
});

export function AdSenseProvider({ children }: { children: React.ReactNode }) {
  const { user, isAdmin } = useAuth();
  const [settings, setSettings] = useState<AdSenseSettings>(DEFAULT_SETTINGS);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const docRef = doc(db, 'settings', 'adsense');
    const unsub = onSnapshot(
      docRef,
      (snap) => {
        if (snap.exists()) {
          const data = snap.data() as Partial<AdSenseSettings>;
          setSettings({
            publisherId: String(data.publisherId ?? ENV_PUBLISHER_ID).trim(),
            isApproved: Boolean(data.isApproved),
            dashboardSlotId: String(data.dashboardSlotId || '').trim(),
            librarySlotId: String(data.librarySlotId || '').trim(),
            archiveSlotId: String(data.archiveSlotId || '').trim(),
            updatedBy: data.updatedBy,
            updatedAt: data.updatedAt,
          });
        } else {
          setSettings(DEFAULT_SETTINGS);
        }
        setLoading(false);
      },
      () => {
        // Keep safe defaults if offline or not yet provisioned
        setLoading(false);
      },
    );

    return () => unsub();
  }, []);

  const isValidPublisherId = useMemo(
    () => ADSENSE_PUBLISHER_REGEX.test(settings.publisherId),
    [settings.publisherId],
  );

  const isAdSenseActive = Boolean(settings.isApproved && isValidPublisherId);

  // Inject official Google AdSense script ONLY when Admin explicitly marks AdSense approved and ID is valid
  useEffect(() => {
    const scriptId = 'google-adsense-script';
    const existing = document.getElementById(scriptId) as HTMLScriptElement | null;

    if (!isAdSenseActive) {
      if (existing) existing.remove();
      return;
    }

    const expectedSrc = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${encodeURIComponent(settings.publisherId)}`;
    if (existing && existing.src === expectedSrc) {
      return;
    }
    if (existing) existing.remove();

    const script = document.createElement('script');
    script.id = scriptId;
    script.async = true;
    script.src = expectedSrc;
    script.crossOrigin = 'anonymous';
    document.head.appendChild(script);
  }, [isAdSenseActive, settings.publisherId]);

  const saveAdSenseSettings = async (next: {
    publisherId: string;
    isApproved: boolean;
    dashboardSlotId: string;
    librarySlotId: string;
    archiveSlotId: string;
  }) => {
    if (!user || !isAdmin) {
      throw new Error('Admin sign-in is required to update AdSense settings.');
    }

    const cleanPub = next.publisherId.trim();
    if (cleanPub && !ADSENSE_PUBLISHER_REGEX.test(cleanPub)) {
      throw new Error('Publisher ID must match format ca-pub-XXXXXXXXXXXXXXXX (16 digits).');
    }
    if (next.isApproved && !cleanPub) {
      throw new Error('Enter a valid Publisher ID before enabling approved AdSense delivery.');
    }

    const cleanSlots = {
      dashboardSlotId: next.dashboardSlotId.trim().slice(0, 40),
      librarySlotId: next.librarySlotId.trim().slice(0, 40),
      archiveSlotId: next.archiveSlotId.trim().slice(0, 40),
    };

    for (const [label, val] of Object.entries(cleanSlots)) {
      if (val && !ADSENSE_SLOT_REGEX.test(val)) {
        throw new Error(`Invalid numeric Ad Slot ID in ${label}. Use digits from Google AdSense.`);
      }
    }

    try {
      await setDoc(doc(db, 'settings', 'adsense'), {
        publisherId: cleanPub.slice(0, 40),
        isApproved: Boolean(next.isApproved),
        dashboardSlotId: cleanSlots.dashboardSlotId,
        librarySlotId: cleanSlots.librarySlotId,
        archiveSlotId: cleanSlots.archiveSlotId,
        updatedBy: user.uid,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'settings/adsense');
    }
  };

  return (
    <AdSenseContext.Provider
      value={{
        settings,
        isValidPublisherId,
        isAdSenseActive,
        loading,
        saveAdSenseSettings,
      }}
    >
      {children}
    </AdSenseContext.Provider>
  );
}

export function useAdSense() {
  return useContext(AdSenseContext);
}
