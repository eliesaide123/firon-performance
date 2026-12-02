/**
 * `react-native-video` wrapper.
 *
 * Reports playback position back to the API through the shared proxy so "Continue watching"
 * and the progress bars stay accurate — throttled, and with `showAlert: false` so a dropped
 * progress ping never interrupts playback with a dialog.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import Video, { type OnProgressData, type VideoRef } from 'react-native-video';
import { api } from '@firon/shared';
import { FP_COLORS, FP_RADIUS } from '../theme';
import FP_Icon from './FP_Icon';
import { useGuestGate } from '../guest/GuestGateProvider';
import log from '../log';

export interface FP_VideoPlayerProps {
  /** Absolute media URL. When null the player renders its poster/placeholder only. */
  uri: string | null;
  /** Video id — when given, progress is reported to the API. */
  videoId?: string;
  /** 0..1 resume point. */
  initialProgress?: number;
  durationLabel?: string;
  autoPlay?: boolean;
  height?: number;
  resizeMode?: 'cover' | 'contain';
  fullBleed?: boolean;
  onProgressChange?: (progress: number) => void;
  onEnd?: () => void;
  guestAllowed?: boolean;
  testID?: string;
}

/** Report at most once per second so short 6–7s clips always save accurate resume position. */
const PROGRESS_INTERVAL_MS = 1000;

