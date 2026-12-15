# CELIBERY — Saudi Arabia keyword mapping

**Status: estimated strategy, requires external validation.** No keyword tool, Search Console or
Google Ads account was available. Every term below is chosen from the real catalogue structure
(six categories, product attributes such as mAh, watts and connectors) and from how products are
commonly named in Saudi e-commerce. No search volume, difficulty, CPC or ranking data is given,
because none was measured. Validate with Google Keyword Planner (Saudi Arabia, Arabic + English),
Google Trends (SA) and, once connected, Search Console queries.

Market: Saudi Arabia only. Languages: Arabic (default, `/ar`) and English (`/en`). Saudi shoppers
search in both, often mixing English product words into Arabic ("باور بانك", "شاحن USB C"), so both
language versions target their own vocabulary rather than translations of each other.

## How the map is used in the code

| Page type | Title formula (then ` | CELIBERY`) | Where |
|---|---|---|---|
| Home | `CELIBERY Saudi Arabia – Chargers, Power Banks, Cables & Audio` / `سيليبري السعودية – شواحن وباور بانك وكابلات وسماعات` | `seoCopy.homeTitle` |
| Category | Per-category keyword title below | `CATEGORY_KEYWORDS` in `server/src/modules/seo/copy.ts` |
| Product | `<product name> – Price in Saudi Arabia` / `<الاسم> – السعر في السعودية` (names over 32 characters stand alone) | `seoCopy.productTitle` |
| Any page | Admin SEO title/description override always wins | Admin → Products / Categories / Settings → SEO |

Category meta descriptions name the category with its search synonym and add facts from the live
products (capacity range, highest wattage, connectors, lowest price), so they stay true as stock
changes.

## Category map

Intent for all categories: commercial ("buy / price"), Saudi delivery. Page type: category listing.

### Headphones — `/c/headphones`
| | English | Arabic |
|---|---|---|
| Primary | headphones Saudi Arabia | سماعات |
| Secondary | earphones KSA, wireless headphones, Bluetooth headphones | سماعات بلوتوث، سماعات لاسلكية، سماعات رأس |
| Long-tail (attribute-driven) | ANC headphones Saudi Arabia, USB-C earphones, headphones with mic | سماعات عزل ضوضاء، سماعات USB-C، سماعة رأس بلوتوث |
| Implemented title | Headphones & Earphones in Saudi Arabia | سماعات في السعودية – سماعات رأس وأذن |
| Note | "wireless / Bluetooth" is added to the description only when the products' connectors include them | |

### Power banks — `/c/power-banks`
| | English | Arabic |
|---|---|---|
| Primary | power bank Saudi Arabia | باور بانك |
| Secondary | portable charger KSA, fast charging power bank | شاحن متنقل، بطارية متنقلة |
| Long-tail | power bank 20000mAh, power bank 10000mAh, 65W power bank for laptop, MagSafe power bank | باور بانك 20000، باور بانك 10000، باور بانك شحن سريع، باور بانك مغناطيسي |
| Implemented title | Power Banks & Portable Chargers in Saudi Arabia | باور بانك وشواحن متنقلة في السعودية |
| Cannibalisation | Capacity queries ("power bank 20000") belong to the product page with that capacity in its name; keep capacity + wattage + model in product names | |

### Charging adapters — `/c/charging-adapters`
| | English | Arabic |
|---|---|---|
| Primary | charger Saudi Arabia / wall charger | شاحن / راس شاحن |
| Secondary | fast charger KSA, USB-C charger, charging adapter | شاحن سريع، شاحن جداري، شاحن USB C |
| Long-tail | 20W USB-C charger iPhone, 65W charger laptop, GaN charger | شاحن ايفون 20 واط، شاحن 65 واط، شاحن تايب سي |
| Implemented title | Charging Adapters & Wall Chargers in Saudi Arabia | رؤوس شحن وشواحن جدارية في السعودية |

### Cables — `/c/cables`
| | English | Arabic |
|---|---|---|
| Primary | charging cable Saudi Arabia | كابل شحن / سلك شحن |
| Secondary | USB-C cable KSA, Lightning cable, fast charging cable | كيبل تايب سي، كابل ايفون، كابل شحن سريع |
| Long-tail | USB-C to USB-C cable 100W, USB-C to Lightning 1m, 2m charging cable | كابل تايب سي 100 واط، كابل ايفون 2 متر |
| Implemented title | Charging Cables in Saudi Arabia – USB-C & More | كابلات شحن في السعودية – USB-C ولايتنينج |
| Note | Arabic spellings vary (كابل / كيبل / سلك); keep the standard "كابل" in titles and let product descriptions use the others naturally | |

### Car essentials — `/c/car-essentials`
| | English | Arabic |
|---|---|---|
| Primary | car accessories Saudi Arabia | اكسسوارات سيارة |
| Secondary | car charger KSA, car phone holder | شاحن سيارة، حامل جوال للسيارة |
| Long-tail | fast car charger USB-C, magnetic car mount | شاحن سيارة سريع، حامل جوال مغناطيسي |
| Implemented title | Car Accessories & Car Chargers in Saudi Arabia | اكسسوارات ومستلزمات السيارة في السعودية |
| Note | The store's own name for the category is "Car Essentials / مستلزمات السيارة"; searchers more often say "accessories / اكسسوارات" — both appear | |

### Tech essentials — `/c/tech-essentials`
| | English | Arabic |
|---|---|---|
| Primary | tech accessories Saudi Arabia | اكسسوارات جوال / اكسسوارات تقنية |
| Secondary | phone accessories KSA, USB-C hub, phone stand | اكسسوارات الكترونية، موزع USB-C، ستاند جوال |
| Implemented title | Tech Accessories in Saudi Arabia – Shop Online | اكسسوارات تقنية في السعودية |

## Other pages

| Page | Target | Notes |
|---|---|---|
| Home | brand ("CELIBERY", "سيليبري", "celibery charger") + broad category set | Brand queries are the most realistic early wins |
| `/bundles` | gift sets, travel kit, Umrah travel kit (`طقم سفر`, `هدايا تقنية`) | Seasonal campaigns (Ramadan, Eid, National Day, Umrah) have their own campaign pages; refresh them each season instead of creating new URLs |
| Blog | informational: "how to choose a power bank", "is a 65W charger safe for iPhone", "power bank allowed on Saudi flights" | Each guide links to the matching category; only publish with verified facts |
| FAQ | delivery, payment (mada, Apple Pay, Tabby where enabled), returns, warranty | Answers come from Settings so they never contradict checkout |

## Product naming rule (biggest lever)

Product names are the titles. Use: **brand + product type + key spec + wattage + model**, e.g.
"CELIBERY Power Bank 20,000mAh 22.5W CEL20" / "باور بانك سليبري 20000 مللي أمبير 22.5 واط CEL20".
Put the main use in the short description ("for iPhone and Samsung", "fits in a pocket") only when true.

## Validation checklist (external)

1. Keyword Planner, location Saudi Arabia, languages Arabic and English: volumes for every primary/secondary term above.
2. Google Trends (Saudi Arabia): "باور بانك" vs "شاحن متنقل", "كابل" vs "سلك", seasonality around Ramadan and school season.
3. Manual SERP check from Saudi Arabia for each primary term: which page types rank (marketplaces, brand stores), and whether a category or product page is the better target.
4. After launch: Search Console → Performance, filter country = Saudi Arabia; move terms between pages where the wrong page ranks.
