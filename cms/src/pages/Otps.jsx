import { Clock, Copy, KeyRound, Mail, RefreshCw, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { isFPError } from '@firon/shared';
import {
  FP_Badge, FP_Button, FP_Card, FP_CardHead, FP_EmptyState,
  FP_IconButton, FP_Row, FP_Screen, FP_Segmented, FP_Textbox, useToast,
} from '../components/index.ts';
import { useSupportOtp } from '../context/SupportOtpContext.jsx';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PURPOSE_OPTIONS = [
  { value: 'reset', label: 'Reset password' },
  { value: 'verify', label: 'Verify account' },
];
const EXPIRY_PRESETS = [1, 2, 5, 10];

function formatCountdown(remainingSec) {
  const safe = Math.max(0, remainingSec);
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export default function Otps() {
  const toast = useToast();
  const {
    entries, now, activeCount, expiredCount,
    generateOtp, removeEntry, clearExpired,
  } = useSupportOtp();

  const [email, setEmail] = useState('');
  const [purpose, setPurpose] = useState('reset');
  const [ttlMinutes, setTtlMinutes] = useState('1');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [regeneratingKey, setRegeneratingKey] = useState(null);

  const parsedMinutes = Number(ttlMinutes);
  const validMinutes = Number.isInteger(parsedMinutes) && parsedMinutes >= 1 && parsedMinutes <= 60;

  const requestOtp = async (
    targetEmail,
    targetPurpose = purpose,
    targetMinutes = parsedMinutes,
    isRegenerate = false,
  ) => {
    const clean = String(targetEmail || '').trim().toLowerCase();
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
        : err?.message || 'Could not generate OTP';
      setError(msg);
    } finally {
      setBusy(false);
      setRegeneratingKey(null);
    }
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    void requestOtp(email, purpose, parsedMinutes, false);
  };

  const copyCode = async (entry) => {
    try {
      await navigator.clipboard.writeText(entry.code);
      toast.success(`Copied ${entry.code}`, { sub: entry.email });
    } catch {
      toast.info(`OTP: ${entry.code}`, { sub: entry.email });
    }
  };

  return (
    <FP_Screen>
      <div className="grid grid--2" style={{ alignItems: 'start', gap: '16px' }}>
        <FP_Card>
          <FP_CardHead
            title="Generate Support OTP"
            sub="Enter the email address a client or personal trainer signed up with and choose how long the 4-digit code stays valid."
          />

          <form onSubmit={handleSubmit} noValidate className="mt3">
            <FP_Segmented
              fullWidth
              value={purpose}
              onChange={setPurpose}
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
                large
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
              size="lg"
              className="mt4"
              icon={KeyRound}
              loading={busy}
            >
              {purpose === 'verify'
                ? `Generate Verify OTP (${validMinutes ? parsedMinutes : 1} min)`
                : `Generate Reset OTP (${validMinutes ? parsedMinutes : 1} min)`}
            </FP_Button>
          </form>

          <div className="muted small mt4" style={{ lineHeight: 1.5 }}>
            Works for clients and personal trainers. Share the 4-digit code with the user — you can
            hold multiple active OTPs at the same time, each with its own live countdown timer.
          </div>
        </FP_Card>

        <FP_Card>
          <FP_CardHead
            title={`Active OTPs${activeCount ? ` (${activeCount})` : ''}`}
            sub={entries.length ? `${entries.length} total generated in this session` : 'Generated codes appear here with live countdown timers'}
            action={expiredCount > 0 ? (
              <FP_Button variant="ghost" size="sm" onPress={clearExpired}>
                Clear expired ({expiredCount})
              </FP_Button>
            ) : null}
          />

          {!entries.length ? (
            <div className="mt3">
              <FP_EmptyState
                icon={KeyRound}
                title="No OTPs generated yet"
                body="Enter a client or personal trainer's email on the left to generate a 1-minute password reset OTP."
              />
            </div>
          ) : (
            <div className="col mt3" style={{ gap: '12px' }}>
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
                      padding: '14px 16px',
                      borderRadius: '12px',
                      border: `1px solid ${expired ? 'var(--border)' : urgent ? 'var(--danger, #e5484d)' : 'var(--accent)'}`,
                      background: 'var(--surface-2, rgba(255,255,255,0.03))',
                      opacity: expired ? 0.65 : 1,
                    }}
                  >
                    <FP_Row between>
                      <div style={{ minWidth: 0 }}>
                        <FP_Row style={{ gap: '6px', alignItems: 'center', flexWrap: 'wrap' }}>
                          <span className="strong">{entry.name}</span>
                          {entry.role ? (
                            <FP_Badge tone={entry.role === 'trainer' ? 'accent' : 'muted'}>
                              {entry.role === 'trainer' ? 'Trainer' : entry.role === 'admin' ? 'Admin' : 'Client'}
                            </FP_Badge>
                          ) : null}
                          <FP_Badge tone={entry.purpose === 'verify' ? 'ok' : 'warn'}>
                            {entry.purpose === 'verify' ? 'Verify account' : 'Reset password'}
                          </FP_Badge>
                        </FP_Row>
                        <div className="muted tiny">{entry.email}</div>
                      </div>
                      <FP_IconButton
                        small
                        icon={Trash2}
                        label={`Remove ${entry.email}`}
                        onPress={() => removeEntry(entry.id)}
                      />
                    </FP_Row>

                    <FP_Row between className="mt3" style={{ alignItems: 'center', gap: '12px' }}>
                      <div
                        style={{
                          fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                          fontSize: '28px',
                          fontWeight: 800,
                          letterSpacing: '0.28em',
                          textDecoration: expired ? 'line-through' : 'none',
                        }}
                      >
                        {entry.code}
                      </div>

                      <FP_Badge tone={expired ? 'muted' : urgent ? 'danger' : 'ok'}>
                        <Clock size={13} style={{ marginRight: 5, verticalAlign: '-2px' }} />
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
                        Copy code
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
        </FP_Card>
      </div>
    </FP_Screen>
  );
}