export const FP_VideoPlayer: React.FC<FP_VideoPlayerProps> = ({
  uri,
  videoId,
  initialProgress = 0,
  durationLabel,
  autoPlay = false,
  height = 200,
  resizeMode = 'cover',
  fullBleed = false,
  onProgressChange,
  onEnd,
  guestAllowed,
  testID,
}) => {
  const ref = useRef<VideoRef>(null);
  const lastReport = useRef(0);
  const latestPos = useRef<{ progress: number; secondsWatched: number } | null>(null);
  const durationRef = useRef(0);
  const startProgressRef = useRef(initialProgress);
  const needsResume = startProgressRef.current > 0 && startProgressRef.current < 0.98;
  const pendingResumeRef = useRef(needsResume);
  const hasPlayedRef = useRef(false);

  // Stay paused for the brief initial metadata load when resuming so ExoPlayer never plays
  // from 0:00 before we set native `source.startPosition` (which bypasses Fabric's broken seekCmd).
  const [resumeStartMs, setResumeStartMs] = useState<number>(0);
  const [playing, setPlaying] = useState(autoPlay && !needsResume);
  const [buffering, setBuffering] = useState(needsResume);
  const [failed, setFailed] = useState(false);
  const { isGuest, gate } = useGuestGate();

  const playingRef = useRef(playing);
  playingRef.current = playing;
  const onProgressChangeRef = useRef(onProgressChange);
  onProgressChangeRef.current = onProgressChange;
  const videoIdRef = useRef(videoId);
  videoIdRef.current = videoId;
  const isGuestRef = useRef(isGuest);
  isGuestRef.current = isGuest;

  // Stable source reference; updates at most once when `resumeStartMs` is computed from real duration.
  const videoSource = useMemo(
    () => (uri ? { uri, ...(resumeStartMs > 0 ? { startPosition: resumeStartMs } : {}) } : undefined),
    [uri, resumeStartMs],
  );

  useEffect(() => {
    if (autoPlay && !pendingResumeRef.current) {
      setPlaying(true);
    }
  }, [autoPlay]);

  const flushProgress = useCallback(
    (progress: number, secondsWatched: number) => {
      onProgressChangeRef.current?.(progress);
      if (!videoIdRef.current || isGuestRef.current) return;
      // Fire-and-forget; the endpoint is declared with showAlert:false in @firon/shared.
      api.videos
        .setProgress(videoIdRef.current, { progress, secondsWatched })
        .catch(() => undefined);
    },
    [],
  );

  // Save the latest watched timestamp ONLY on actual unmount.
  useEffect(() => {
    return () => {
      if (latestPos.current) {
        const { progress, secondsWatched } = latestPos.current;
        latestPos.current = null;
        if (videoIdRef.current && !isGuestRef.current) {
          api.videos
            .setProgress(videoIdRef.current, { progress, secondsWatched })
            .catch(() => undefined);
        }
      }
    };
  }, []);

  const togglePlay = useCallback(() => {
    if (isGuest && !guestAllowed) {
      gate('video');
      return;
    }
    setPlaying(value => !value);
  }, [isGuest, guestAllowed, gate]);

  const handleProgress = useCallback(
    ({ currentTime, seekableDuration }: OnProgressData) => {
      if (!playingRef.current || pendingResumeRef.current) return;
      const total = seekableDuration || durationRef.current;
      if (!total) return;
      hasPlayedRef.current = true;
      const progress = Math.min(1, Math.max(0, currentTime / total));
      const secondsWatched = Math.round(currentTime);
      latestPos.current = { progress, secondsWatched };

      const now = Date.now();
      if (now - lastReport.current < PROGRESS_INTERVAL_MS) return;
      lastReport.current = now;
      flushProgress(progress, secondsWatched);
    },
    [flushProgress],
  );

  if (!uri) {
    return (
      <View
        testID={testID}
        style={[fullBleed ? styles.fullFrame : [styles.frame, { height }], styles.center]}
      >
        <Text style={styles.placeholder}>No video attached yet</Text>
      </View>
    );
  }

  return (
    <View
      testID={testID}
      style={fullBleed ? styles.fullFrame : [styles.frame, { height }]}
    >
      <Video
        key={`${uri}-${resumeStartMs}`}
        ref={ref}
        source={videoSource}
        style={StyleSheet.absoluteFill}
        paused={!playing}
        resizeMode={resizeMode}
        controls={fullBleed || playing}
        controlsStyles={{
          seekIncrementMS: 2000,
          hideSeekBar: false,
          hideForward: false,
          hideRewind: false,
        }}
        progressUpdateInterval={500}
        onProgress={handleProgress}
        onBuffer={({ isBuffering }) => setBuffering(isBuffering)}
        onLoad={({ duration }) => {
          durationRef.current = duration;
          if (pendingResumeRef.current && duration > 0) {
            pendingResumeRef.current = false;
            const targetSec = Math.min(
              startProgressRef.current * duration,
              Math.max(0, duration - 0.5),
            );
            const targetMs = Math.round(targetSec * 1000);
            if (targetMs > 100) {
              setResumeStartMs(targetMs);
            }
            if (autoPlay) {
              setPlaying(true);
            }
            setBuffering(false);
          } else {
            pendingResumeRef.current = false;
            setBuffering(false);
          }
        }}
        onError={error => {
          log.warn('video error', error);
          setFailed(true);
          setBuffering(false);
        }}
        onEnd={() => {
          setPlaying(false);
          if (!hasPlayedRef.current) return;
          const total = Math.round(durationRef.current);
          latestPos.current = null;
          flushProgress(1, total);
          onEnd?.();
        }}
        ignoreSilentSwitch="ignore"
        playInBackground={false}
      />

      {failed ? (
        <View style={[StyleSheet.absoluteFill, styles.center, styles.scrim]}>
          <Text style={styles.placeholder}>This video could not be played</Text>
        </View>
      ) : null}

      {buffering ? (
        <View style={[StyleSheet.absoluteFill, styles.center]} pointerEvents="none">
          <ActivityIndicator color={FP_COLORS.accent} />
        </View>
      ) : null}

      {!fullBleed && !playing && !buffering && !failed ? (
        <Pressable
          style={[StyleSheet.absoluteFill, styles.center]}
          onPress={togglePlay}
          accessibilityRole="button"
          accessibilityLabel="Play video"
        >
          <View style={styles.playBubble}>
            <FP_Icon name="play" size={18} color={FP_COLORS.onAccent} />
          </View>
        </Pressable>
      ) : null}

      {durationLabel && !playing ? (
        <View style={styles.duration} pointerEvents="none">
          <Text style={styles.durationText}>{durationLabel}</Text>
        </View>
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  frame: {
    borderRadius: FP_RADIUS.thumb,
    overflow: 'hidden',
    backgroundColor: FP_COLORS.surface3,
  },
  fullFrame: {
    flex: 1,
    width: '100%',
    backgroundColor: '#000',
  },
  center: { alignItems: 'center', justifyContent: 'center' },
  scrim: { backgroundColor: 'rgba(0,0,0,0.55)' },
  placeholder: { color: FP_COLORS.muted, fontSize: 13 },
  playBubble: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: 'rgba(255,255,255,0.9)',
    alignItems: 'center',
    justifyContent: 'center',
    paddingLeft: 3,
  },
  duration: {
    position: 'absolute',
    bottom: 8,
    right: 8,
    backgroundColor: 'rgba(0,0,0,0.65)',
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 7,
  },
  durationText: { color: '#fff', fontSize: 11, fontWeight: '600' },
});

export default FP_VideoPlayer;
