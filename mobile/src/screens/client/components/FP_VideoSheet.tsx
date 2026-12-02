/**
 * The prototype's `videoSheet(i)` — the video detail bottom sheet, shared by Home, Videos and
 * Search so all three open exactly the same panel.
 *
 * Real playback happens through `FP_VideoPlayer` whenever the CMS has a video asset attached to
 * the record; tapping "Start video" / "Resume video" opens the video in a full-screen player
 * modal and automatically seeks to the saved progress.
 */
import React, { useEffect, useState } from 'react';
import { Modal, Pressable, StatusBar, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { Video } from '@firon/shared';
import {
  FP_BottomSheet,
  FP_Button,
  FP_CmsText,
  FP_Thumb,
  FP_VideoPlayer,
} from '../../../components';
import { useContent } from '../../../cms/ContentProvider';
import { FP_COLORS, FP_SPACING, FP_TYPE } from '../../../theme';

export interface FP_VideoSheetProps {
  video: Video | null;
  visible: boolean;
  onClose: () => void;
  onStart: (video: Video) => void;
  onToggleFavorite: (video: Video) => void;
  favoriteBusy?: boolean;
}

export const FP_VideoSheet: React.FC<FP_VideoSheetProps> = ({
  video,
  visible,
  onClose,
  onStart,
  onToggleFavorite,
  favoriteBusy = false,
}) => {
  const { t } = useContent();
  const insets = useSafeAreaInsets();
  const [playerOpen, setPlayerOpen] = useState(false);

  useEffect(() => {
    if (!visible) {
      setPlayerOpen(false);
    }
  }, [visible, video?.id]);

  if (!video) {
    return <FP_BottomSheet visible={false} onClose={onClose} />;
  }

  const handleStartPress = () => {
    if (video.videoUrl) {
      setPlayerOpen(true);
    }
    onStart(video);
  };

  const pct = Math.round((video.progress ?? 0) * 100);
  const metaParts = [video.category, video.durationLabel].filter(Boolean) as string[];
  if (pct > 0) {
    metaParts.push(t('videos.watched_suffix', { pct }));
  }

  return (
    <>
      <FP_BottomSheet visible={visible && !playerOpen} onClose={onClose}>
        <Text style={FP_TYPE.sheetTitle}>{video.title}</Text>
        <Text style={[FP_TYPE.sub, styles.meta]}>{metaParts.join(' · ')}</Text>

        <View style={styles.media}>
          {video.videoUrl && !playerOpen ? (
            <FP_VideoPlayer
              uri={video.videoUrl}
              videoId={video.id}
              initialProgress={video.progress}
              durationLabel={video.durationLabel}
              height={190}
            />
          ) : (
            <FP_Thumb
              gradientIndex={video.gradientIndex}
              thumbnailUrl={video.thumbnailUrl}
              height={190}
              durationLabel={video.durationLabel}
              progress={video.progress}
              onPress={handleStartPress}
            />
          )}
        </View>

        {video.videoUrl ? null : (
          <FP_CmsText k="videos.no_source" variant="tiny" style={styles.noSource} />
        )}

        <FP_CmsText k="videos.sheet_blurb" variant="sub" style={styles.blurb} />

        <FP_Button
          title={t(video.progress > 0 ? 'videos.cta_resume' : 'videos.cta_start')}
          onPress={handleStartPress}
          style={styles.cta}
        />
        <FP_Button
          variant="ghost"
          loading={favoriteBusy}
          title={t(video.favorite ? 'videos.cta_fav_remove' : 'videos.cta_fav_add')}
          onPress={() => onToggleFavorite(video)}
          style={styles.ctaGhost}
        />
      </FP_BottomSheet>

      <Modal
        visible={playerOpen && !!video.videoUrl}
        animationType="fade"
        statusBarTranslucent
        onRequestClose={() => setPlayerOpen(false)}
      >
        <StatusBar barStyle="light-content" />
        <View style={[styles.playerScreen, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
          <View style={styles.playerHeader}>
            <Text style={styles.playerTitle} numberOfLines={1}>
              {video.title}
            </Text>
            <Pressable
              onPress={() => setPlayerOpen(false)}
              style={styles.closeBtn}
              hitSlop={12}
              accessibilityRole="button"
              accessibilityLabel="Close video"
            >
              <Text style={styles.closeText}>✕</Text>
            </Pressable>
          </View>

          {playerOpen && video.videoUrl ? (
            <FP_VideoPlayer
              uri={video.videoUrl}
              videoId={video.id}
              initialProgress={video.progress}
              durationLabel={video.durationLabel}
              autoPlay
              resizeMode="contain"
              fullBleed
            />
          ) : null}
        </View>
      </Modal>
    </>
  );
};

const styles = StyleSheet.create({
  meta: { marginTop: FP_SPACING.sm },
  media: { marginTop: FP_SPACING.lg },
  noSource: { marginTop: FP_SPACING.sm },
  blurb: { marginTop: FP_SPACING.lg },
  cta: { marginTop: FP_SPACING.xl },
  ctaGhost: { marginTop: FP_SPACING.md },
  playerScreen: {
    flex: 1,
    backgroundColor: '#000',
  },
  playerHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: FP_SPACING.lg,
    paddingVertical: FP_SPACING.md,
  },
  playerTitle: {
    flex: 1,
    color: '#fff',
    fontSize: 16,
    fontWeight: '600',
    marginRight: FP_SPACING.md,
  },
  closeBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: 'rgba(255,255,255,0.14)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeText: {
    color: '#fff',
    fontSize: 16,
    fontWeight: '600',
  },
});

export default FP_VideoSheet;
