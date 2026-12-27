/**
 * Input contracts for the admin/organiser portal. Dates and times come from HTML inputs:
 * "YYYY-MM-DD" (date), "YYYY-MM-DDTHH:mm" (datetime-local, Dutch time) and "HH:MM".
 * Error messages are translation keys under `Errors.*`.
 */
import { z } from 'zod';
import { parseDateOnly } from '../rules/age';
import { bundlePricesValid } from '../rules/bundle-pricing';
import { disciplinesForGender } from '../rules/eligibility';
import { KO_SCORING_FROM } from '../rules/scoring';
import { parseEuroToCents } from '../rules/money';
import { BREAK_MODES, LEAGUES_FIRST } from '../rules/court-plan';
import { amsterdamLocalToUtc, TIME_OF_DAY_PATTERN } from '../rules/time';
import {
  DISCIPLINES,
  GENDERS,
  optionalPersonNameSchema,
  optionalPhoneSchema,
  personNameSchema,
} from './auth';

export const PROVINCES = [
  'DRENTHE',
  'FLEVOLAND',
  'FRIESLAND',
  'GELDERLAND',
  'GRONINGEN',
  'LIMBURG',
  'NOORD_BRABANT',
  'NOORD_HOLLAND',
  'OVERIJSSEL',
  'UTRECHT',
  'ZEELAND',
  'ZUID_HOLLAND',
  'OUTSIDE_NL',
] as const;

export const TOURNAMENT_STATUSES = [
  'DRAFT',
  'OPEN',
  'CLOSED',
  'IN_PROGRESS',
  'FINISHED',
  'ARCHIVED',
] as const;
export type TournamentStatusCode = (typeof TOURNAMENT_STATUSES)[number];
export const TOURNAMENT_TYPES = ['SELF', 'THIRD_PARTY'] as const;
export const PARTNER_PAYMENT_MODES = ['EACH_PAYS_OWN_SHARE', 'INITIATOR_PAYS_ALL'] as const;
export const REFUND_POLICIES = [
  'AUTOMATIC_BEFORE_DEADLINE',
  'ADMIN_APPROVAL',
  'NO_REFUNDS',
] as const;
/** Price-list rows on the tournament form: total for 1 … 5 categories (D52). */
export const BUNDLE_TIERS = 5;
export const DRAW_TYPES = [
  'KNOCKOUT',
  'DOUBLE_KNOCKOUT',
  'ROUND_ROBIN',
  'GROUPS_KNOCKOUT',
  'HYBRID_ROUND_ROBIN_KNOCKOUT',
] as const;

/** Hybrid round robin + knock-out: each entry plays this many random opponents. */
export const MATCHES_PER_ENTRY_OPTIONS = [2, 3, 4, 5, 6, 7, 8, 9] as const;
/** …after which the best N of the overall ranking go to the knock-out stage. */
export const KNOCKOUT_SIZE_OPTIONS = [4, 8, 16, 32] as const;

/**
 * Allowed status changes (organiser workflow). Archive is offered from every status, but only
 * once the tournament is over (D86, D91): a tournament left at Open or Closed can still be put away.
 */
export const STATUS_TRANSITIONS: Record<TournamentStatusCode, TournamentStatusCode[]> = {
  DRAFT: ['OPEN', 'ARCHIVED'],
  OPEN: ['CLOSED', 'DRAFT', 'ARCHIVED'],
  CLOSED: ['IN_PROGRESS', 'OPEN', 'ARCHIVED'],
  // A step back is always possible (D99): nothing is deleted by a status change.
  IN_PROGRESS: ['FINISHED', 'CLOSED', 'ARCHIVED'],
  FINISHED: ['ARCHIVED', 'IN_PROGRESS'],
  ARCHIVED: ['DRAFT'],
};

const text = (max: number) =>
  z.string({ error: 'required' }).trim().min(1, 'required').max(max, 'tooLong');
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, 'tooLong')
    .optional()
    .transform((v) => (v ? v : undefined));
const emptyToUndefined = (v: unknown) => (v === '' || v === null ? undefined : v);
const optionalUuid = z.preprocess(emptyToUndefined, z.string().uuid('invalid').optional());
const optionalInt = (min: number, max: number) =>
  z.preprocess(
    emptyToUndefined,
    z.coerce
      .number({ error: 'invalid' })
      .int('invalid')
      .min(min, 'invalid')
      .max(max, 'invalid')
      .optional(),
  );
