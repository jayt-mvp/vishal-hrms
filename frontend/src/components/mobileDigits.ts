/**
 * Indian mobile number: digits only, at most 10. A pasted "+91 98765 43210", "919876543210" or
 * "09876543210" keeps just the 10-digit number.
 */
export function mobileDigits(v: string): string {
  let d = v.replace(/\D/g, '');
  if (d.length > 10 && d.startsWith('91')) d = d.slice(2);
  else if (d.length > 10 && d.startsWith('0')) d = d.slice(1);
  return d.slice(0, 10);
}
