/**
 * The profile fields the website requires (see the profile form and profileUpdateSchema).
 * The app shows them as required and names the missing ones instead of a generic error.
 */
export const REQUIRED_PROFILE_FIELDS = [
  { key: 'firstName', label: 'First name' },
  { key: 'lastName', label: 'Last name' },
  { key: 'mobile', label: 'Mobile number' },
  { key: 'dateOfBirth', label: 'Date of birth' },
  { key: 'gender', label: 'Gender' },
  { key: 'locale', label: 'Language for emails' },
] as const;

/** Human label for each profile field key, used when the server names a rejected field. */
export const PROFILE_FIELD_LABELS: Record<string, string> = {
  firstName: 'First name',
  lastName: 'Last name',
  prefix: 'Name prefix (optional)',
  mobile: 'Mobile number',
  phone: 'Mobile number',
  dateOfBirth: 'Date of birth',
  gender: 'Gender',
  nationality: 'Nationality (country code)',
  federationId: 'Badminton Nederland member ID',
  locale: 'Language for emails',
  emergencyName: 'Emergency contact name',
  emergencyPhone: 'Emergency contact phone',
};

type Filled = {
  firstName: string;
  lastName: string;
  mobile: string;
  dateOfBirth: string;
  gender: string;
  locale: string;
};

/** Labels of the required fields that are still empty, in form order. */
export function missingRequiredFields(profile: Partial<Filled>): string[] {
  return REQUIRED_PROFILE_FIELDS.filter(({ key }) => !String(profile[key] ?? '').trim()).map(
    ({ label }) => label,
  );
}
