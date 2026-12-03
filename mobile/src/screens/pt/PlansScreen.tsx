/**
 * PT tab 2 — the prototype's `pt-builder` screen: `trainBuilder()`, `dietBuilder()`,
 * `mealEditSheet()` / `saveClientMeal()` / `removeClientMeal()` and, critically,
 * `syncBuilderFields()`.
 *
 * `syncBuilderFields` exists because the prototype re-rendered the whole screen whenever the
 * trainer switched client or tab. Here every in-progress edit lives in `drafts[clientId]`, so
 * switching away and back keeps it; `fpSyncDraft()` reproduces the prototype's normalisation
 * (blank name reverts to the seeded one, a non-positive number reverts to the seeded one) at
 * exactly the two moments the prototype called it.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import {
  api,
  type ClientDetail,
  type Exercise,
  type RosterEntry,
  type TrainingPlan,
} from '@firon/shared';
import {
  FP_Avatar,
  FP_Badge,
  FP_BottomSheet,
  FP_Button,
  FP_Card,
  FP_Chip,
  FP_ChipScroll,
  FP_CmsText,
  FP_Column,
  FP_EmptyState,
  FP_ErrorState,
  FP_Icon,
  FP_IconButton,
  FP_ListItem,
  FP_Row,
  FP_Screen,
  FP_ScreenTitle,
  FP_SearchInput,
  FP_Segmented,
  FP_Skeleton,
  FP_StickyHead,
  FP_Textbox,
} from '../../components';
import { useContent } from '../../cms/ContentProvider';
import { useToast } from '../../components/FP_ToastProvider';
import useResource from '../../store/useResource';
import queryCache, { QK } from '../../store/queryCache';
import { FP_COLORS, FP_SPACING } from '../../theme';
import FP_PtSectionHead from './components/FP_PtSectionHead';
import FP_PtSheetHead from './components/FP_PtSheetHead';
import { fpFirstName, fpGroupNumber, fpPositiveInt } from './ptUtils';

type BuilderKind = 'train' | 'diet';
const KINDS: readonly BuilderKind[] = ['train', 'diet'] as const;
const MEAL_SLOTS = ['Breakfast', 'Lunch', 'Snack', 'Pre-workout', 'Dinner'] as const;
const DAY_LABELS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;

/** The server sends `meals` (a count) where the shared DTO names `mealCount`. */
type RosterDietSummary = NonNullable<RosterEntry['dietPlanSummary']> & { meals?: number };

interface MealDraft {
  slot: string;
  food: string;
  kcal: number;
}

interface PickedExercise {
  exerciseId?: string;
  name: string;
  prescription?: string;
  sets?: number;
  reps?: number;
  weightKg?: number;
}

interface DayDraft {
  dayIndex: number;
  dayLabel: (typeof DAY_LABELS)[number];
  title: string;
  durationMin: string;
  exercises: PickedExercise[];
}

function fpEmptyDays(): DayDraft[] {
  return DAY_LABELS.map((dayLabel, dayIndex) => ({
    dayIndex,
    dayLabel,
    title: '',
    durationMin: '',
    exercises: [],
  }));
}

function fpCloneDays(days: DayDraft[]): DayDraft[] {
  return days.map(d => ({ ...d, exercises: d.exercises.map(e => ({ ...e })) }));
}

function fpDaysFromTraining(plan: TrainingPlan | null | undefined): DayDraft[] {
  const base = fpEmptyDays();
  for (const d of plan?.days ?? []) {
    const idx = d.dayIndex >= 0 && d.dayIndex < 7 ? d.dayIndex : -1;
    if (idx < 0) continue;
    base[idx] = {
      dayIndex: idx,
      dayLabel: DAY_LABELS[idx],
      title: d.title ?? '',
      durationMin: d.durationMin ? String(d.durationMin) : '',
      exercises: (d.exercises ?? []).map(e => ({
        exerciseId: e.exerciseId ?? undefined,
        name: e.name,
        prescription: e.prescription ?? undefined,
        sets: e.sets ?? undefined,
        reps: e.reps ?? undefined,
        weightKg: e.weightKg ?? undefined,
      })),
    };
  }
  return base;
}

function fpFirstActiveDay(days: DayDraft[]): number {
  const first = days.find(d => d.exercises.length > 0 || d.title.trim().length > 0);
  return first ? first.dayIndex : 0;
}

