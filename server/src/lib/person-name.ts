/**
 * Person names typed by visitors (checkout contact, delivery recipient, account, support ticket).
 *
 * A name is repeated inside store messages sent to the email address and phone number typed next
 * to it, so a name like "Account suspended, verify at evil.example" would turn CELIBERY's own
 * email and WhatsApp into a phishing channel (ULTIMATE_ANTI_ABUSE_AUDIT.md AB-03). Real names never
 * contain links, email addresses, domains or long digit runs, so those are refused at input, and
 * every name is defanged again when a message is built (older orders, admin-entered data).
 */
import { z } from 'zod';

const SCHEME = /\b(?:https?|ftp|www)\s*[:.]|:\/\//i;
const DOMAIN = /\b[a-z0-9-]{2,}\s*\.\s*(?:com|net|org|info|biz|xyz|top|online|site|store|shop|app|link|click|live|io|co|me|ly|gl|gd|to|cc|tk|ml|ga|cf|gq|ru|cn|sa|ae|pk|in|uk|us|de|fr)\b/i;
const NOT_A_NAME = /[@<>{}[\]\\|/=]|\d{6,}/;

/** True when the text looks like a link, address or code rather than a person's name. */
export function looksLikeLinkOrContact(v: string): boolean {
  return SCHEME.test(v) || DOMAIN.test(v) || NOT_A_NAME.test(v);
}

const CONTROL = new RegExp(`[${String.fromCharCode(0)}-${String.fromCharCode(31)}${String.fromCharCode(127)}]`, 'g');
const MESSAGE = 'Please enter a real name (no links, email addresses or long numbers)';

/** Zod schema for a person's name. */
export const personName = (min = 2, max = 120) =>
  z.string().trim().min(min).max(max).refine((v) => !looksLikeLinkOrContact(v), MESSAGE);

/**
 * A stored name as it may appear in an outgoing message: one line, at most 40 characters, with any
 * link-like part removed. Falls back to an empty string (templates then greet without a name).
 */
export function safeName(v: unknown): string {
  const one = String(v ?? '').replace(CONTROL, ' ').replace(/\s+/g, ' ').trim();
  if (!one) return '';
  if (looksLikeLinkOrContact(one)) {
    const words = one.split(' ').filter((w) => !looksLikeLinkOrContact(w) && !/[.:]/.test(w));
    return words.slice(0, 3).join(' ').slice(0, 40).trim();
  }
  return one.slice(0, 40).trim();
}