const optionalEmail = z.preprocess(
  emptyToUndefined,
  z.string().trim().toLowerCase().email('emailInvalid').max(254).optional(),
);
const optionalUrl = z.preprocess(
  emptyToUndefined,
  z
    .string()
    .trim()
    .max(300, 'tooLong')
    .transform((v) => (/^https?:\/\//i.test(v) ? v : `https://${v}`))
    .pipe(z.string().url('invalid'))
    .optional(),
);
const optionalPhone = optionalPhoneSchema;
const dateOnly = z
  .string({ error: 'required' })
  .min(1, 'required')
  .refine((v) => parseDateOnly(v) !== null, 'dateInvalid')
  .transform((v) => parseDateOnly(v)!);
/** An empty date stays unknown (D95): imported players fill in their date of birth later. */
const optionalDateOnly = z.preprocess(emptyToUndefined, dateOnly.optional());
const localDateTime = z
  .string({ error: 'required' })
  .min(1, 'required')
  .refine((v) => amsterdamLocalToUtc(v) !== null, 'dateInvalid')
  .transform((v) => amsterdamLocalToUtc(v)!);

// ── Venues & clubs ────────────────────────────────────────────────────────────────

/** Venue select value meaning "create a venue from the inline `newVenue.*` fields". */
export const NEW_VENUE = 'new';

export const venueSchema = z
  .object({
    name: text(120),
    street: text(120),
    houseNumber: text(20),
    postcode: z.string().trim().toUpperCase().min(1, 'required').max(12, 'tooLong'),
    city: text(80),
    province: z.enum(PROVINCES, { error: 'required' }),
    country: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z]{2}$/, 'invalid')
      .default('NL'),
    numberOfCourts: z.coerce
      .number({ error: 'invalid' })
      .int('invalid')
      .min(1, 'invalid')
      .max(60, 'invalid'),
    latitude: z.preprocess(
      emptyToUndefined,
      z.coerce.number().min(-90, 'invalid').max(90, 'invalid').optional(),
    ),
    longitude: z.preprocess(
      emptyToUndefined,
      z.coerce.number().min(-180, 'invalid').max(180, 'invalid').optional(),
    ),
    phone: optionalPhone,
    website: optionalUrl,
    facilities: optionalText(1000),
    parkingInfo: optionalText(1000),
    publicTransportInfo: optionalText(1000),
  })
  .superRefine((v, ctx) => {
    // Dutch postcodes: "1234 AB" (normalised); other countries free-form.
    if (v.country === 'NL' && !/^\d{4}\s?[A-Z]{2}$/.test(v.postcode)) {
      ctx.addIssue({ code: 'custom', path: ['postcode'], message: 'postcodeInvalid' });
    }
  })
  .transform((v) => ({
    ...v,
    postcode:
      v.country === 'NL' ? v.postcode.replace(/^(\d{4})\s?([A-Z]{2})$/, '$1 $2') : v.postcode,
  }));
export type VenueInput = z.infer<typeof venueSchema>;

export const clubSchema = z.object({
  name: text(120),
  shortName: optionalText(30),
  federationCode: optionalText(20),
  city: optionalText(80),
  province: z.preprocess(emptyToUndefined, z.enum(PROVINCES).optional()),
  website: optionalUrl,
  email: optionalEmail,
  venueId: optionalUuid,
});
export type ClubInput = z.infer<typeof clubSchema>;

// ── Court bookings ────────────────────────────────────────────────────────────────

const planDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'dateInvalid');
/** Times are checked with the rest of the plan (courtPlanProblem), so the form can say where. */
const planTime = z.string().max(5);
/** Court bookings, breaks and order of play, as stored with the tournament (Tournament.courtPlan). */
export const courtPlanSchema = z.object({
  blocks: z
    .array(
      z.object({
        date: planDate,
        from: planTime,
        to: planTime,
        courts: z
          .array(z.number().int().min(1).max(60))
          .max(60)
          .transform((list) => [...new Set(list)].sort((a, b) => a - b)),
      }),
    )
    .max(200),
  breaks: z
    .array(
      z.object({
        date: planDate,
        mode: z.enum(BREAK_MODES),
        minutes: z.number().int().min(5).max(240),
        from: planTime,
        until: planTime,
      }),
    )
    .max(60)
    .refine((list) => new Set(list.map((b) => b.date)).size === list.length, 'invalid'),
  leaguesFirst: z.enum(LEAGUES_FIRST),
  eventDays: z.record(z.string().max(40), planDate),
});

