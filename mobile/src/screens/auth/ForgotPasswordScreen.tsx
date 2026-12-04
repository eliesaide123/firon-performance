/**
 * Forgot password — email-only, support-assisted OTP reset flow.
 *
 * Client enters the email they signed up with → `forgotPassword()` → OTP screen
 * where they enter the 4-digit 1-minute OTP provided by support.
 */
import React, { useCallback, useState } from 'react';
import { StyleSheet } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import {
  FP_Button,
  FP_Label,
  FP_Screen,
  FP_Textbox,
} from '../../components';
import { useAuth } from '../../auth/AuthProvider';
import { useContent } from '../../cms/ContentProvider';
import log from '../../log';
import { FP_COLORS } from '../../theme';
import type { RootStackParamList } from '../../navigation/types';
import FP_AuthHeader from './components/FP_AuthHeader';
import { isEmail } from './validation';

type Props = NativeStackScreenProps<RootStackParamList, 'Forgot'>;

export const ForgotPasswordScreen: React.FC<Props> = ({ navigation }) => {
  const { t } = useContent();
  const { forgotPassword } = useAuth();

  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = useCallback(async () => {
    const trimmed = email.trim().toLowerCase();
    if (!isEmail(trimmed)) {
      setError(t('auth.register.err_email'));
      return;
    }
    setError(null);

    setBusy(true);
    try {
      const destination = await forgotPassword({ identifier: trimmed, channel: 'email' });
      navigation.replace('Otp', {
        destination,
        purpose: 'reset',
        channel: 'email',
        // The raw email is what `verify-otp` looks the user up by when there is no userId.
        identifier: trimmed,
      });
    } catch (err) {
      log.info('forgot-password failed', (err as { code?: string }).code);
    } finally {
      setBusy(false);
    }
  }, [email, forgotPassword, navigation, t]);

  return (
    <FP_Screen testID="screen-forgot">
      <FP_AuthHeader
        titleKey="auth.forgot.title"
        subtitleKey="auth.forgot.subtitle"
        onBack={() => navigation.goBack()}
      />

      <FP_Textbox
        guestAllowed
        testID="forgot-identifier"
        label={t('auth.register.email_label')}
        placeholder={t('auth.register.email_ph')}
        value={email}
        onChangeText={value => {
          setEmail(value);
          if (error) setError(null);
        }}
        error={error}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="email-address"
        textContentType="emailAddress"
        returnKeyType="go"
        onSubmitEditing={() => void submit()}
        containerStyle={styles.field}
      />

      <FP_Label style={styles.supportNote}>
        Ask support for your 4-digit reset OTP after entering your email.
      </FP_Label>

      <FP_Button
        guestAllowed
        testID="forgot-submit"
        title="Continue"
        loading={busy}
        onPress={() => void submit()}
        style={styles.submit}
      />
    </FP_Screen>
  );
};

const styles = StyleSheet.create({
  field: { marginTop: 16 },
  supportNote: { marginTop: 12, fontSize: 12, color: FP_COLORS.muted, lineHeight: 18 },
  submit: { marginTop: 20 },
});

export default ForgotPasswordScreen;
