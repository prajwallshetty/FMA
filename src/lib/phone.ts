// WhatsApp needs a full international number. These helpers turn what people
// type ("0151 5550 123", "0049 151…", "+49 (151) 555-0123") into E.164, or say
// why they cannot.
export type PhoneResult = { ok: true; e164: string } | { ok: false; reason: string };

export function normalizePhone(raw: string | null | undefined, defaultCountryCode = "+49"): PhoneResult {
  const input = (raw ?? "").trim();
  if (!input) return { ok: false, reason: "No phone number." };
  if (/[^\d\s()+\-./]/.test(input)) return { ok: false, reason: "A phone number may only contain digits, spaces and + ( ) - . /" };
  let digits = input.replace(/[^\d+]/g, "");
  if (digits.indexOf("+") > 0) return { ok: false, reason: "The + sign can only be at the start." };
  if (digits.startsWith("00")) digits = `+${digits.slice(2)}`;
  else if (digits.startsWith("0") && !digits.startsWith("+")) digits = `${defaultCountryCode}${digits.slice(1)}`;
  else if (!digits.startsWith("+")) return { ok: false, reason: "Start with the country code, for example +49." };
  if (!/^\+[1-9]\d{7,14}$/.test(digits)) return { ok: false, reason: "That does not look like a valid international number (8 to 15 digits after +)." };
  return { ok: true, e164: digits };
}

export const maskPhone = (e164: string) => (e164.length > 6 ? `${e164.slice(0, 3)}${"•".repeat(e164.length - 6)}${e164.slice(-3)}` : e164);
