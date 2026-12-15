# Legal and Trust Pages, and Saudi Compliance Checklist

**Deliverable 6** · 30 November 2026
**This is not legal advice.** It lists what the store currently shows, what Saudi rules generally require according to the sources below, and what the client's counsel must confirm. Nothing here invents company details, addresses or certifications. Every bracketed `[ … ]` value must come from the client.

## Update, 15 December 2026: policy texts v3

- **Privacy:** payment providers are named from the active gateways (`{{paymentProviders}}`: MyFatoorah / Moyasar / Tabby), no longer hard-coded.
- **Returns:** states that the window is never shorter than the 7-day statutory withdrawal period (E-Commerce Law) and does not limit statutory rights. The admin can no longer set a window below 7 days, and `npm run migrate` raises any shorter stored value to 7.
- **Terms:** new "Complaints" section: contact the store first, then the Ministry of Commerce (1900, "Balagh Tijari" app, mc.gov.sa).
- **Badge mismatch resolved:** the default product badges now state the enforced return window and warranty ("7-Day Return/Refund" while the window is 7). Set the window to 30 in Settings if the store really offers 30 days. Admin-written badge titles are shown as written.
- `npm run migrate` applies these exact lines to draft pages only, with the old text kept in page history. Approved pages are never changed; the migration lists them so staff can update them.

## Update, 1 December 2026: policy texts v2

- All six policies are rewritten as complete, customer-facing texts in Arabic and English (`server/src/seed/policies.ts`). The draft banners and `[brackets]` are gone. A new **Payment & Security** page is linked from the footer.
- Store facts are **live placeholders** filled from Admin → Settings: return window, warranty period, delivery cost and estimate, courier, payment methods, VAT rate, trade name, CR, VAT number, address and contacts. The policy therefore always matches what the system enforces. A line whose value is not entered yet (e.g. CR) is simply not shown.
- The footer no longer shows "CR: Coming soon". The CR and VAT lines appear once entered.
- SEO: the opening summary is the meta description, plus WebPage structured data, a visible "last updated" date, internal links between the policies, and semantic HTML (headings, lists, links) for crawlers.
- **To go live:** deploy, then run `npm run migrate` (it replaces only untouched first drafts and keeps the old text in the page history). Then fill in Admin → Settings (CR, VAT, legal name, address, email, phone, delivery estimate, **return window**), and approve each policy in Admin → Website content → Policy pages. Only approved policies are listed in the sitemap and served to search engines.
- **Mismatch to resolve:** the product trust badge says "30-Day Return/Refund", while the return window setting (what the system enforces) defaults to **7 days**. Either set the return window to 30 in Settings, or change the badge. Both must say the same.
- Counsel review is still recommended before approval, especially for the return-shipping cost, warranty exclusions and liability clauses.

## 1. Pages: current state (30 Nov, before v2)

All policy pages are edited in **Admin → Website content → Policy pages** (`/{lang}/page/<slug>`). Both language versions live in the same record, so Arabic and English are edited side by side.

| # | Page | Exists | Where | Status | Action |
|---|---|---|---|---|---|
| 1 | Privacy Policy | Yes | `/page/privacy` | **Draft**, placeholders | Counsel review. Use the updated draft in §3 (new installs get it automatically; **production must be edited in Admin**) |
| 2 | Terms and Conditions | Yes | `/page/terms` | **Draft**: seller identity blank | Client supplies the trade name, CR, VAT and address; counsel approves |
| 3 | Refund Policy | Yes | `/page/refunds` | Draft | Client sets the refund timing and the COD refund method |
| 3b | Returns & Exchanges | Yes | `/page/returns` | Draft | Return window (days), conditions, who pays return shipping. Must match Admin → Settings → Returns (the window the system enforces) |
| 4 | Shipping & Delivery | Yes | `/page/shipping` | Draft | Delivery days. Must match Admin → Settings → Delivery |
| 5 | Contact Us | Yes | `/contact` | Shows configured contacts; **email and phone empty** | Client supplies an email, phone, WhatsApp and hours |
| 6 | About Us | Yes | `/about` | Brand copy | Only claims the client confirms (Q32) |
| 7 | Cookie Policy | Covered as a section of the Privacy Policy | — | The site uses **one essential session cookie** and local storage; no analytics or advertising cookies | No banner is needed for essential-only use (confirm with counsel). **If analytics or ad pixels are added later, a consent banner and a separate cookie policy become necessary** |
| 8 | Payment & Security information | Partly (FAQ, payment logos, checkout notes) | `/faq` | — | Add an FAQ entry: "Card details are entered on [gateway]'s secure page; CELIBERY never sees or stores your card number." **Do not claim PCI DSS certification** for CELIBERY itself; the gateway holds it |
| 9 | FAQ | Yes | `/faq` | Admin-managed | Review that answers match the policies |
| 10 | Warranty Policy | Yes | `/page/warranty` | Draft: "two years (as confirmed by CELIBERY)" | Client confirms the period, coverage and exclusions |
| 11 | Order Tracking | Yes | `/track` | Working (order number plus email or phone) | — |
| 12 | Customer Privacy & Data Requests | Section in the Privacy Policy draft (§3) | — | — | Name the mailbox and response time. Staff process: §4 |

**Visibility:** the footer links Shipping, Returns, Refunds, Warranty, Privacy and Terms on every page. **Checkout now links Terms, Privacy and Returns** next to the agreement sentence (changed in this audit). The footer shows CR and VAT, or "pending" while they are empty, and the Saudi Business Center badge once `sbcVerified` is set.

**Draft banners:** every policy currently starts with "DRAFT — pending review…". The store must not take real orders while the policies say this (H-05).

## 2. Saudi requirements to confirm with counsel

