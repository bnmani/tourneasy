import { missingRequiredFields, PROFILE_FIELD_LABELS } from '@/lib/profile-required';

const complete = {
  firstName: 'Sam',
  lastName: 'Jansen',
  mobile: '+31 6 12345678',
  dateOfBirth: '1990-01-01',
  gender: 'MALE',
  locale: 'en',
};

describe('missingRequiredFields', () => {
  it('is empty when every required field is filled', () => {
    expect(missingRequiredFields(complete)).toEqual([]);
  });

  it('names the missing mobile number, the way the website requires it', () => {
    expect(missingRequiredFields({ ...complete, mobile: '' })).toEqual(['Mobile number']);
  });

  it('treats blank text as missing and lists fields in form order', () => {
    expect(missingRequiredFields({ ...complete, firstName: '  ', gender: '' })).toEqual([
      'First name',
      'Gender',
    ]);
  });

  it('has a label for every server field that can be rejected', () => {
    expect(PROFILE_FIELD_LABELS.phone).toBe('Mobile number');
    expect(PROFILE_FIELD_LABELS.dateOfBirth).toBe('Date of birth');
  });
});
