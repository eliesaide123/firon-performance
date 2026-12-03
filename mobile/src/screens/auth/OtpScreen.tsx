/**
 * OTP — the prototype's `otp` screen.
 *
 * 4 boxes with auto-advance and backspace-to-previous (`FP_OtpInput`), the destination shown
 * through `t('auth.otp.subtitle', { dest })`, a resend link, Verify, and the demo-code hint
 * (`1234` is always accepted outside production — CONTRACT §3.6).
 *
 * `purpose: 'verify'` — a successful verify signs the user in, so there is nothing to navigate:
 * the session change makes `RootNavigator` reset onto the right tabs (or Onboarding).
 * `purpose: 'reset'` — the server returns a `resetToken`, which we hand to ResetPassword.
 */
import React, { useCallback, useState } from 'react';
import { StyleSheet } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import {
  FP_Button,
  FP_FieldError,
  FP_Label,
  FP_OtpInput,
  FP_Screen,
  useToast,
} from '../../components';
import { useAuth } from '../../auth/AuthProvider';
import { useContent } from '../../cms/ContentProvider';
import log from '../../log';
import { FP_COLORS } from '../../theme';
import type { RootStackParamList } from '../../navigation/types';
import FP_AuthHeader from './components/FP_AuthHeader';

type Props = NativeStackScreenProps<RootStackParamList, 'Otp'>;

const CODE_LENGTH = 4;

export const OtpScreen: React.FC<Props> = ({ navigation, route }) => {
  const { userId, destination, purpose, identifier } = route.params;
  const { t } = useContent();
  const { verifyOtp } = useAuth();
  const { toast } = useToast();

  const [code, setCode] = useState('');
  const [invalid, setInvalid] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = useCallback(
    async (candidate?: string) => {
      const value = candidate ?? code;
      if (value.length < CODE_LENGTH) {
        setInvalid(true);
        setError(t('auth.otp.err_code'));
        return;
      }
      setInvalid(false);
      setError(null);

      setBusy(true);
      try {
        const res = await verifyOtp({
          userId,
          // With no userId (the reset flow) the server looks the account up by identifier.
          destination: userId ? undefined : identifier ?? destination,
          code: value,
          purpose,
        });

        if (purpose === 'reset') {
          if (!res.resetToken) {
            setInvalid(true);
            setError(t('common.error_generic'));
            return;
          }
          navigation.replace('ResetPassword', { resetToken: res.resetToken, identifier });
          return;
        }

        // purpose === 'verify': the user is signed in now. RootNavigator takes it from here.
        toast(t('auth.otp.toast_verified'));
      } catch (err) {
        setInvalid(true);
        setCode('');
        log.info('verify-otp failed', (err as { code?: string }).code);
      } finally {
        setBusy(false);
      }
    },
    [code, userId, identifier, destination, purpose, verifyOtp, navigation, toast, t],
  );

  const isReset = purpose === 'reset';
  const targetLabel = identifier ?? destination;

  return (
    <FP_Screen testID="screen-otp">
      <FP_AuthHeader titleKey="auth.otp.title" onBack={() => navigation.goBack()} />

      <FP_Label style={styles.resetSubtitle}>
        {isReset
          ? `Ask support for your 4-digit password reset OTP for ${targetLabel}.`
          : `Ask support for your 4-digit account verification OTP for ${targetLabel}.`}
      </FP_Label>

      <FP_OtpInput
        testID="otp-input"
        value={code}
        length={CODE_LENGTH}
        invalid={invalid}
        onChange={value => {
          setCode(value);
          if (invalid) {
            setInvalid(false);
            setError(null);
          }
        }}
        onComplete={value => void submit(value)}
        style={styles.otp}
      />
      <FP_FieldError message={error ?? ''} visible={Boolean(error)} />

      <FP_Label style={styles.supportHint}>
        Code expired or didn&apos;t receive one? Ask support to generate a new OTP.
      </FP_Label>

      <FP_Button
        guestAllowed
        testID="otp-submit"
        title={t('auth.otp.submit')}
        loading={busy}
        onPress={() => void submit()}
        style={styles.submit}
      />
    </FP_Screen>
  );
};

const styles = StyleSheet.create({
  resetSubtitle: { marginTop: 8, fontSize: 14, color: FP_COLORS.muted, lineHeight: 20 },
  otp: { marginTop: 20 },
  supportHint: { marginTop: 14, fontSize: 12, color: FP_COLORS.muted, textAlign: 'center', lineHeight: 18 },
  submit: { marginTop: 20 },
});

export default OtpScreen;
