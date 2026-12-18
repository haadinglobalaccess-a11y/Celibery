import type { StarterPost } from './starter-posts';

/**
 * Buying guides for questions shoppers in Saudi Arabia ask (Umrah, flights, iPhone charging, car,
 * gifts). Same rules as the other starter guides: general guidance only, added as drafts and
 * reviewed (Arabic by a native speaker) before publishing.
 *
 * Flight rules change: press reports from May 2026 say GACA limits passengers to two power banks and
 * bans charging them in flight. GACA's own text was not available when this was written, so the
 * articles send the reader to the airline. Re-check before publishing.
 */
export const KSA_GUIDES: StarterPost[] = [
  {
    slug: 'best-power-bank-for-umrah',
    tags: ['umrah', 'power-banks', 'travel'],
    categories: ['power-banks'],
    maxCapacityMah: 27000,
    title: { en: 'Which power bank is best for Umrah? Size, weight and flight rules', ar: 'ما أفضل باور بانك للعمرة؟ السعة والوزن وقواعد الطيران' },
    excerpt: {
      en: 'For most pilgrims a 10,000–20,000 mAh power bank is the best choice for Umrah: enough for a full day of calls, maps and photos, light enough to carry, and under the 100 Wh flight limit.',
      ar: 'لمعظم المعتمرين، الباور بانك بسعة 10,000 إلى 20,000 مللي أمبير هو الأنسب للعمرة: يكفي ليوم كامل من المكالمات والخرائط والصور، وخفيف الحمل، وأقل من حد 100 واط ساعة في الطائرة.',
    },
    body: {
      en: `During Umrah your phone is your map, your permit, your camera and your way to find your family. Long hours away from the hotel drain it quickly, so a power bank is one of the most useful things in your bag.

### What capacity do I need for Umrah?
- **10,000 mAh**: one person, one phone, one long day. The lightest choice for walking.
- **20,000 mAh**: two phones, or one phone for two days. The best balance for couples and families.
- **More than 27,000 mAh**: above the usual 100 Wh flight limit, so not suitable if you arrive by plane.

### Can I bring it on the flight to Jeddah or Madinah?
Yes, in your cabin bag and never in checked luggage, if it is 100 Wh or less. A 20,000 mAh power bank is about 74 Wh. Press reports from May 2026 say flights in Saudi Arabia allow two power banks per passenger and do not allow charging them on board. Check with your airline before you travel.

### Should I choose built-in cables?
Built-in cables are practical in crowds: nothing to untangle and nothing to lose. If your family uses both iPhone and Android, check that the power bank has the right connector for each phone, or a free port for your own cable.

### How do I keep my phone charged all day?
- Charge the phone and the power bank at the hotel every night.
- Lower the screen brightness and close apps you are not using.
- Download maps before you leave, so the phone uses less data.
- Keep both devices in the shade. Heat drains and damages batteries.

### Which plug do I need at the hotel?
Saudi Arabia mostly uses the three-pin UK-style plug (type G). If you come from another country, bring a charger with this plug or a travel adapter. A charger with several ports lets the whole family charge from one socket.

### Umrah charging checklist
- Power bank with the capacity printed clearly on it
- Wall charger with a type G plug
- One cable for each type of phone
- A small pouch to keep everything together`,
      ar: `أثناء العمرة يكون جوالك هو الخريطة والتصريح والكاميرا ووسيلة الوصول إلى عائلتك. الساعات الطويلة خارج الفندق تستهلك البطارية بسرعة، لذلك يُعد الباور بانك من أكثر الأشياء فائدة في حقيبتك.

### ما السعة التي أحتاجها للعمرة؟
- **10,000 مللي أمبير**: لشخص واحد وجوال واحد ويوم طويل. الخيار الأخف أثناء المشي.
- **20,000 مللي أمبير**: لجوالين، أو لجوال واحد ليومين. الخيار الأكثر توازناً للأزواج والعائلات.
- **أكثر من 27,000 مللي أمبير**: أعلى من حد الطيران المعتاد 100 واط ساعة، فلا يناسبك إذا كنت قادماً بالطائرة.

### هل يمكنني أخذه في الطائرة إلى جدة أو المدينة؟
نعم، في حقيبة المقصورة وليس في الأمتعة المشحونة، بشرط ألا يتجاوز 100 واط ساعة. باور بانك 20,000 مللي أمبير يساوي تقريباً 74 واط ساعة. وذكرت تقارير صحفية في مايو 2026 أن الرحلات في السعودية تسمح بجهازين لكل مسافر ولا تسمح بشحنهما على متن الطائرة. تأكد من شركة الطيران قبل السفر.

### هل أختار باور بانك بكابلات مدمجة؟
الكابلات المدمجة عملية في الزحام: لا تتشابك ولا تضيع. وإذا كانت عائلتك تستخدم آيفون وأندرويد معاً، فتأكد أن الباور بانك يحتوي على الطرف المناسب لكل جوال، أو على منفذ إضافي لكابلك الخاص.

### كيف أحافظ على شحن جوالي طوال اليوم؟
- اشحن الجوال والباور بانك في الفندق كل ليلة.
- خفّض سطوع الشاشة وأغلق التطبيقات التي لا تستخدمها.
- حمّل الخرائط قبل الخروج لتقليل استهلاك البيانات.
- أبقِ الجهازين في الظل، فالحرارة تستهلك البطارية وتضرها.

### ما نوع القابس الذي أحتاجه في الفندق؟
تستخدم السعودية غالباً القابس الثلاثي بالطراز البريطاني (النوع G). إذا كنت قادماً من بلد آخر فأحضر شاحناً بهذا القابس أو محوّل سفر. والشاحن متعدد المنافذ يتيح للعائلة كلها الشحن من مقبس واحد.

### قائمة الشحن للعمرة
- باور بانك مكتوبة عليه السعة بوضوح
- شاحن جداري بقابس من النوع G
- كابل لكل نوع من الجوالات
- حقيبة صغيرة لحفظ كل شيء معاً`,
    },
  },
  {
    slug: 'power-bank-flight-rules-saudi-arabia',
    tags: ['travel', 'power-banks', 'flights'],
    categories: ['power-banks'],
    maxCapacityMah: 27000,
    title: { en: 'Power banks on flights in Saudi Arabia: how many mAh are allowed?', ar: 'الباور بانك في الطائرة في السعودية: كم مللي أمبير مسموح؟' },
    excerpt: {
      en: 'Power banks up to 100 Wh, about 27,000 mAh, may travel in your cabin bag only. Reports from May 2026 say Saudi flights allow two per passenger and no charging on board.',
      ar: 'يُسمح بالباور بانك حتى 100 واط ساعة، أي نحو 27,000 مللي أمبير، في حقيبة المقصورة فقط. وتشير تقارير مايو 2026 إلى السماح بجهازين لكل مسافر ومنع شحنهما على متن الطائرة.',
    },
    body: {
      en: `Airlines look at watt-hours (Wh), but most power banks are sold by mAh. Here is how to check yours before you reach the airport.

### How many mAh can I take on a plane?
Up to about **27,000 mAh**, which equals 100 Wh at the usual 3.7 V cell voltage. Between 100 and 160 Wh you need the airline's approval first. Above 160 Wh, about 43,000 mAh, is not allowed for passengers.

### How do I calculate watt-hours?
Multiply mAh by 3.7 and divide by 1,000:
- **10,000 mAh** = 37 Wh: within the limit
- **20,000 mAh** = 74 Wh: within the limit
- **30,000 mAh** = 111 Wh: airline approval needed
- **50,000 mAh** = 185 Wh: not allowed
- **60,000 mAh** = 222 Wh: not allowed
If the Wh value is printed on the power bank, use that number.

### Can I put a power bank in checked luggage?
No. Power banks count as spare lithium batteries and must stay in the cabin with you.

### How many power banks can I carry?
Press reports from May 2026 say Saudi Arabia's civil aviation authority, GACA, limits each passenger to **two power banks**. Airlines can be stricter, so check the baggage page of your airline.

### Can I use a power bank during the flight?
Do not plan on it. The same reports say recharging a power bank on board is banned, and airlines may also restrict using it to charge your phone. Charge your devices before boarding and follow the crew's instructions.

### How should I pack it?
- Keep it in a bag you can reach, switched off.
- Protect the ports from metal objects such as keys and coins.
- Make sure the capacity label is readable. Security staff may ask to see it.
- Never fly with a swollen or damaged power bank.

### What about very large power banks?
Models of 50,000 mAh and more are made for road trips, camping and home use. If you fly often, choose 20,000 mAh or less.

Rules can change. Your airline's current policy is always the final answer.`,
      ar: `تعتمد شركات الطيران على الواط ساعة (Wh)، بينما يُباع معظم الباور بانك بالمللي أمبير. إليك طريقة التأكد قبل الوصول إلى المطار.

### كم مللي أمبير مسموح في الطائرة؟
حتى **27,000 مللي أمبير** تقريباً، أي ما يعادل 100 واط ساعة بجهد الخلية المعتاد 3.7 فولت. ومن 100 إلى 160 واط ساعة تحتاج موافقة شركة الطيران مسبقاً. أما ما فوق 160 واط ساعة، أي نحو 43,000 مللي أمبير، فغير مسموح للمسافرين.

### كيف أحسب الواط ساعة؟
اضرب المللي أمبير في 3.7 ثم اقسم على 1000:
- **10,000 مللي أمبير** = 37 واط ساعة: ضمن الحد
- **20,000 مللي أمبير** = 74 واط ساعة: ضمن الحد
- **30,000 مللي أمبير** = 111 واط ساعة: يحتاج موافقة شركة الطيران
- **50,000 مللي أمبير** = 185 واط ساعة: غير مسموح
- **60,000 مللي أمبير** = 222 واط ساعة: غير مسموح
إذا كانت قيمة الواط ساعة مطبوعة على الجهاز فاعتمدها.

### هل يمكن وضع الباور بانك في الأمتعة المشحونة؟
لا. يُعامل الباور بانك كبطارية ليثيوم احتياطية، ويجب أن يبقى معك في المقصورة.

### كم باور بانك يمكنني أن أحمل؟
ذكرت تقارير صحفية في مايو 2026 أن الهيئة العامة للطيران المدني في السعودية حددت **جهازين لكل مسافر**. وقد تكون بعض شركات الطيران أكثر تشدداً، لذلك راجع صفحة الأمتعة لدى شركتك.

### هل يمكنني استخدام الباور بانك أثناء الرحلة؟
لا تعتمد على ذلك. تشير التقارير نفسها إلى منع إعادة شحن الباور بانك على متن الطائرة، وقد تقيّد شركات الطيران أيضاً استخدامه لشحن الجوال. اشحن أجهزتك قبل الصعود واتبع تعليمات الطاقم.

### كيف أحمله بطريقة صحيحة؟
- ضعه في حقيبة قريبة منك وهو مطفأ.
- احمِ المنافذ من الأجسام المعدنية مثل المفاتيح والعملات.
- تأكد أن ملصق السعة واضح، فقد يطلب موظفو الأمن رؤيته.
- لا تسافر أبداً بباور بانك منتفخ أو تالف.

### ماذا عن الباور بانك الكبير جداً؟
الموديلات بسعة 50,000 مللي أمبير وأكثر مناسبة لرحلات البر والطرق الطويلة والمنزل. إذا كنت تسافر جواً باستمرار فاختر 20,000 مللي أمبير أو أقل.

قد تتغير القواعد، وسياسة شركة الطيران الحالية هي المرجع النهائي دائماً.`,
    },
  },
  {
    slug: 'how-many-watts-iphone-charger',
    tags: ['chargers', 'iphone', 'buying-guide'],
    categories: ['charging-adapters'],
    title: { en: 'How many watts does an iPhone charger need? 20W, 40W or 65W', ar: 'كم واط يحتاج شاحن الآيفون؟ 20 أو 40 أو 65 واط' },
    excerpt: {
      en: 'A 20W USB-C charger is enough to fast-charge iPhone 12 to iPhone 16. iPhone 17, 17 Pro and 17 Pro Max reach their top speed with 40W or more.',
      ar: 'شاحن USB-C بقدرة 20 واط يكفي للشحن السريع من آيفون 12 إلى آيفون 16. أما آيفون 17 و17 برو و17 برو ماكس فتصل إلى أعلى سرعة مع 40 واط أو أكثر.',
    },
    body: {
      en: `Many iPhones are sold without a charger in the box, so the choice is yours. The right one depends on your model and on what else you want to charge.

### Which charger does my iPhone need?
- **iPhone 17, 17 Pro and 17 Pro Max**: 40W or more. Apple states up to 50% in around 20 minutes.
- **iPhone Air and iPhone 12 to iPhone 16**: 20W or more, for up to 50% in around 30 minutes.
These times start from an empty battery. Heat and phone use make charging slower.

### Is a 65W charger safe for an iPhone?
Yes. With USB Power Delivery (PD), the iPhone and the charger agree on the power, and the phone takes only what it supports. A 65W charger will not push 65W into it.

### So why buy 65W or 100W?
For your other devices. One multi-port charger can charge a laptop, an iPhone and earbuds together. Remember that the total power is shared between the ports in use.

### Which cable do I need?
- **iPhone 15 and later**: USB-C to USB-C.
- **iPhone 14 and earlier**: USB-C to Lightning for fast charging.
A USB-A to Lightning cable also works, but it charges more slowly than USB-C with PD.

### Why is my iPhone charging slowly?
- The charger has no USB-C PD port, or it is below 20W.
- The cable is USB-A, damaged or low quality.
- The phone is hot. Take it out of the sun and remove a thick case.
- The battery is above 80%. Charging slows down there on purpose, to protect it.

### What should I check before buying?
Look for USB-C with PD, the output of each port and not only the total, and a type G plug for sockets in Saudi Arabia.`,
      ar: `تُباع كثير من أجهزة آيفون بدون شاحن في العلبة، لذلك يعود الاختيار إليك. ويعتمد الشاحن المناسب على موديل جوالك والأجهزة الأخرى التي تريد شحنها.

### أي شاحن يحتاجه جوالي الآيفون؟
- **آيفون 17 و17 برو و17 برو ماكس**: 40 واط أو أكثر. تذكر Apple أن الشحن يصل إلى 50% خلال 20 دقيقة تقريباً.
- **آيفون Air ومن آيفون 12 إلى آيفون 16**: 20 واط أو أكثر، للوصول إلى 50% خلال 30 دقيقة تقريباً.
تُحسب هذه المدة من بطارية فارغة، والحرارة واستخدام الجوال يبطئان الشحن.

### هل شاحن 65 واط آمن على الآيفون؟
نعم. مع تقنية USB Power Delivery (PD) يتفق الآيفون والشاحن على القدرة، ويأخذ الجوال ما يدعمه فقط. لن يدفع شاحن 65 واط كامل قدرته إلى الجوال.

### إذن لماذا أشتري 65 أو 100 واط؟
من أجل أجهزتك الأخرى. شاحن واحد متعدد المنافذ يشحن اللابتوب والآيفون والسماعات معاً. وتذكر أن القدرة الإجمالية تتوزع على المنافذ المستخدمة.

### أي كابل أحتاج؟
- **آيفون 15 وما بعده**: كابل USB-C إلى USB-C.
- **آيفون 14 وما قبله**: كابل USB-C إلى Lightning للشحن السريع.
كابل USB-A إلى Lightning يعمل أيضاً، لكنه أبطأ من USB-C مع PD.

### لماذا يشحن الآيفون ببطء؟
- الشاحن بدون منفذ USB-C PD، أو قدرته أقل من 20 واط.
- الكابل من نوع USB-A أو تالف أو ضعيف الجودة.
- الجوال ساخن. أبعده عن الشمس وانزع الغطاء السميك.
- البطارية فوق 80%، وهنا يبطئ الشحن عمداً لحمايتها.

### ماذا أراجع قبل الشراء؟
ابحث عن منفذ USB-C يدعم PD، وعن قدرة كل منفذ وليس الإجمالي فقط، وعن قابس من النوع G المناسب للمقابس في السعودية.`,
    },
  },
  {
    slug: 'car-charger-guide-saudi-arabia',
    tags: ['car', 'chargers', 'buying-guide'],
    categories: ['car-essentials'],
    title: { en: 'How to choose a car charger for Saudi roads and summer heat', ar: 'كيف تختار شاحن السيارة المناسب لطرق السعودية وحرارة الصيف' },
    excerpt: {
      en: 'Choose a car charger with at least one USB-C PD port of 20W or more, a second port for a passenger, and a firm fit in the 12V socket.',
      ar: 'اختر شاحن سيارة بمنفذ USB-C PD واحد على الأقل بقدرة 20 واط أو أكثر، ومنفذ ثانٍ للراكب، وثبات جيد في مقبس 12 فولت.',
    },
    body: {
      en: `Navigation, music and calls use a lot of battery on a long drive. A good car charger should fill your phone faster than the maps app drains it.

### How many watts should a car charger have?
- **20–30W USB-C PD**: fast charging for most phones.
- **45W or more**: for tablets and some laptops.
The built-in USB-A port in many cars gives much less power, so the phone may barely gain charge while you navigate.

### USB-C or USB-A?
USB-C with PD is the best choice for recent iPhone and Android phones. A USB-A port with Quick Charge (QC) helps with older cables and some Android phones. A charger with both suits most families.

### Does summer heat affect charging?
Yes. Phones slow down or pause charging when they are too hot.
- Keep the phone away from direct sun on the dashboard.
- Let the cabin cool before you start charging.
- Do not leave phones or power banks in a parked car. Heat can damage lithium batteries and make them unsafe.

### Why do I need a phone holder?
Using a handheld phone while driving is dangerous and is a traffic violation in Saudi Arabia. A holder keeps the map in view and your hands on the wheel. Set your route before you move, and place the holder where it does not block the road.

### Can I leave the charger plugged in?
Some cars keep the 12V socket on after the engine stops. A charger draws very little when idle, but unplug it if the car will be parked for many days.

### Road trip checklist
- Car charger with USB-C PD
- One cable for each phone type
- Phone holder
- Charged power bank for stops, carried with you when you leave the car`,
      ar: `تستهلك الملاحة والموسيقى والمكالمات كثيراً من البطارية في الطرق الطويلة. شاحن السيارة الجيد يشحن جوالك أسرع مما يستهلكه تطبيق الخرائط.

### كم واط يجب أن يكون شاحن السيارة؟
- **20–30 واط عبر USB-C PD**: شحن سريع لمعظم الجوالات.
- **45 واط أو أكثر**: للأجهزة اللوحية وبعض اللابتوبات.
منفذ USB-A المدمج في كثير من السيارات يعطي قدرة أقل بكثير، وقد لا يزيد شحن الجوال إلا قليلاً أثناء استخدام الملاحة.

### USB-C أم USB-A؟
منفذ USB-C مع PD هو الأفضل لأجهزة آيفون وأندرويد الحديثة. ومنفذ USB-A مع Quick Charge (QC) يفيد مع الكابلات القديمة وبعض جوالات أندرويد. والشاحن الذي يجمع الاثنين يناسب معظم العائلات.

### هل تؤثر حرارة الصيف على الشحن؟
نعم. يبطئ الجوال الشحن أو يوقفه عندما ترتفع حرارته.
- أبعد الجوال عن أشعة الشمس المباشرة على الطبلون.
- انتظر حتى تبرد السيارة قبل بدء الشحن.
- لا تترك الجوال أو الباور بانك في سيارة متوقفة، فالحرارة قد تتلف بطاريات الليثيوم وتجعلها غير آمنة.

### لماذا أحتاج حامل جوال؟
استخدام الجوال باليد أثناء القيادة خطر ومخالفة مرورية في السعودية. الحامل يبقي الخريطة أمامك ويديك على المقود. حدد وجهتك قبل التحرك، وثبّت الحامل في مكان لا يحجب الطريق.

### هل يمكنني ترك الشاحن في المقبس؟
في بعض السيارات يبقى مقبس 12 فولت يعمل بعد إيقاف المحرك. يستهلك الشاحن القليل جداً دون جهاز موصول، لكن افصله إذا كانت السيارة ستتوقف أياماً عديدة.

### قائمة رحلات الطريق
- شاحن سيارة بمنفذ USB-C PD
- كابل لكل نوع من الجوالات
- حامل جوال
- باور بانك مشحون للتوقفات، وخذه معك عند مغادرة السيارة`,
    },
  },
  {
    slug: 'ramadan-eid-tech-gift-ideas',
    tags: ['gifts', 'ramadan', 'eid'],
    categories: ['headphones', 'charging-adapters'],
    title: { en: 'Ramadan and Eid tech gifts: useful ideas for every person', ar: 'هدايا تقنية لرمضان والعيد: أفكار مفيدة لكل شخص' },
    excerpt: {
      en: 'The best tech gifts are used every day: a power bank for travellers, a multi-port charger for families, headphones for students and a car charger for drivers.',
      ar: 'أفضل الهدايا التقنية هي ما يُستخدم كل يوم: باور بانك للمسافر، وشاحن متعدد المنافذ للعائلة، وسماعات للطالب، وشاحن سيارة لمن يقود كثيراً.',
    },
    body: {
      en: `A gift does not need to be expensive to be used every day. Start with how the person spends their day, then choose.

### What is a good gift for someone who travels?
A 10,000 or 20,000 mAh power bank. Both sizes are under the usual 100 Wh flight limit. Larger models suit road trips and camping better than flights.

### What can I give to parents or a family home?
A wall or desktop charger with several ports. It replaces many small chargers and lets everyone charge in one place. Choose one with USB-C and USB-A so it works with old and new cables.

### What do students need?
Wireless headphones for studying and online lessons, or a compact GaN charger that can power a laptop and a phone from one socket.

### What is a useful gift for a driver?
A fast car charger with a phone holder. Both are small and useful from the first day.

### How do I choose for someone whose phone I do not know?
Choose something that works with any phone:
- A power bank or charger with USB-C and USB-A ports
- Bluetooth headphones
- A car phone holder
Cables are the exception, because the connector must match the phone.

### When should I order?
Order early. Delivery gets busy in the last days of Ramadan and before Eid. Check the delivery time before you pay, and keep the invoice in case the gift needs an exchange.

### Simple gift sets
- **Traveller**: power bank, wall charger and cable
- **Driver**: car charger, phone holder and cable
- **Student**: headphones and GaN charger`,
      ar: `لا تحتاج الهدية إلى سعر مرتفع حتى تُستخدم كل يوم. فكّر أولاً كيف يقضي الشخص يومه ثم اختر.

### ما الهدية المناسبة لمن يسافر كثيراً؟
باور بانك بسعة 10,000 أو 20,000 مللي أمبير. كلاهما أقل من حد الطيران المعتاد 100 واط ساعة. أما الموديلات الأكبر فتناسب رحلات البر والطرق أكثر من الطيران.

### ماذا أهدي الوالدين أو بيت العائلة؟
شاحن جداري أو مكتبي متعدد المنافذ. يغني عن عدة شواحن صغيرة ويتيح للجميع الشحن في مكان واحد. اختر شاحناً بمنافذ USB-C وUSB-A ليعمل مع الكابلات القديمة والجديدة.

### ماذا يحتاج الطالب؟
سماعات لاسلكية للمذاكرة والدروس عن بعد، أو شاحن GaN صغير يشحن اللابتوب والجوال من مقبس واحد.

### ما الهدية المفيدة لمن يقود كثيراً؟
شاحن سيارة سريع مع حامل جوال. كلاهما صغير ومفيد من اليوم الأول.

### كيف أختار لشخص لا أعرف نوع جواله؟
اختر ما يعمل مع أي جوال:
- باور بانك أو شاحن بمنافذ USB-C وUSB-A
- سماعات بلوتوث
- حامل جوال للسيارة
أما الكابلات فهي الاستثناء، لأن الطرف يجب أن يناسب الجوال.

### متى أطلب الهدية؟
اطلب مبكراً، فالتوصيل يزدحم في آخر أيام رمضان وقبل العيد. راجع مدة التوصيل قبل الدفع، واحتفظ بالفاتورة في حال احتاجت الهدية إلى استبدال.

### أطقم هدايا بسيطة
- **للمسافر**: باور بانك وشاحن جداري وكابل
- **للسائق**: شاحن سيارة وحامل جوال وكابل
- **للطالب**: سماعات وشاحن GaN`,
    },
  },
];
