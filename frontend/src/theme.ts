import { createTheme, type MantineColorsTuple } from '@mantine/core';
import '@fontsource-variable/inter';

/** VE navy, built around the logo colour #14407B (shade 7). */
export const BRAND_NAVY = '#14407B';
const brand: MantineColorsTuple = [
  '#ebf1f9',
  '#d6e1f1',
  '#adc3e3',
  '#82a3d4',
  '#5d87c6',
  '#4575bd',
  '#2d5c9e',
  '#14407b', // logo
  '#0f3363',
  '#0a264b',
];

export const theme = createTheme({
  colors: { brand },
  primaryColor: 'brand',
  primaryShade: { light: 7, dark: 5 },
  defaultRadius: 'md',
  black: '#13213a',
  // Inter: neutral screen font, very readable in dense tables, forms and numbers
  fontFamily: '"Inter Variable", Inter, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
  headings: { fontFamily: '"Inter Variable", Inter, system-ui, sans-serif', fontWeight: '600' },
  radius: { xs: '4px', sm: '6px', md: '8px', lg: '12px', xl: '16px' },
  components: {
    Button: { defaultProps: { fw: 600 } },
    Card: { defaultProps: { withBorder: true, padding: 'lg', radius: 'md' } },
    Paper: { defaultProps: { withBorder: true } },
    Badge: { defaultProps: { radius: 'sm' } },
    Modal: {
      defaultProps: { radius: 'md', padding: 'lg', overlayProps: { backgroundOpacity: 0.45, blur: 2 } },
      // Title as a heading with a divider under it, body spaced away from the header
      classNames: { title: 've-modal-title', header: 've-modal-header', body: 've-modal-body' },
    },
    // Help text goes under the box, so boxes in the same row of a two-column form line up
    // whether or not a field has a description.
    InputWrapper: { defaultProps: { inputWrapperOrder: ['label', 'input', 'description', 'error'] } },
  },
});
