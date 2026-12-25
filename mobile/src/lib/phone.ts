import { getLocales } from 'expo-localization';
import { getCountryCallingCode, isSupportedCountry, parsePhoneNumberFromString } from 'libphonenumber-js';

/** Calling code for the phone's region, e.g. "+44". The user can change it. */
export function defaultCallingCode() {
  const region = getLocales()[0]?.regionCode;
  return region && isSupportedCountry(region) ? `+${getCountryCallingCode(region)}` : '+';
}

/** Full number in international form, or null if it isn't a valid number. */
export function toE164(code: string, number: string) {
  const raw = number.trim();
  if (raw.startsWith('+')) {
    const pasted = parsePhoneNumberFromString(raw);
    return pasted?.isValid() ? (pasted.number as string) : null;
  }
  // Tries the number as typed, then without a domestic leading zero.
  for (const national of [raw, raw.replace(/^0+/, '')]) {
    const parsed = parsePhoneNumberFromString(code + national);
    if (parsed?.isValid()) return parsed.number as string;
  }
  return null;
}