| # | Requirement (as generally summarised; verify the official text) | Source | Store status |
|---|---|---|---|
| E-1 | Show the seller's **name, address and contact means** (email and phone), and the **CR number** if one exists. A store registered with an authentication entity (Saudi Business Center) may be exempt from showing its name and address | E-Commerce Law (Royal Decree M/126, 1440H) and Implementing Regulations (2020), Ministry of Commerce | **Blank: blocker** |
| E-2 | Show the **VAT number** where VAT-registered (and VAT-compliant invoices: ZATCA) | Implementing Regulations; ZATCA | Blank. Confirm the invoice format with ZATCA / the accountant |
| E-3 | Clear information on products, total price incl. taxes and delivery, payment, delivery and **cancellation/return** terms **before** the contract | E-Commerce Law | Implemented in the product pages, cart and checkout. The policy texts are drafts |
| E-4 | Register the online store / complete Saudi Business Center e-commerce verification | Ministry of Commerce / SBC | Unknown (Q30) |
| E-5 | Keep records of transactions | E-Commerce Law | Orders, payment and refund ledgers, admin audit log (retained) |
| P-1 | **PDPL**: a privacy notice at collection (purpose, legal basis, recipients, retention, rights, controller identity) | PDPL and Implementing Regulations (SDAIA); enforceable since 14 Sep 2024 | Updated draft (§3), pending counsel |
| P-2 | Data subject rights: access, copy, correction, deletion | PDPL | Process in §4. Customers can edit their profile and addresses in Account. Deletion is done by staff |
| P-3 | Breach notification to SDAIA (and to data subjects where harmful) within the regulatory time limit | PDPL Implementing Regulations | Incident plan references it. **Counsel confirms the time limit and contact** |
| P-4 | **Cross-border transfer** rules (Data Transfer Regulation, updated Sep 2024): SDAIA standard contractual clauses / risk assessment for providers outside KSA | SDAIA | **Open (Q33).** Processors outside KSA: Atlas (region TBD), Railway, Cloudflare, email provider, Meta WhatsApp, gateways, **the AI chat provider**, Sentry, `api.country.is` |
| P-5 | Register with SDAIA's national data governance platform where required (draft amendments published Oct 2026 may widen this) | SDAIA | **Counsel to assess** |
| P-6 | Marketing messages need consent and an opt-out | PDPL; CST rules for SMS/WhatsApp | Order updates are transactional. The newsletter has explicit sign-up. Do not use checkout data for marketing without consent |
| G-1 | Payment provider compliance (merchant agreement, PCI scope, Apple Pay domain verification, Tabby merchant terms) | Moyasar / Tabby | Pending keys (H-08) |

**Sources consulted (30 Nov 2026):** [E-Commerce Law text (MISA)](https://misa.gov.sa/app/uploads/2025/07/E-Commerce-Law.pdf); [Ministry of Commerce announcement](https://mc.gov.sa/en/mediacenter/News/Pages/14-10-19-01.aspx); summaries by [Al Tamimi](https://tamimi.com/law-update-articles/theres-something-in-your-cart-an-update-on-e-commerce-in-saudi-arabia), [CMS](https://cms.law/en/sau/legal-updates/Saudi-Arabia-implements-its-new-E-Commerce-Law), [Clyde & Co: PDPL enforcement](https://www.clydeco.com/en/insights/2024/09/saudi-arabia-s-personal-data-protection-law-become), [Clyde & Co: Oct 2026 draft amendments](https://www.clydeco.com/en/insights/2026/10/sdaia-publishes-draft-amendments-to-the-pdpl), [PwC: PDPL Part 3](https://pwc.com/m1/en/media-centre/2024/documents/PDPL-Part-3-EN-2nd-Edition.pdf). Law-firm summaries are secondary sources. **Counsel must check the official SDAIA and Ministry of Commerce texts.**

## 3. Privacy Policy: updated draft
The full bilingual draft is in `server/src/seed/base-data.ts` (`slug: 'privacy'`). Compared with the earlier draft, it adds:
- the controller identity placeholder (trade name, CR, address, privacy contact);
- checkout progress saved temporarily (abandoned-checkout drafts, auto-deleted after the configured retention);
- support chat transcripts (kept 180 days after the last message) and processing by an **AI provider**;
- technical data (IP, browser) for security;
- the list of processor categories (courier, payment, email/WhatsApp, hosting, database, media, AI) and the IP-to-country lookup;
- browser storage: one essential cookie plus local storage; no analytics or ad cookies;
- data-subject rights and how to exercise them.

**To publish:** copy the text into Admin → Policy pages → Privacy, fill every `[ … ]`, have counsel approve it, and remove the draft note.

## 4. Data-subject request procedure (staff)
1. Requests arrive by the privacy email or a support ticket. Log the date received.
2. Verify identity: the request must come from the account email, or the person must confirm order number plus phone. Never send data to an unverified address.
3. **Access or copy:** export the customer's profile, addresses, orders and tickets from Admin and send them as a password-protected file.
4. **Correction:** edit in Admin → Customers, or ask the customer to edit it in Account.
5. **Deletion:** deactivate the account and anonymise the profile. **Order and invoice records must be kept** for tax and commercial-records retention periods (counsel confirms the periods). Anonymise the name and contact on old orders only once the retention period has ended.
6. Reply within the period counsel sets. Record the outcome.

## 5. Owner sign-off

| Item | Supplied / approved by | Date |
|---|---|---|
| Trade name, CR, VAT, address | | |
| Contact email, phone, WhatsApp, hours | | |
| Return window, refund timing, shipping days, warranty terms | | |
| Counsel approval of Privacy, Terms, Returns, Refunds, Shipping, Warranty (ar and en) | | |
| Data-residency decision (Q33) and transfer safeguards | | |
| SBC verification | | |
