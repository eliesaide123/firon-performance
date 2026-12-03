import React, { useCallback, useEffect, useState } from 'react';
import { StyleSheet, Text } from 'react-native';
import { api } from '@firon/shared';
import tokenStore from '../auth/tokenStore';
import socketManager from '../realtime/socket';
import { FP_SPACING, FP_TYPE } from '../theme';
import FP_BottomSheet from './FP_BottomSheet';
import FP_Button from './FP_Button';
import FP_Textbox from './FP_Textbox';
import { useToast } from './FP_ToastProvider';

export interface FP_ChangePasswordSheetProps {
  visible: boolean;
  onClose: () => void;
}

/**
 * Shared "Change password" bottom sheet for signed-in clients and trainers.
 * Calls `PUT /api/profile/password` and persists the freshly issued token pair
 * (because the server bumps `tokenVersion`) so the session stays alive.
 */
export const FP_ChangePasswordSheet: React.FC<FP_ChangePasswordSheetProps> = ({
  visible,
  onClose,
}) => {
  const { toast } = useToast();
  const [currentPassword, setCurrentPassword] = useState('');
  const [nextPassword, setNextPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (visible) {
      setCurrentPassword('');
      setNextPassword('');
      setConfirmPassword('');
      setError(null);
    }
  }, [visible]);

  const submit = useCallback(async () => {
    if (!currentPassword) {
      setError('Enter your current password');
      return;
    }
    if (nextPassword.length < 6) {
      setError('New password must be at least 6 characters');
      return;
    }
    if (nextPassword !== confirmPassword) {
      setError('New passwords do not match');
      return;
    }

    setError(null);
    setSaving(true);
    try {
      const res = await api.profile.changePassword({
        currentPassword,
        password: nextPassword,
      });
      if (res?.accessToken && res?.refreshToken) {
        await tokenStore.set({
          accessToken: res.accessToken,
          refreshToken: res.refreshToken,
        });
        socketManager.connect(res.accessToken);
      }
      onClose();
      toast('Password updated');
    } catch {
      // clientProxy already raises the server error alert (e.g. wrong current password).
    } finally {
      setSaving(false);
    }
  }, [confirmPassword, currentPassword, nextPassword, onClose, toast]);

  return (
    <FP_BottomSheet visible={visible} onClose={saving ? () => undefined : onClose}>
      <Text style={FP_TYPE.sheetTitle}>Change password</Text>
      <Text style={[FP_TYPE.sub, styles.sub]}>
        Enter your current password and choose a new one.
      </Text>

      <FP_Textbox
        label="Current password"
        placeholder="••••••••"
        secure
        value={currentPassword}
        onChangeText={text => {
          setCurrentPassword(text);
          setError(null);
        }}
        containerStyle={styles.firstField}
      />
      <FP_Textbox
        label="New password"
        placeholder="At least 6 characters"
        secure
        value={nextPassword}
        onChangeText={text => {
          setNextPassword(text);
          setError(null);
        }}
      />
      <FP_Textbox
        label="Confirm new password"
        placeholder="Re-enter new password"
        secure
        value={confirmPassword}
        onChangeText={text => {
          setConfirmPassword(text);
          setError(null);
        }}
        error={error}
      />

      <FP_Button
        title="Update password"
        loading={saving}
        onPress={() => void submit()}
        style={styles.cta}
      />
    </FP_BottomSheet>
  );
};

const styles = StyleSheet.create({
  sub: { marginTop: FP_SPACING.xs },
  firstField: { marginTop: FP_SPACING.lg },
  cta: { marginTop: FP_SPACING.xl },
});

export default FP_ChangePasswordSheet;
