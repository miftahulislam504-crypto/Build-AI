# AI ভুল দাম বা stock বলেছে

- **আটকান:** সেই দোকানের channel pause করুন।
- **কারণ খুঁজুন:** `ai_runs` (ওই `conversation_id`), পণ্যের বর্তমান দাম/stock, `knowledge`-এ পুরনো উত্তর।
- **ঠিক করুন:** ভুল data বা knowledge entry ঠিক/বন্ধ করুন; customer-কে সঠিক তথ্য দিন, নেওয়া order যাচাই করুন।
- **পরে:** `_shared/ai/eval/cases.json`-এ case যোগ করে test চালান, তারপর pause তুলুন।
