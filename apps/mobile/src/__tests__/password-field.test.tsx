import { fireEvent, render, screen } from '@testing-library/react-native';

import { Field } from '@/components/ui';
import { LocaleProvider } from '@/lib/i18n';
import { ThemeProvider } from '@/theme';

jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

const show = (props: { secureTextEntry?: boolean }) =>
  render(
    <LocaleProvider>
      <ThemeProvider>
        <Field label="Password" value="secret" onChangeText={() => {}} {...props} />
      </ThemeProvider>
    </LocaleProvider>,
  );

const hidden = () => screen.getByLabelText('Password').props.secureTextEntry;

it('shows and hides a password with the eye button', () => {
  show({ secureTextEntry: true });
  expect(hidden()).toBe(true);
  fireEvent.press(screen.getByLabelText('Show password'));
  expect(hidden()).toBe(false);
  fireEvent.press(screen.getByLabelText('Hide password'));
  expect(hidden()).toBe(true);
});

it('has no eye button on other fields', () => {
  show({});
  expect(screen.queryByLabelText('Show password')).toBeNull();
});