interface ClientDraft {
  /** training */
  programName: string;
  weekNumber: string;
  startFrom: 'template' | 'blank';
  days: DayDraft[];
  templateDays: DayDraft[];
  activeDayIndex: number;
  /** diet — numbers stay strings while the trainer types */
  planName: string;
  kcal: string;
  protein: string;
  carbs: string;
  fat: string;
  meals: MealDraft[];
  /** `syncBuilderFields` fallbacks: what the plan said before this editing session */
  seed: {
    programName: string;
    weekNumber: number;
    planName: string;
    kcal: number;
    protein: number;
    carbs: number;
    fat: number;
  };
  /** meals + training days only exist on the detail payload, so they are filled in a second pass */
  mealsSeeded: boolean;
}

function fpMakeDraft(entry: RosterEntry): ClientDraft {
  const diet = (entry.dietPlanSummary ?? null) as RosterDietSummary | null;
  const seed = {
    programName: entry.planLabel ?? '',
    weekNumber: 0,
    planName: diet?.name ?? '',
    kcal: diet?.kcal ?? 0,
    protein: diet?.protein ?? 0,
    carbs: diet?.carbs ?? 0,
    fat: diet?.fat ?? 0,
  };
  return {
    programName: seed.programName,
    weekNumber: '1',
    startFrom: 'template',
    days: fpEmptyDays(),
    templateDays: fpEmptyDays(),
    activeDayIndex: 0,
    planName: seed.planName,
    kcal: seed.kcal ? String(seed.kcal) : '',
    protein: seed.protein ? String(seed.protein) : '',
    carbs: seed.carbs ? String(seed.carbs) : '',
    fat: seed.fat ? String(seed.fat) : '',
    meals: [],
    seed,
    mealsSeeded: false,
  };
}

/** Second seeding pass: the real meal rows & training days only arrive with `GET /clients/:id`. */
function fpSeedMeals(draft: ClientDraft, detail: ClientDetail): ClientDraft {
  const plan = detail.dietPlan;
  const currentWeek = detail.trainingPlan?.weekNumber ?? 0;
  const seed = {
    ...draft.seed,
    planName: plan?.name ?? draft.seed.planName,
    kcal: plan?.kcal ?? draft.seed.kcal,
    protein: plan?.protein ?? draft.seed.protein,
    carbs: plan?.carbs ?? draft.seed.carbs,
    fat: plan?.fat ?? draft.seed.fat,
    programName: detail.trainingPlan?.name ?? draft.seed.programName,
    weekNumber: currentWeek,
  };
  const templateDays = fpDaysFromTraining(detail.trainingPlan);
  const hasEditedDays = draft.days.some(d => d.exercises.length > 0 || d.title.trim().length > 0);
  const nextDays =
    draft.startFrom === 'template' && !hasEditedDays ? fpCloneDays(templateDays) : draft.days;
  return {
    ...draft,
    seed,
    weekNumber: String(currentWeek + 1),
    templateDays,
    days: nextDays,
    activeDayIndex: hasEditedDays ? draft.activeDayIndex : fpFirstActiveDay(nextDays),
    mealsSeeded: true,
    meals: (plan?.meals ?? []).map(m => ({ slot: m.slot, food: m.food, kcal: m.kcal })),
  };
}

/** The prototype's `syncBuilderFields()` — normalise, never discard. */
function fpSyncDraft(draft: ClientDraft): ClientDraft {
  return {
    ...draft,
    programName: draft.programName.trim() || draft.seed.programName,
    planName: draft.planName.trim(),
    kcal: String(fpPositiveInt(draft.kcal, draft.seed.kcal)),
    protein: String(fpPositiveInt(draft.protein, draft.seed.protein)),
    carbs: String(fpPositiveInt(draft.carbs, draft.seed.carbs)),
    fat: String(fpPositiveInt(draft.fat, draft.seed.fat)),
  };
}

type PtNav = { navigate: (screen: string, params?: Record<string, unknown>) => void };

export interface PlansScreenProps {
  navigation?: PtNav;
  route?: { params?: { clientId?: string; kind?: BuilderKind } };
}

