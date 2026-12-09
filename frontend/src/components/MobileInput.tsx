import { Text, TextInput, type TextInputProps } from '@mantine/core';
import { tidyKeepingCaret } from '../lib/caret.ts';
import { mobileDigits } from './mobileDigits.ts';

export { mobileDigits };

/** Mobile number box: "+91" in front, number keypad on phones, 10 digits at most. */
export function MobileInput({ value, onChange, ...rest }: Omit<TextInputProps, 'value' | 'onChange'> & { value: string; onChange: (digits: string) => void }) {
  return (
    <TextInput
      placeholder="98765 43210"
      leftSection={<Text size="sm" c="dimmed">+91</Text>}
      leftSectionWidth={44}
      inputMode="numeric"
      autoComplete="tel-national"
      {...rest}
      value={mobileDigits(value)}
      // no maxLength on purpose: it would count spaces / "+91" before they are cleaned away
      onChange={(e) => onChange(tidyKeepingCaret(e.currentTarget, mobileDigits(value), mobileDigits))}
    />
  );
}
