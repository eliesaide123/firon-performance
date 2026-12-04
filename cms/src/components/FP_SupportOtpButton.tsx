import { Clock, Copy, KeyRound, Mail, RefreshCw, Trash2 } from 'lucide-react';
import { useState } from 'react';
import type { FormEvent } from 'react';
import { isFPError } from '@firon/shared';
import { useAuth } from '../context/AuthContext.jsx';
import { useSupportOtp } from '../context/SupportOtpContext.jsx';
import FP_Badge from './FP_Badge';
import FP_Button from './FP_Button';
import FP_Drawer from './FP_Drawer';
import FP_IconButton from './FP_IconButton';
import FP_Row from './FP_Row';
import FP_Segmented from './FP_Segmented';
import FP_Textbox from './FP_Textbox';
import { useToast } from './FP_ToastProvider';

interface OtpEntry {
  id: string;
  userId: string;
  name: string;
  email: string;
  role: string;
  purpose?: 'reset' | 'verify';
  code: string;
  expiresAtMs: number;
  ttlMinutes?: number;
  ttlSeconds: number;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PURPOSE_OPTIONS = [
  { value: 'reset' as const, label: 'Reset password' },
  { value: 'verify' as const, label: 'Verify account' },
];
const EXPIRY_PRESETS = [1, 2, 5, 10];

function formatCountdown(remainingSec: number): string {
  const safe = Math.max(0, remainingSec);
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

/**
 * Admin-only topbar button + drawer for generating 1-minute password-reset OTPs
 * for clients by email. Shares live state with the `/otps` page.
 */
export default function FP_SupportOtpButton() {
  const { user } = useAuth();
  const toast = useToast();
  const {
    entries, now, activeCount, expiredCount,
    generateOtp, removeEntry, clearExpired,
  } = useSupportOtp();

  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState('');
  const [purpose, setPurpose] = useState<'reset' | 'verify'>('reset');
  const [ttlMinutes, setTtlMinutes] = useState('1');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [regeneratingKey, setRegeneratingKey] = useState<string | null>(null);

  if (user?.role !== 'admin') return null;

  const parsedMinutes = Number(ttlMinutes);
  const validMinutes = Number.isInteger(parsedMinutes) && parsedMinutes >= 1 && parsedMinutes <= 60;

  const requestOtp = async (
    targetEmail: string,
    targetPurpose: 'reset' | 'verify' = purpose,
    targetMinutes: number = parsedMinutes,
    isRegenerate = false,
  ) => {
    const clean = targetEmail.trim().toLowerCase();
    if (!EMAIL_RE.test(clean)) {
      setError('Enter a valid email address');
      return;
    }
    const mins = Number(targetMinutes);
    if (!Number.isInteger(mins) || mins < 1 || mins > 60) {
      setError('Expiration must be a whole number between 1 and 60 minutes');
      return;
    }
    setError(null);
    const regenKey = `${clean}:${targetPurpose}`;
    if (isRegenerate) setRegeneratingKey(regenKey);
    else setBusy(true);

    try {
      const entry = await generateOtp(clean, targetPurpose, mins);
      if (!isRegenerate) setEmail('');
      const label = entry.purpose === 'verify' ? 'Verify account' : 'Reset password';
      toast.success(`${label} OTP generated for ${entry.name}`, {
        sub: `Code ${entry.code} · expires in ${entry.ttlMinutes} min`,
      });
    } catch (err) {
      const msg = isFPError(err)
        ? err.message
        : (err as { message?: string })?.message || 'Could not generate OTP';
      setError(msg);
    } finally {
      setBusy(false);
      setRegeneratingKey(null);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void requestOtp(email, purpose, parsedMinutes, false);
  };

  const copyCode = async (entry: OtpEntry) => {
    try {
      await navigator.clipboard.writeText(entry.code);
      toast.success(`Copied ${entry.code}`, { sub: entry.email });
    } catch {
      toast.info(`OTP: ${entry.code}`, { sub: entry.email });
    }
  };

  return (
    <>
      <div className="bell">
        <FP_IconButton
          icon={KeyRound}
          label={`Support Reset OTP${activeCount ? ` (${activeCount} active)` : ''}`}
          active={open}
          onPress={() => setOpen(true)}
        />
        {activeCount > 0 ? <span className="bell__count">{activeCount}</span> : null}
      </div>

      <FP_Drawer
        open={open}
        onClose={() => setOpen(false)}
        title="Support OTPs"
        sub="Generate a 4-digit verify or reset code for any client or personal trainer with custom expiration."
      >
        <form onSubmit={handleSubmit} noValidate>
          <FP_Segmented
            fullWidth
            value={purpose}
            onChange={(val) => setPurpose(val as 'reset' | 'verify')}
            options={PURPOSE_OPTIONS}
          />
          <div className="mt3">
            <FP_Textbox
              label="User email address"
              placeholder="user@email.com"
              leftIcon={Mail}
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                if (error) setError(null);
              }}
              error={error ?? undefined}
              autoFocus
            />
          </div>
          <div className="mt3">
            <FP_Textbox
              label="Expires in (minutes)"
              type="number"
              min={1}
              max={60}
              step={1}
              leftIcon={Clock}
              value={ttlMinutes}
              onChange={(e) => {
                setTtlMinutes(e.target.value);
                if (error) setError(null);
              }}
            />
            <FP_Row className="mt2" style={{ gap: '6px', flexWrap: 'wrap' }}>
              {EXPIRY_PRESETS.map((m) => (
                <FP_Button
                  key={m}
                  size="sm"
                  variant={String(m) === String(ttlMinutes) ? 'primary' : 'ghost'}
                  onPress={() => {
                    setTtlMinutes(String(m));
                    if (error) setError(null);
                  }}
                >
                  {m} min
                </FP_Button>
              ))}
            </FP_Row>
          </div>
          <FP_Button
            type="submit"
            fullWidth
            className="mt3"
            icon={KeyRound}
            loading={busy}
          >
            {purpose === 'verify'
              ? `Generate Verify OTP (${validMinutes ? parsedMinutes : 1} min)`
              : `Generate Reset OTP (${validMinutes ? parsedMinutes : 1} min)`}
          </FP_Button>
        </form>

        <div className="mt4">
          <FP_Row between className="mb2">
            <span className="small muted">
              {entries.length
                ? `Active codes: ${activeCount} · Total: ${entries.length}`
                : 'No OTPs generated yet'}
            </span>
            {expiredCount > 0 ? (
              <FP_Button variant="ghost" size="sm" onPress={clearExpired}>
                Clear expired ({expiredCount})
              </FP_Button>
            ) : null}
          </FP_Row>

          {!entries.length ? (
            <div
              className="muted small"
              style={{
                padding: '16px',
                borderRadius: '10px',
                border: '1px dashed var(--border)',
                textAlign: 'center',
              }}
            >
              Enter a client or personal trainer&apos;s email above to generate a 1-minute reset
              OTP. You can hold multiple active OTPs at the same time.
            </div>
          ) : (
            <div className="col" style={{ gap: '10px' }}>
              {entries.map((entry) => {
                const remainingMs = Math.max(0, entry.expiresAtMs - now);
                const remainingSec = Math.ceil(remainingMs / 1000);
                const expired = remainingSec <= 0;
                const urgent = !expired && remainingSec <= 15;
                const pct = Math.min(100, Math.max(0, (remainingMs / (entry.ttlSeconds * 1000)) * 100));

                return (
                  <div
                    key={entry.id}
                    style={{
                      padding: '12px 14px',
                      borderRadius: '12px',
                      border: `1px solid ${expired ? 'var(--border)' : urgent ? 'var(--danger, #e5484d)' : 'var(--accent)'}`,
                      background: 'var(--surface-2, rgba(255,255,255,0.03))',
                      opacity: expired ? 0.65 : 1,
                    }}
                  >
                    <FP_Row between>
                      <div style={{ minWidth: 0 }}>
                        <FP_Row style={{ gap: '6px', alignItems: 'center', flexWrap: 'wrap' }}>
                          <span className="strong" style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                            {entry.name}
                          </span>
                          {entry.role ? (
                            <FP_Badge tone={entry.role === 'trainer' ? 'accent' : 'muted'}>
                              {entry.role === 'trainer' ? 'Trainer' : entry.role === 'admin' ? 'Admin' : 'Client'}
                            </FP_Badge>
                          ) : null}
                          <FP_Badge tone={entry.purpose === 'verify' ? 'ok' : 'warn'}>
                            {entry.purpose === 'verify' ? 'Verify' : 'Reset'}
                          </FP_Badge>
                        </FP_Row>
                        <div className="muted tiny" style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                          {entry.email}
                        </div>
                      </div>
                      <FP_IconButton
                        small
                        icon={Trash2}
                        label={`Remove ${entry.email}`}
                        onPress={() => removeEntry(entry.id)}
                      />
                    </FP_Row>

                    <FP_Row between className="mt3" style={{ alignItems: 'center', gap: '10px' }}>
                      <div
                        style={{
                          fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                          fontSize: '24px',
                          fontWeight: 800,
                          letterSpacing: '0.28em',
                          textDecoration: expired ? 'line-through' : 'none',
                        }}
                      >
                        {entry.code}
                      </div>

                      <FP_Badge tone={expired ? 'muted' : urgent ? 'danger' : 'ok'}>
                        <Clock size={12} style={{ marginRight: 4, verticalAlign: '-2px' }} />
                        {expired ? 'Expired' : formatCountdown(remainingSec)}
                      </FP_Badge>
                    </FP_Row>

                    <div
                      style={{
                        height: '4px',
                        borderRadius: '999px',
                        background: 'var(--border)',
                        overflow: 'hidden',
                        marginTop: '10px',
                      }}
                    >
                      <div
                        style={{
                          height: '100%',
                          width: `${pct}%`,
                          background: expired
                            ? 'var(--muted)'
                            : urgent
                              ? 'var(--danger, #e5484d)'
                              : 'var(--accent)',
                          transition: 'width 0.35s linear',
                        }}
                      />
                    </div>

                    <FP_Row className="mt3" style={{ gap: '8px' }}>
                      <FP_Button
                        size="sm"
                        variant="ghost"
                        icon={Copy}
                        disabled={expired}
                        onPress={() => void copyCode(entry)}
                      >
                        Copy
                      </FP_Button>
                      <FP_Button
                        size="sm"
                        variant="ghost"
                        icon={RefreshCw}
                        loading={regeneratingKey === `${entry.email}:${entry.purpose || 'reset'}`}
                        onPress={() => void requestOtp(
                          entry.email,
                          entry.purpose || 'reset',
                          entry.ttlMinutes || Math.max(1, Math.round((entry.ttlSeconds || 60) / 60)),
                          true,
                        )}
                      >
                        Regenerate
                      </FP_Button>
                    </FP_Row>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </FP_Drawer>
    </>
  );
}
