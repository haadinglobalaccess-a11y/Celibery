import type { StarterPost } from './starter-posts';

/**
 * Comparison guides (website audit, 25 Dec 2026): the "which one" questions people ask Google and AI
 * assistants, answered in the first two sentences. Same rules as the other starter guides: general
 * guidance only, added as drafts, reviewed (Arabic by a native speaker) before publishing.
 */
export const COMPARISON_GUIDES: StarterPost[] = [
  {
    slug: '20000-vs-50000-mah-power-bank',
    tags: ['power-banks', 'comparison', 'travel'],
    categories: ['power-banks'],
    title: { en: '20,000 or 50,000 mAh power bank: which one should you buy?', ar: 'باور بانك 20,000 أم 50,000 مللي أمبير: أيهما تختار؟' },
    excerpt: {
      en: 'Choose 20,000 mAh if you fly or carry it every day: it is about 74 Wh and allowed in the cabin. Choose 50,000 mAh for camping, the car or power cuts: it is about 185 Wh and not allowed on planes.',
      ar: 'اختر 20,000 مللي أمبير إذا كنت تسافر بالطائرة أو تحمله كل يوم: يعادل نحو 74 واط ساعة ومسموح في المقصورة. واختر 50,000 مللي أمبير للكشتات والسيارة وانقطاع الكهرباء: يعادل نحو 185 واط ساعة وغير مسموح في الطائرة.',
    },
    body: {
      en: `The two sizes do different jobs. The first question is not how much power you want, but whether the power bank will ever go on a plane.

### What is the difference between 20,000 and 50,000 mAh?
- **Energy**: about 74 Wh against about 185 Wh.
- **Phone charges**: roughly 3 to 4 against 7 to 9 for a typical phone, because part of the energy is lost in conversion.
- **On a plane**: 20,000 mAh is within the 100 Wh cabin limit. 50,000 mAh is above the 160 Wh maximum and is refused.
- **Weight**: a 50,000 mAh model is much heavier. It suits a car or a camping bag, not a pocket.

### Who should buy 20,000 mAh?
Anyone who travels, goes for Umrah by plane, or carries the power bank to work. It covers a long day for two phones.

### Who should buy 50,000 mAh?
Families on road trips, campers, and homes that want a reserve during a power cut. It charges several devices over several days, but it also takes much longer to refill, so charge it the night before.

### Does a larger power bank charge my phone faster?
No. Speed depends on the output in watts (W) and on the phone, not on the capacity. Two power banks with 22.5W output charge the same phone at a similar speed, whatever their size.

### What should I check before buying?
- The capacity in Wh printed on the body, if you fly.
- The output of the USB-C port, in watts.
- Built-in cables that match your phones.`,
      ar: `لكل سعة استخدام مختلف. والسؤال الأول ليس كم تريد من الطاقة، بل هل ستأخذ الباور بانك معك في الطائرة؟

### ما الفرق بين 20,000 و50,000 مللي أمبير؟
- **الطاقة**: نحو 74 واط ساعة مقابل نحو 185 واط ساعة.
- **عدد شحنات الجوال**: من 3 إلى 4 شحنات تقريبًا مقابل 7 إلى 9 لجوال عادي، لأن جزءًا من الطاقة يضيع أثناء التحويل.
- **في الطائرة**: سعة 20,000 ضمن حد المقصورة وهو 100 واط ساعة. أما 50,000 فأعلى من الحد الأقصى 160 واط ساعة، ولا يُسمح بها.
- **الوزن**: سعة 50,000 أثقل بكثير، وتناسب السيارة أو حقيبة الكشتة لا الجيب.

### لمن تناسب سعة 20,000 مللي أمبير؟
لمن يسافر، أو يذهب إلى العمرة بالطائرة، أو يحمل الباور بانك إلى العمل. تكفي يومًا طويلًا لجوالين.

### لمن تناسب سعة 50,000 مللي أمبير؟
للعائلات في الرحلات البرية، ولمحبي الكشتات، وللبيت كاحتياط عند انقطاع الكهرباء. تشحن عدة أجهزة على مدى أيام، لكن إعادة شحنها تستغرق وقتًا أطول بكثير، فاشحنها في الليلة السابقة.

### هل تشحن السعة الأكبر جوالي أسرع؟
لا. السرعة تعتمد على القدرة بالواط وعلى الجوال نفسه، لا على السعة. جهازان بقدرة 22.5 واط يشحنان الجوال نفسه بسرعة متقاربة مهما اختلفت سعتهما.

### ماذا أراجع قبل الشراء؟
- السعة بالواط ساعة المطبوعة على الجهاز إذا كنت تسافر جوًا.
- قدرة منفذ USB-C بالواط.
- الكابلات المدمجة المناسبة لجوالاتك.`,
    },
  },
  {
    slug: 'gan-vs-normal-charger',
    tags: ['chargers', 'gan', 'comparison'],
    categories: ['charging-adapters'],
    title: { en: 'GaN charger or normal charger: what is the difference?', ar: 'شاحن GaN أم الشاحن العادي: ما الفرق بينهما؟' },
    excerpt: {
      en: 'A GaN charger gives the same power as a normal silicon charger in a smaller body with less wasted heat. For one phone a normal 20–30W charger is enough; for a laptop plus a phone, GaN is the better buy.',
      ar: 'شاحن GaN يعطي قدرة الشاحن العادي نفسها بحجم أصغر وحرارة مهدرة أقل. لجوال واحد يكفيك شاحن عادي بقدرة 20 إلى 30 واط، أما للابتوب مع جوال فشاحن GaN هو الخيار الأفضل.',
    },
    body: {
      en: `GaN (gallium nitride) is the material of the switching parts inside the charger. Normal chargers use silicon.

### GaN or normal: how do they compare?
- **Size**: at the same wattage a GaN charger is usually smaller.
- **Heat**: GaN wastes less energy as heat. Any powerful charger still gets warm, and that is normal.
- **Ports**: the space saved is often used for more ports, so one charger serves several devices.
- **Price**: GaN usually costs more at the same wattage.

### Does GaN charge a phone faster?
Not by itself. Speed depends on the wattage and on the standard (PD, PPS or QC) that the phone supports. A 30W GaN charger and a 30W silicon charger with the same standard charge a phone at the same speed.

### When is a normal charger enough?
When you charge one phone at the bedside. A 20–30W USB-C charger does the job for less.

### When is GaN worth it?
When you want one charger for a laptop, a phone and earbuds, or when you travel and want one small plug instead of three. Look for 65W or more.

### Is a GaN charger safe?
Yes, if it is made by a known brand with protection against over-temperature, over-current and over-voltage. The device decides how much power it takes.`,
      ar: `نتريد الغاليوم (GaN) هو المادة المستخدمة في مكونات التحويل داخل الشاحن، أما الشواحن العادية فتستخدم السيليكون.

### ما الفرق بين شاحن GaN والشاحن العادي؟
- **الحجم**: عند القدرة نفسها يكون شاحن GaN أصغر عادةً.
- **الحرارة**: يهدر GaN طاقة أقل على شكل حرارة. وأي شاحن قوي يسخن قليلًا، وهذا طبيعي.
- **المنافذ**: تُستغل المساحة الموفرة غالبًا في منافذ أكثر، فيخدم شاحن واحد عدة أجهزة.
- **السعر**: شاحن GaN أغلى عادةً عند القدرة نفسها.

### هل يشحن GaN الجوال أسرع؟
ليس بذاته. السرعة تعتمد على القدرة بالواط وعلى التقنية التي يدعمها الجوال (PD أو PPS أو QC). شاحن GaN بقدرة 30 واط وشاحن سيليكون بقدرة 30 واط وبالتقنية نفسها يشحنان الجوال بالسرعة نفسها.

### متى يكفي الشاحن العادي؟
عندما تشحن جوالًا واحدًا بجانب السرير. شاحن USB-C بقدرة 20 إلى 30 واط يؤدي الغرض بسعر أقل.

### متى يستحق GaN سعره؟
عندما تريد شاحنًا واحدًا للابتوب والجوال والسماعات، أو عندما تسافر وتريد قابسًا صغيرًا بدل ثلاثة. ابحث عن 65 واط أو أكثر.

### هل شاحن GaN آمن؟
نعم، إذا كان من علامة معروفة ومزودًا بحماية من ارتفاع الحرارة والتيار والجهد. والجهاز هو الذي يحدد مقدار الطاقة التي يأخذها.`,
    },
  },
  {
    slug: 'charger-for-iphone-16-and-samsung-s25',
    tags: ['chargers', 'iphone', 'samsung', 'comparison'],
    categories: ['charging-adapters'],
    title: { en: 'Which charger do iPhone 16 and Samsung S25 need?', ar: 'أي شاحن يناسب آيفون 16 وسامسونج S25؟' },
    excerpt: {
      en: 'iPhone 16 fast-charges with any USB-C PD charger of 20W or more. Samsung S25 needs 25W, and S25+ and S25 Ultra need a 45W charger with PPS to reach full speed.',
      ar: 'يُشحن آيفون 16 شحنًا سريعًا بأي شاحن USB-C يدعم PD بقدرة 20 واط أو أكثر. أما سامسونج S25 فيحتاج 25 واط، ويحتاج S25+ وS25 Ultra إلى شاحن 45 واط يدعم PPS للوصول إلى السرعة الكاملة.',
    },
    body: {
      en: `Both phones charge over USB-C, so one charger can serve both. What differs is the power and the fast-charging standard.

### What does each phone need?
- **iPhone 16, 16 Plus, 16 Pro and 16 Pro Max**: USB-C PD, 20W or more.
- **Samsung Galaxy S25**: USB-C PD with PPS, 25W.
- **Samsung Galaxy S25+ and S25 Ultra**: USB-C PD with PPS, 45W.

### What is PPS?
Programmable Power Supply is a part of the PD standard that adjusts the voltage in small steps. Samsung uses it for "Super Fast Charging". Without PPS the phone still charges, only more slowly.

### Can one charger do both?
Yes. A 45W or 65W USB-C charger with PD and PPS covers both phones. Each phone takes only the power it supports.

### Which cable do I need?
A USB-C to USB-C cable for both. For 45W charging on a Samsung phone, use a cable rated for 5A.

### Does the total power on the box matter?
Check the output of each port. On a multi-port charger the total is shared, so a 65W charger may give 45W and 20W when two devices are connected.`,
      ar: `يُشحن الجوالان عبر USB-C، لذلك يمكن لشاحن واحد أن يخدمهما معًا. الفرق في القدرة وفي تقنية الشحن السريع.

### ماذا يحتاج كل جوال؟
- **آيفون 16 و16 بلس و16 برو و16 برو ماكس**: شاحن USB-C يدعم PD بقدرة 20 واط أو أكثر.
- **سامسونج جالاكسي S25**: شاحن USB-C يدعم PD مع PPS بقدرة 25 واط.
- **سامسونج جالاكسي S25+ وS25 Ultra**: شاحن USB-C يدعم PD مع PPS بقدرة 45 واط.

### ما هي تقنية PPS؟
هي جزء من معيار PD يضبط الجهد بخطوات صغيرة، وتستخدمها سامسونج في الشحن فائق السرعة. وبدونها يُشحن الجوال أيضًا لكن بسرعة أقل.

### هل يكفي شاحن واحد للجوالين؟
نعم. شاحن USB-C بقدرة 45 أو 65 واط يدعم PD وPPS يناسب الجوالين، ويأخذ كل جوال القدرة التي يدعمها فقط.

### أي كابل أحتاج؟
كابل USB-C إلى USB-C للجوالين. وللشحن بقدرة 45 واط على جوال سامسونج استخدم كابلًا يتحمل 5 أمبير.

### هل تهم القدرة الإجمالية المكتوبة على العلبة؟
راجع قدرة كل منفذ. في الشاحن متعدد المنافذ تتوزع القدرة الإجمالية، فقد يعطي شاحن 65 واط قدرة 45 و20 واط عند توصيل جهازين.`,
    },
  },
];