// ── Tournaments ───────────────────────────────────────────────────────────────────

export const tournamentSchema = z
  .object({
    name: text(120),
    type: z.enum(TOURNAMENT_TYPES).default('SELF'),
    organiserEmail: optionalEmail,
    venueId: optionalUuid,
    startsOn: dateOnly,
    endsOn: dateOnly,
    dayStartTime: z.preprocess(
      emptyToUndefined,
      z.string().regex(TIME_OF_DAY_PATTERN, 'timeInvalid').optional(),
    ),
    dayEndTime: z.preprocess(
      emptyToUndefined,
      z.string().regex(TIME_OF_DAY_PATTERN, 'timeInvalid').optional(),
    ),
    /** Schedule (D56): minutes per match slot and minimum rest between a player's matches. */
    matchMinutes: z.coerce
      .number({ error: 'invalid' })
      .int('invalid')
      .min(10, 'invalid')
      .max(120, 'invalid')
      .default(30),
    restMinutes: z.coerce
      .number({ error: 'invalid' })
      .int('invalid')
      .min(0, 'invalid')
      .max(180, 'invalid')
      .default(20),
    /** Desk: warn when a player isn't checked in this long after the start (D74). */
    noShowMinutes: z.coerce
      .number({ error: 'invalid' })
      .int('invalid')
      .min(0, 'invalid')
      .max(120, 'invalid')
      .default(10),
    /** Slot length for a one-game match (best of 1); matchMinutes is for best of 3. */
    singleGameMinutes: z.coerce
      .number({ error: 'invalid' })
      .int('invalid')
      .min(5, 'invalid')
      .max(120, 'invalid')
      .default(15),
    registrationOpensAt: localDateTime,
    registrationClosesAt: localDateTime,
    withdrawalDeadline: localDateTime,
    maxParticipants: optionalInt(2, 5000),
    maxEventsPerPlayer: z.coerce
      .number()
      .int('invalid')
      .min(1, 'invalid')
      .max(5, 'invalid')
      .default(3),
    courtsAvailable: optionalInt(1, 60),
    contactName: optionalPersonNameSchema(120),
    contactEmail: optionalEmail,
    contactPhone: optionalPhone,
    /** WhatsApp group or community invite link, for entered players only (D111). */
    whatsappUrl: optionalUrl.refine(
      (v) => !v || /^https:\/\/(chat\.whatsapp\.com|whatsapp\.com\/channel)\//i.test(v),
      'whatsappUrl',
    ),
    descriptionNl: optionalText(5000),
    descriptionEn: optionalText(5000),
    /** "off": the organiser collects the entry fees; nothing is paid on the site. */
    onlinePayment: z
      .enum(['on', 'off'])
      .default('on')
      .transform((v) => v === 'on'),
    partnerPaymentMode: z.enum(PARTNER_PAYMENT_MODES).default('EACH_PAYS_OWN_SHARE'),
    refundPolicy: z.enum(REFUND_POLICIES).default('ADMIN_APPROVAL'),
    refundPercent: z.coerce
      .number({ error: 'invalid' })
      .int('invalid')
      .min(0, 'invalid')
      .max(100, 'invalid')
      .default(100),
    /** Multi-category prices; empty rows are skipped, so ["15", "25", ""] = 1 and 2 categories. */
    bundlePrices: z
      .array(
        z.preprocess(
          emptyToUndefined,
          z
            .string()
            .refine((v) => parseEuroToCents(v) !== null, 'feeInvalid')
            .transform((v) => parseEuroToCents(v)!)
            .optional(),
        ),
      )
      .max(BUNDLE_TIERS)
      .default([]),
  })
  .superRefine((v, ctx) => {
    const firstGap = v.bundlePrices.findIndex((p) => p === undefined);
    if (firstGap >= 0 && v.bundlePrices.slice(firstGap).some((p) => p !== undefined))
      ctx.addIssue({ code: 'custom', path: ['bundlePrices', firstGap], message: 'required' });
    else if (!bundlePricesValid(v.bundlePrices.filter((p): p is number => p !== undefined)))
      ctx.addIssue({
        code: 'custom',
        path: [
          'bundlePrices',
          v.bundlePrices.findIndex((p, i) => i > 0 && p! < v.bundlePrices[i - 1]!),
        ],
        message: 'bundleOrder',
      });
    const issue = (path: string, message: string) =>
      ctx.addIssue({ code: 'custom', path: [path], message });
    // These checks also run when a date failed its own check: compare real dates only.
    const [startsOn, endsOn, opens, closes, withdraw] = [
      v.startsOn,
      v.endsOn,
      v.registrationOpensAt,
      v.registrationClosesAt,
      v.withdrawalDeadline,
    ].map((d: unknown) => (d instanceof Date ? d.getTime() : NaN)) as [
      number,
      number,
      number,
      number,
      number,
    ];
    if (endsOn < startsOn) issue('endsOn', 'endBeforeStart');
    if (closes <= opens) issue('registrationClosesAt', 'deadlineOrder');
    // Entries close before the first day starts (Dutch midnight ≈ start date 00:00 UTC − 1/2 h).
    if (closes > startsOn) issue('registrationClosesAt', 'deadlineAfterStart');
    if (withdraw > startsOn) issue('withdrawalDeadline', 'deadlineAfterStart');
    // Withdrawing is only possible while entries are open (draws are made after closing).
    if (withdraw > closes) issue('withdrawalDeadline', 'withdrawalAfterClose');
  })
  .transform(({ bundlePrices, ...v }) => ({
    ...v,
    bundlePricesCents: bundlePrices.filter((p): p is number => p !== undefined),
  }));
