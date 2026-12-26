/**
 * Display currencies offered in the storefront's currency selector.
 *
 * CELIBERY prices are stored, quoted and charged in SAR (halalas), and every visitor sees SAR until
 * they choose another currency themselves: the price on the page is then the price in the structured
 * data and in Google results (website audit, 25 Dec 2026). The other currencies are for DISPLAY only,
 * converted in the browser from the SAR amount with the rates in rates.service.ts. Nothing in this
 * module touches product prices, orders or payments.
 *
 * The store sells in Saudi Arabia: the list is the Gulf currencies plus the US dollar (which
 * rates.service.ts also needs, to check the SAR peg). A new code must be offered by the rate providers.
 */

export const BASE_CURRENCY = 'SAR' as const;

/** In the order the storefront selector lists them. */
export const DISPLAY_CURRENCIES = ['SAR', 'AED', 'KWD', 'QAR', 'BHD', 'OMR', 'USD'] as const;
export type DisplayCurrency = (typeof DISPLAY_CURRENCIES)[number];
