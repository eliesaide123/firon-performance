import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api } from '@firon/shared';

const SupportOtpContext = createContext(null);

/**
 * Holds admin-generated 1-minute support OTPs in memory across CMS route
 * navigation so both the dedicated `/otps` page and the topbar quick-drawer
 * stay in sync with live countdown timers.
 */
export default function FP_SupportOtpProvider({ children }) {
  const [entries, setEntries] = useState([]);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!entries.length) return undefined;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [entries.length]);

  const generateOtp = useCallback(async (email, purpose = 'reset', ttlMinutes = 1) => {
    const clean = String(email || '').trim().toLowerCase();
    const safePurpose = purpose === 'verify' ? 'verify' : 'reset';
    const parsed = Number(ttlMinutes);
    const safeMinutes = Number.isFinite(parsed) && parsed >= 1 && parsed <= 60
      ? Math.round(parsed)
      : 1;
    const res = await api.users.generateOtp({
      email: clean,
      purpose: safePurpose,
      ttlMinutes: safeMinutes,
    });
    const issuedNow = Date.now();
    const ttlSeconds = Number(res.ttlSeconds || safeMinutes * 60);
    const serverExpiry = Date.parse(res.expiresAt);
    const expiresAtMs = Number.isFinite(serverExpiry)
      ? serverExpiry
      : issuedNow + ttlSeconds * 1000;

    const entry = {
      id: `${res.userId}-${safePurpose}-${issuedNow}`,
      userId: res.userId,
      name: res.name || res.email,
      email: res.email,
      role: res.role,
      purpose: res.purpose || safePurpose,
      code: res.code,
      expiresAtMs,
      ttlMinutes: Number(res.ttlMinutes || safeMinutes),
      ttlSeconds,
    };

    setNow(issuedNow);
    setEntries((prev) => [
      entry,
      ...prev.filter((item) => item.email !== entry.email || item.purpose !== entry.purpose),
    ]);
    return entry;
  }, []);

  const removeEntry = useCallback((id) => {
    setEntries((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const clearExpired = useCallback(() => {
    const t = Date.now();
    setEntries((prev) => prev.filter((item) => item.expiresAtMs > t));
  }, []);

  const activeCount = useMemo(
    () => entries.filter((e) => e.expiresAtMs > now).length,
    [entries, now],
  );

  const value = useMemo(
    () => ({
      entries,
      now,
      activeCount,
      expiredCount: entries.length - activeCount,
      generateOtp,
      removeEntry,
      clearExpired,
    }),
    [entries, now, activeCount, generateOtp, removeEntry, clearExpired],
  );

  return (
    <SupportOtpContext.Provider value={value}>
      {children}
    </SupportOtpContext.Provider>
  );
}

export function useSupportOtp() {
  const ctx = useContext(SupportOtpContext);
  if (!ctx) throw new Error('useSupportOtp must be used inside FP_SupportOtpProvider');
  return ctx;
}