export type TournamentInput = z.infer<typeof tournamentSchema>;

/** One sponsor of a tournament (D146); the logo file is checked separately. */
export const sponsorSchema = z.object({
  name: z.string().trim().min(1).max(80),
  url: optionalUrl,
});

export const tournamentStatusSchema = z.object({ status: z.enum(TOURNAMENT_STATUSES) });

export const organiserEmailSchema = z.object({
  email: z.string().trim().toLowerCase().min(1, 'required').email('emailInvalid').max(254),
});

// ── Events (tournament setup) ─────────────────────────────────────────────────────

export const eventSchema = z
  .object({
    discipline: z.enum(DISCIPLINES, { error: 'required' }),
    ageCategoryId: optionalUuid,
    levelClassId: optionalUuid,
    nameNl: optionalText(80),
    nameEn: optionalText(80),
    fee: z
      .string({ error: 'required' })
      .min(1, 'required')
      .refine((v) => parseEuroToCents(v) !== null, 'feeInvalid')
      .transform((v) => parseEuroToCents(v)!),
    maxEntries: optionalInt(2, 512),
    drawType: z.enum(DRAW_TYPES),
    groupSize: optionalInt(3, 8),
    advancePerGroup: optionalInt(1, 4),
    matchesPerEntry: optionalInt(2, 9),
    knockoutSize: optionalInt(4, 32),
    bestOf: z.coerce
      .number()
      .refine((n) => [1, 3].includes(n), 'invalid')
      .default(3),
    pointsToWin: z.coerce
      .number()
      .refine((n) => [11, 15, 21].includes(n), 'invalid')
      .default(21),
    pointsCap: z.coerce.number().int().min(11, 'invalid').max(40, 'invalid').default(30),
    /** Different scoring for the knockout stage or the last rounds (D61). */
    koScoringFrom: z.preprocess(emptyToUndefined, z.enum(KO_SCORING_FROM).optional()),
    koBestOf: z.preprocess(
      emptyToUndefined,
      z.coerce
        .number()
        .refine((n) => [1, 3].includes(n), 'invalid')
        .optional(),
    ),
    koPointsToWin: z.preprocess(
      emptyToUndefined,
      z.coerce
        .number()
        .refine((n) => [11, 15, 21].includes(n), 'invalid')
        .optional(),
    ),
    koPointsCap: optionalInt(11, 40),
    /** Rest between a player's matches in this category; empty = the tournament's (D56). */
    restMinutes: optionalInt(0, 180),
    /** Prize places: winner and runner-up (2, the default), or also third place (3). */
    prizePlaces: z.coerce
      .number()
      .refine((n) => n === 2 || n === 3, 'invalid')
      .default(2),
    isOpen: z.boolean().default(true),
  })
  .superRefine((v, ctx) => {
    if (v.drawType === 'GROUPS_KNOCKOUT') {
      if (!v.groupSize) ctx.addIssue({ code: 'custom', path: ['groupSize'], message: 'required' });
      if (!v.advancePerGroup)
        ctx.addIssue({ code: 'custom', path: ['advancePerGroup'], message: 'required' });
      if (v.groupSize && v.advancePerGroup && v.advancePerGroup >= v.groupSize) {
        ctx.addIssue({ code: 'custom', path: ['advancePerGroup'], message: 'invalid' });
      }
    }
    if (v.drawType === 'HYBRID_ROUND_ROBIN_KNOCKOUT') {
      const issue = (path: string, message: string) =>
        ctx.addIssue({ code: 'custom', path: [path], message });
      if (!v.matchesPerEntry) issue('matchesPerEntry', 'required');
      else if (!(MATCHES_PER_ENTRY_OPTIONS as readonly number[]).includes(v.matchesPerEntry))
        issue('matchesPerEntry', 'oddMatches');
      if (!v.knockoutSize) issue('knockoutSize', 'required');
      else if (!(KNOCKOUT_SIZE_OPTIONS as readonly number[]).includes(v.knockoutSize))
        issue('knockoutSize', 'invalid');
      // Enough entries to give everyone that many different opponents and fill the knock-out.
      if (v.maxEntries && v.matchesPerEntry && v.maxEntries <= v.matchesPerEntry)
        issue('maxEntries', 'tooFewEntries');
      if (v.maxEntries && v.knockoutSize && v.maxEntries < v.knockoutSize)
        issue('maxEntries', 'tooFewEntries');
    }
    if (v.pointsCap < v.pointsToWin)
      ctx.addIssue({ code: 'custom', path: ['pointsCap'], message: 'invalid' });
    if (v.koScoringFrom) {
      const twoStage =
        v.drawType === 'GROUPS_KNOCKOUT' || v.drawType === 'HYBRID_ROUND_ROBIN_KNOCKOUT';
      const hasKnockout = v.drawType !== 'ROUND_ROBIN';
      if (!hasKnockout || (v.koScoringFrom === 'KO' && !twoStage))
        ctx.addIssue({ code: 'custom', path: ['koScoringFrom'], message: 'invalid' });
      if ((v.koPointsCap ?? 30) < (v.koPointsToWin ?? 21))
        ctx.addIssue({ code: 'custom', path: ['koPointsCap'], message: 'invalid' });
    }
  });