const PlansScreen: React.FC<PlansScreenProps> = ({ route }) => {
  const { t } = useContent();
  const { toast } = useToast();

  const roster = useResource<RosterEntry[]>(QK.roster, () => api.clients.roster());
  // useMemo so the `?? []` fallback is referentially stable (see ClientsScreen).
  const entries = useMemo(() => roster.data ?? [], [roster.data]);

  const routeClientId = route?.params?.clientId;
  const routeKind = route?.params?.kind;

  const [clientId, setClientId] = useState<string | null>(routeClientId ?? null);
  const [kind, setKind] = useState<BuilderKind>(routeKind ?? 'train');
  const [drafts, setDrafts] = useState<Record<string, ClientDraft>>({});
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [assigning, setAssigning] = useState(false);
  const [mealIndex, setMealIndex] = useState<number | null>(null);
  const [mealForm, setMealForm] = useState<{ slot: string; food: string; kcal: string }>({
    slot: '',
    food: '',
    kcal: '',
  });
  const [mealErrors, setMealErrors] = useState<{ slot: boolean; food: boolean; kcal: boolean }>({
    slot: false,
    food: false,
    kcal: false,
  });

  /* route params win whenever the roster sheet hands us a client */
  const lastRouteKey = useRef<string>('');
  useEffect(() => {
    const key = `${routeClientId ?? ''}:${routeKind ?? ''}`;
    if (key === lastRouteKey.current) {
      return;
    }
    lastRouteKey.current = key;
    if (routeClientId) {
      setClientId(routeClientId);
    }
    if (routeKind) {
      setKind(routeKind);
    }
  }, [routeClientId, routeKind]);

  /* default selection = first client, like the prototype's `ptClient = 0` */
  useEffect(() => {
    if (!clientId && entries.length > 0) {
      setClientId(entries[0].id);
    }
  }, [clientId, entries]);

  const selected = useMemo(
    () => entries.find(c => c.id === clientId) ?? null,
    [entries, clientId],
  );

  const detail = useResource<ClientDetail>(
    QK.clientDetail(clientId ?? 'none'),
    () => api.clients.byId(clientId as string),
    { enabled: Boolean(clientId) },
  );

  /* first seeding pass — from the roster row */
  useEffect(() => {
    if (!selected) {
      return;
    }
    setDrafts(prev => (prev[selected.id] ? prev : { ...prev, [selected.id]: fpMakeDraft(selected) }));
  }, [selected]);

  /* second seeding pass — meals + exact plan names from the detail payload */
  useEffect(() => {
    const data = detail.data;
    if (!clientId || !data) {
      return;
    }
    setDrafts(prev => {
      const current = prev[clientId];
      if (!current || current.mealsSeeded) {
        return prev;
      }
      return { ...prev, [clientId]: fpSeedMeals(current, data) };
    });
  }, [clientId, detail.data]);

  /* debounce the library search so every keystroke is not a request */
  useEffect(() => {
    const handle = setTimeout(() => setDebouncedQuery(query.trim()), 300);
    return () => clearTimeout(handle);
  }, [query]);

  const library = useResource<Exercise[]>(
    QK.exercises(debouncedQuery),
    async () => (await api.exercises.list({ q: debouncedQuery || undefined })).data,
    { enabled: kind === 'train' },
  );

  const draft = clientId ? drafts[clientId] : undefined;
  const first = fpFirstName(selected?.name);

  const patchDraft = useCallback(
    (patch: Partial<ClientDraft>) => {
      if (!clientId) {
        return;
      }
      setDrafts(prev => {
        const current = prev[clientId];
        if (!current) {
          return prev;
        }
        return { ...prev, [clientId]: { ...current, ...patch } };
      });
    },
    [clientId],
  );

  /** `syncBuilderFields()` before the two switches that used to re-render the screen. */
  const syncCurrent = useCallback(() => {
    if (!clientId) {
      return;
    }
    setDrafts(prev => {
      const current = prev[clientId];
      if (!current) {
        return prev;
      }
      return { ...prev, [clientId]: fpSyncDraft(current) };
    });
  }, [clientId]);

  const selectClient = useCallback(
    (id: string) => {
      if (id === clientId) {
        return;
      }
      syncCurrent();
      setClientId(id);
    },
    [clientId, syncCurrent],
  );

  const selectKind = useCallback(
    (next: BuilderKind) => {
      if (next === kind) {
        return;
      }
      syncCurrent();
      setKind(next);
    },
    [kind, syncCurrent],
  );

  const totalKcal = useMemo(
    () => (draft?.meals ?? []).reduce((sum, m) => sum + (m.kcal || 0), 0),
    [draft?.meals],
  );
  const targetKcal = fpPositiveInt(draft?.kcal ?? '', draft?.seed.kcal ?? 0);
  const over = totalKcal > targetKcal;

  /* ------------------------------ meal sheet ------------------------------ */

  const openMealSheet = useCallback(
    (index: number) => {
      syncCurrent();
      const existing = index >= 0 ? draft?.meals[index] : undefined;
      setMealForm({
        slot: existing?.slot ?? '',
        food: existing?.food ?? '',
        kcal: existing ? String(existing.kcal) : '',
      });
      setMealErrors({ slot: false, food: false, kcal: false });
      setMealIndex(index);
    },
    [draft?.meals, syncCurrent],
  );

  const saveMeal = useCallback(() => {
    if (mealIndex === null || !draft) {
      return;
    }
    const slot = mealForm.slot.trim();
    const food = mealForm.food.trim();
    const kcal = parseInt(mealForm.kcal, 10);
    const errors = { slot: !slot, food: !food, kcal: !(kcal > 0) };
    setMealErrors(errors);
    if (errors.slot || errors.food || errors.kcal) {
      return;
    }
    const next = [...draft.meals];
    if (mealIndex >= 0) {
      next[mealIndex] = { slot, food, kcal };
    } else {
      next.push({ slot, food, kcal });
    }
    patchDraft({ meals: next });
    setMealIndex(null);
    toast(t(mealIndex >= 0 ? 'pt.builder.toast_meal_updated' : 'pt.builder.toast_meal_added'));
  }, [draft, mealForm, mealIndex, patchDraft, t, toast]);

  const removeMeal = useCallback(
    (index: number) => {
      if (!draft) {
        return;
      }
      const removed = draft.meals[index];
      patchDraft({ meals: draft.meals.filter((_, i) => i !== index) });
      toast(t('pt.builder.toast_meal_removed', { slot: removed?.slot ?? '' }));
    },
    [draft, patchDraft, t, toast],
  );

  /* -------------------------------- assign -------------------------------- */

  const patchActiveDay = useCallback(
    (patch: Partial<DayDraft>) => {
      if (!draft) return;
      patchDraft({
        days: draft.days.map(d =>
          d.dayIndex === draft.activeDayIndex ? { ...d, ...patch } : d,
        ),
      });
    },
    [draft, patchDraft],
  );

  const toggleDayExercise = useCallback(
    (exercise: Exercise) => {
      if (!draft) return;
      const day = draft.days[draft.activeDayIndex];
      if (!day) return;
      const exists = day.exercises.some(
        e => (e.exerciseId && e.exerciseId === exercise.id) || e.name === exercise.name,
      );
      const nextExercises = exists
        ? day.exercises.filter(
            e => !((e.exerciseId && e.exerciseId === exercise.id) || e.name === exercise.name),
          )
        : [...day.exercises, { exerciseId: exercise.id, name: exercise.name }];
      patchActiveDay({ exercises: nextExercises });
    },
    [draft, patchActiveDay],
  );

  const assignTraining = useCallback(async () => {
    if (!draft || !clientId) {
      return;
    }
    const name = draft.programName.trim() || draft.seed.programName;
    if (!name) {
      toast(t('pt.builder.err_needs_name'));
      return;
    }
    const emptyTitledDay = draft.days.find(
      d => d.exercises.length === 0 && (d.title.trim().length > 0 || d.durationMin.trim().length > 0),
    );
    if (emptyTitledDay) {
      toast(`Add at least one exercise to ${emptyTitledDay.dayLabel}`);
      return;
    }
    const populated = draft.days.filter(d => d.exercises.length > 0);
    if (populated.length === 0) {
      toast('Add at least one exercise to a day');
      return;
    }
    const requestedSessions = detail.data?.client?.clientProfile?.sessionsPerWeek ?? 0;
    if (requestedSessions > 0 && populated.length > requestedSessions) {
      toast(`Client requested max ${requestedSessions} sessions per week`);
      return;
    }
    const days = populated.map(d => {
      const duration = parseInt(d.durationMin, 10);
      return {
        dayIndex: d.dayIndex,
        dayLabel: d.dayLabel,
        title: d.title.trim() || `${d.dayLabel} · ${name}`,
        ...(Number.isFinite(duration) && duration > 0 ? { durationMin: duration } : {}),
        exercises: d.exercises.map((e, i) => ({
          ...(e.exerciseId ? { exerciseId: e.exerciseId } : {}),
          name: e.name,
          ...(e.prescription ? { prescription: e.prescription } : {}),
          ...(e.sets !== undefined ? { sets: e.sets } : {}),
          ...(e.reps !== undefined ? { reps: e.reps } : {}),
          ...(e.weightKg !== undefined ? { weightKg: e.weightKg } : {}),
          order: i,
        })),
      };
    }) as unknown as TrainingPlan['days'];

    const parsedWeek = parseInt(draft.weekNumber, 10);
    const weekNumber = Number.isFinite(parsedWeek) && parsedWeek > 0 ? parsedWeek : undefined;

    setAssigning(true);
    try {
      const plan = await api.plans.createTraining({
        clientId,
        name,
        ...(weekNumber !== undefined ? { weekNumber } : {}),
        days,
      });
      await api.plans.assignTraining(plan.id);
      queryCache.invalidate(QK.roster, QK.clientDetail(clientId), QK.trainingFor(clientId));
      const nextSeedWeek = weekNumber ?? draft.seed.weekNumber;
      patchDraft({
        seed: { ...draft.seed, programName: name, weekNumber: nextSeedWeek },
        weekNumber: String(nextSeedWeek + 1),
        templateDays: fpCloneDays(draft.days),
      });
      toast(t('pt.builder.toast_train_assigned', { first }));
    } finally {
      setAssigning(false);
    }
  }, [clientId, detail.data?.client?.clientProfile?.sessionsPerWeek, draft, first, patchDraft, t, toast]);

  const assignDiet = useCallback(async () => {
    if (!draft || !clientId) {
      return;
    }
    const name = draft.planName.trim();
    if (!name) {
      toast(t('pt.builder.err_needs_name'));
      return;
    }
    setAssigning(true);
    try {
      const plan = await api.plans.createDiet({
        clientId,
        name,
        kcal: fpPositiveInt(draft.kcal, draft.seed.kcal),
        protein: fpPositiveInt(draft.protein, draft.seed.protein),
        carbs: fpPositiveInt(draft.carbs, draft.seed.carbs),
        fat: fpPositiveInt(draft.fat, draft.seed.fat),
        meals: draft.meals.map((m, i) => ({ ...m, order: i })),
      });
      await api.plans.assignDiet(plan.id);
      queryCache.invalidate(QK.roster, QK.clientDetail(clientId), QK.dietFor(clientId));
      patchDraft({ seed: { ...draft.seed, planName: name }, mealsSeeded: true });
      toast(t('pt.builder.toast_diet_assigned', { first }));
    } finally {
      setAssigning(false);
    }
  }, [clientId, detail.data?.client?.clientProfile?.sessionsPerWeek, draft, first, patchDraft, t, toast]);

  /* -------------------------------- render -------------------------------- */

  const header = (
    <FP_StickyHead>
      <View style={styles.headTitle}>
        <FP_ScreenTitle small>{t('pt.builder.title')}</FP_ScreenTitle>
      </View>
      <FP_CmsText k="pt.builder.subtitle" variant="sub" />

      <FP_ChipScroll style={styles.chips}>
        {entries.map(c => (
          <FP_Chip
            key={c.id}
            label={fpFirstName(c.name)}
            active={c.id === clientId}
            onPress={() => selectClient(c.id)}
          />
        ))}
      </FP_ChipScroll>

      <FP_Segmented
        style={styles.seg}
        options={KINDS}
        value={kind}
        onChange={selectKind}
        labelFor={option => t(option === 'train' ? 'pt.builder.tab_train' : 'pt.builder.tab_diet')}
      />
    </FP_StickyHead>
  );

  if (roster.error) {
    return (
      <FP_Screen header={header}>
        <FP_ErrorState
          title={t('common.error_generic')}
          message={roster.error.message}
          retryLabel={t('common.retry')}
          onRetry={roster.refresh}
        />
      </FP_Screen>
    );
  }

  if (roster.initialLoading) {
    return (
      <FP_Screen header={header}>
        <FP_Skeleton height={62} style={styles.block} />
        <FP_Skeleton height={62} style={styles.block} />
        <FP_Skeleton height={180} style={styles.block} />
      </FP_Screen>
    );
  }

  if (!selected || !draft) {
    return (
      <FP_Screen header={header}>
        <FP_EmptyState
          title={t('pt.builder.no_clients')}
          icon={<FP_Icon name="users" size={26} color={FP_COLORS.muted} />}
        />
      </FP_Screen>
    );
  }

  return (
    <FP_Screen header={header}>
      <FP_Textbox
        label={t('pt.builder.client_label')}
        value={selected.name}
        editable={false}
        containerStyle={styles.firstField}
      />

      {kind === 'train' ? (
        <>
          <FP_Row gap={FP_SPACING.sm} style={styles.dayFields}>
            <FP_Textbox
              containerStyle={styles.dayTitleField}
              label={t('pt.builder.program_label')}
              placeholder={t('pt.builder.program_ph')}
              value={draft.programName}
              onChangeText={text => patchDraft({ programName: text })}
            />
            <FP_Textbox
              containerStyle={styles.dayMinField}
              label="Week #"
              placeholder="1"
              keyboardType="number-pad"
              value={draft.weekNumber}
              onChangeText={text => patchDraft({ weekNumber: text })}
            />
          </FP_Row>

          <FP_CmsText k="pt.builder.start_from" variant="label" style={styles.startFromLabel} />
          <FP_ChipScroll style={styles.chipsTight}>
            <FP_Chip
              label={t('pt.builder.start_template')}
              active={draft.startFrom === 'template'}
              onPress={() => {
                const nextDays = fpCloneDays(draft.templateDays);
                patchDraft({
                  startFrom: 'template',
                  days: nextDays,
                  activeDayIndex: fpFirstActiveDay(nextDays),
                });
              }}
            />
            <FP_Chip
              label={t('pt.builder.start_blank')}
              active={draft.startFrom === 'blank'}
              onPress={() =>
                patchDraft({
                  startFrom: 'blank',
                  days: fpEmptyDays(),
                  activeDayIndex: 0,
                })
              }
            />
          </FP_ChipScroll>

          {(() => {
            const requestedSessions = detail.data?.client?.clientProfile?.sessionsPerWeek ?? 0;
            const builtDaysCount = draft.days.filter(d => d.exercises.length > 0).length;
            const exceedsRequested = requestedSessions > 0 && builtDaysCount > requestedSessions;
            if (!requestedSessions) return null;
            return (
              <FP_Row between style={styles.requestedRow}>
                <FP_Badge
                  label={`Days: ${builtDaysCount} / ${requestedSessions} requested`}
                  tone={exceedsRequested ? 'danger' : 'pt'}
                />
                {exceedsRequested ? (
                  <FP_Badge label={`Max ${requestedSessions}/wk`} tone="danger" />
                ) : null}
              </FP_Row>
            );
          })()}

          <FP_ChipScroll style={styles.chips}>
            {draft.days.map(day => {
              const count = day.exercises.length;
              return (
                <FP_Chip
                  key={day.dayIndex}
                  label={count > 0 ? `${day.dayLabel} (${count})` : day.dayLabel}
                  active={draft.activeDayIndex === day.dayIndex}
                  onPress={() => patchDraft({ activeDayIndex: day.dayIndex })}
                />
              );
            })}
          </FP_ChipScroll>

          <FP_Row gap={FP_SPACING.sm} style={styles.dayFields}>
            <FP_Textbox
              containerStyle={styles.dayTitleField}
              label={`${draft.days[draft.activeDayIndex]?.dayLabel ?? 'Mon'} title`}
              placeholder="e.g. Lower Body"
              value={draft.days[draft.activeDayIndex]?.title ?? ''}
              onChangeText={text => patchActiveDay({ title: text })}
            />
            <FP_Textbox
              containerStyle={styles.dayMinField}
              label="Min"
              placeholder="45"
              keyboardType="number-pad"
              value={draft.days[draft.activeDayIndex]?.durationMin ?? ''}
              onChangeText={text => patchActiveDay({ durationMin: text })}
            />
          </FP_Row>

          <FP_PtSectionHead k="pt.builder.library_title" />
          <FP_SearchInput
            style={styles.search}
            value={query}
            onChangeText={setQuery}
            placeholder={t('pt.builder.search_ph')}
          />

          {library.error ? (
            <FP_ErrorState
              title={t('common.error_generic')}
              message={library.error.message}
              retryLabel={t('common.retry')}
              onRetry={library.refresh}
            />
          ) : library.initialLoading ? (
            <View style={styles.block}>
              <FP_Skeleton height={56} style={styles.rowSkeleton} />
              <FP_Skeleton height={56} style={styles.rowSkeleton} />
              <FP_Skeleton height={56} style={styles.rowSkeleton} />
            </View>
          ) : (library.data ?? []).length === 0 ? (
            <FP_EmptyState
              title={t('common.empty_generic')}
              icon={<FP_Icon name="search" size={24} color={FP_COLORS.muted} />}
            />
          ) : (
            <View style={styles.block}>
              {(library.data ?? []).map((exercise, index, all) => {
                const activeDay = draft.days[draft.activeDayIndex];
                const added = (activeDay?.exercises ?? []).some(
                  e =>
                    (e.exerciseId && e.exerciseId === exercise.id) ||
                    e.name === exercise.name,
                );
                return (
                  <FP_ListItem
                    key={exercise.id}
                    last={index === all.length - 1}
                    title={exercise.name}
                    subtitle={
                      exercise.type ??
                      [exercise.muscleGroup, exercise.equipment].filter(Boolean).join(' · ')
                    }
                    right={
                      <FP_Chip
                        small
                        active={added}
                        label={t(added ? 'pt.builder.cta_added' : 'pt.builder.cta_add')}
                        onPress={() => toggleDayExercise(exercise)}
                      />
                    }
                  />
                );
              })}
            </View>
          )}

          <FP_Button
            style={styles.cta}
            loading={assigning}
            disabled={
              assigning ||
              !draft.days.some(d => d.exercises.length > 0) ||
              draft.days.some(
                d =>
                  d.exercises.length === 0 &&
                  (d.title.trim().length > 0 || d.durationMin.trim().length > 0),
              ) ||
              (() => {
                const req = detail.data?.client?.clientProfile?.sessionsPerWeek ?? 0;
                const built = draft.days.filter(d => d.exercises.length > 0).length;
                return req > 0 && built > req;
              })()
            }
            title={t('pt.builder.cta_assign_train', { first })}
            onPress={assignTraining}
          />
        </>
      ) : (
        <>
          <FP_Textbox
            label={t('pt.builder.plan_label')}
            placeholder={t('pt.builder.plan_ph')}
            value={draft.planName}
            onChangeText={text => patchDraft({ planName: text })}
          />

          <FP_PtSectionHead k="pt.builder.daily_targets" />
          <FP_Textbox
            label={t('pt.builder.kcal_label')}
            keyboardType="number-pad"
            value={draft.kcal}
            onChangeText={text => patchDraft({ kcal: text })}
            containerStyle={styles.kcalField}
          />
          <FP_Row gap={FP_SPACING.sm} align="flex-start">
            <FP_Column grow>
              <FP_Textbox
                label={t('pt.builder.protein_label')}
                keyboardType="number-pad"
                value={draft.protein}
                onChangeText={text => patchDraft({ protein: text })}
              />
            </FP_Column>
            <FP_Column grow>
              <FP_Textbox
                label={t('pt.builder.carbs_label')}
                keyboardType="number-pad"
                value={draft.carbs}
                onChangeText={text => patchDraft({ carbs: text })}
              />
            </FP_Column>
            <FP_Column grow>
              <FP_Textbox
                label={t('pt.builder.fat_label')}
                keyboardType="number-pad"
                value={draft.fat}
                onChangeText={text => patchDraft({ fat: text })}
              />
            </FP_Column>
          </FP_Row>

          <FP_Row between style={styles.mealsHead}>
            <FP_CmsText k="pt.builder.meals" variant="sectionTitle" />
            <FP_Badge
              tone={over ? 'warn' : 'ok'}
              label={t('pt.builder.kcal_badge', {
                total: fpGroupNumber(totalKcal),
                target: fpGroupNumber(targetKcal),
              })}
            />
          </FP_Row>

          <FP_Card style={styles.mealsCard}>
            {draft.meals.length === 0 ? (
              <FP_CmsText k="pt.builder.no_meals" variant="sub" style={styles.noMeals} />
            ) : (
              draft.meals.map((meal, index) => (
                <FP_ListItem
                  key={`${meal.slot}-${index}`}
                  last={index === draft.meals.length - 1}
                  left={
                    <FP_Avatar
                      size={38}
                      glyph={<FP_Icon name="meal" size={18} color={FP_COLORS.onAccent} />}
                    />
                  }
                  title={meal.slot}
                  subtitle={`${meal.food} · ${meal.kcal} kcal`}
                  onPressBody={() => openMealSheet(index)}
                  right={
                    <FP_IconButton
                      size={36}
                      accessibilityLabel={meal.slot}
                      onPress={() => removeMeal(index)}
                    >
                      <FP_Icon name="trash" size={16} color={FP_COLORS.muted} />
                    </FP_IconButton>
                  }
                />
              ))
            )}
            <FP_Button
              variant="ghost"
              style={styles.addMeal}
              title={t('pt.builder.add_meal')}
              onPress={() => openMealSheet(-1)}
            />
          </FP_Card>

          <FP_Button
            style={styles.cta}
            loading={assigning}
            title={t('pt.builder.cta_assign_diet', { first })}
            onPress={assignDiet}
          />
        </>
      )}

      <FP_BottomSheet visible={mealIndex !== null} onClose={() => setMealIndex(null)}>
        <FP_PtSheetHead
          title={t(
            mealIndex !== null && mealIndex >= 0
              ? 'pt.builder.meal_edit_title'
              : 'pt.builder.meal_add_title',
          )}
          subtitle={`${selected.name} · ${draft.planName.trim() || t('pt.builder.new_plan')}`}
        />

        <FP_ChipScroll style={styles.chips}>
          {MEAL_SLOTS.map(slot => (
            <FP_Chip
              key={slot}
              label={slot}
              active={mealForm.slot === slot}
              onPress={() => {
                setMealForm(prev => ({ ...prev, slot }));
                setMealErrors(prev => ({ ...prev, slot: false }));
              }}
            />
          ))}
        </FP_ChipScroll>

        <FP_Textbox
          label={t('pt.builder.meal_slot_label')}
          placeholder={t('pt.builder.meal_slot_ph')}
          value={mealForm.slot}
          onChangeText={text => setMealForm(prev => ({ ...prev, slot: text }))}
          error={mealErrors.slot ? t('pt.builder.meal_err_slot') : null}
        />
        <FP_Textbox
          label={t('pt.builder.meal_food_label')}
          placeholder={t('pt.builder.meal_food_ph')}
          value={mealForm.food}
          onChangeText={text => setMealForm(prev => ({ ...prev, food: text }))}
          error={mealErrors.food ? t('pt.builder.meal_err_food') : null}
        />
        <FP_Textbox
          label={t('pt.builder.meal_kcal_label')}
          placeholder={t('pt.builder.meal_kcal_ph')}
          keyboardType="number-pad"
          value={mealForm.kcal}
          onChangeText={text => setMealForm(prev => ({ ...prev, kcal: text }))}
          error={mealErrors.kcal ? t('pt.builder.meal_err_kcal') : null}
        />

        <FP_Button
          style={styles.cta}
          title={t(
            mealIndex !== null && mealIndex >= 0
              ? 'pt.builder.meal_cta_save'
              : 'pt.builder.meal_cta_add',
          )}
          onPress={saveMeal}
        />
      </FP_BottomSheet>
    </FP_Screen>
  );
};

const styles = StyleSheet.create({
  headTitle: { paddingTop: 6, paddingBottom: 2 },
  chips: { marginTop: FP_SPACING.md },
  chipsTight: { marginTop: FP_SPACING.sm },
  seg: { marginTop: FP_SPACING.md },
  firstField: { marginTop: 18 },
  startFromLabel: { marginTop: FP_SPACING.xl, fontWeight: '700' },
  requestedRow: { marginTop: FP_SPACING.md },
  dayFields: { marginTop: FP_SPACING.md },
  dayTitleField: { flex: 2, marginTop: 0 },
  dayMinField: { flex: 1, marginTop: 0 },
  search: { marginTop: FP_SPACING.sm },
  block: { marginTop: FP_SPACING.md },
  rowSkeleton: { marginTop: FP_SPACING.sm },
  kcalField: { marginTop: FP_SPACING.sm },
  mealsHead: { marginTop: FP_SPACING.xxl },
  mealsCard: { marginTop: FP_SPACING.md },
  noMeals: { textAlign: 'center', paddingVertical: 18 },
  addMeal: { marginTop: FP_SPACING.lg },
  cta: { marginTop: FP_SPACING.xl },
});

export default PlansScreen;