export type EventInput = z.infer<typeof eventSchema>;

// ── Players (admin) ───────────────────────────────────────────────────────────────

export const adminPlayerSchema = z
  .object({
    firstName: personNameSchema(60),
    lastNamePrefix: optionalPersonNameSchema(20),
    lastName: personNameSchema(80),
    contactEmail: optionalEmail,
    phone: optionalPhone,
    dateOfBirth: optionalDateOnly,
    gender: z.enum(GENDERS, { error: 'required' }),
    nationality: z.preprocess(
      emptyToUndefined,
      z
        .string()
        .trim()
        .toUpperCase()
        .regex(/^[A-Z]{2}$/, 'invalid')
        .optional(),
    ),
    clubId: optionalUuid,
    federationId: optionalText(20),
    levelSinglesId: optionalUuid,
    levelDoublesId: optionalUuid,
    levelMixedId: optionalUuid,
    preferredDisciplines: z.array(z.enum(DISCIPLINES)).default([]),
  })
  .transform((v) => ({
    ...v,
    preferredDisciplines: disciplinesForGender(v.preferredDisciplines, v.gender),
  }));
export type AdminPlayerInput = z.infer<typeof adminPlayerSchema>;

export const mergePlayersSchema = z.object({
  sourceId: z.string().uuid('invalid'),
  targetMemberNumber: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^TE\d{6}$/, 'invalid'),
});

export const PLAYER_CSV_COLUMNS = [
  'firstName',
  'lastNamePrefix',
  'lastName',
  'email',
  'phone',
  'dateOfBirth',
  'gender',
  'club',
  'federationId',
  'preferredEvents',
] as const;

// ── Site appearance ────────────────────────────────────────────────────────────

/** Site themes (D42): `midnight` is the default; admins can switch to the others. */
export const SITE_THEMES = [
  'midnight',
  'teal',
  'aqua',
  'night',
  'sporty',
  'light',
  'dark',
] as const;
export type SiteTheme = (typeof SITE_THEMES)[number];
export const DEFAULT_SITE_THEME: SiteTheme = 'midnight';

export const siteThemeSchema = z.object({
  theme: z.enum(SITE_THEMES, { error: 'invalid' }),
});
