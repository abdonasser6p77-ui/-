# Nurse Mate AI

مساعد مذاكرة ذكي لطلاب التمريض. الواجهة عربية RTL، والشرح بالمصري مع إبقاء المصطلحات الطبية بالإنجليزية.

## التشغيل محليًا

1. ثبّت Node.js 22.13 أو أحدث.
2. فك ضغط المشروع وافتح مجلده في Terminal.
3. شغّل `npm install`.
4. انسخ `.env.example` إلى `.env`.
5. أنشئ Gemini API Key من [Google AI Studio](https://aistudio.google.com/apikey) وضعه في `GEMINI_API_KEY` داخل `.env`.
6. شغّل `npm start` وافتح `http://localhost:3000`.
7. للاختبارات: `npm test`.

## إعداد Gemini

```env
GEMINI_API_KEY=ضع_مفتاحك_هنا
GEMINI_MODEL=gemini-3.8-flash
GEMINI_TEMPERATURE=0.4
GEMINI_MAX_OUTPUT_TOKENS=8192
GEMINI_TIMEOUT_MS=180000
```

- يستخدم المشروع Gemini Developer API عبر `generateContent` REST API، مع المفتاح في ترويسة `x-goog-api-key` وعلى السيرفر فقط.
- `GEMINI_MODEL` قابل للتغيير حسب النماذج المتاحة لمشروعك في AI Studio.
- لا ترفع ملف `.env` إلى GitHub ولا تشارك مفتاح API مع أي شخص.
- حصة Gemini وحدود الطلبات والتكلفة تعتمد على النموذج ومستوى حساب Google AI Studio؛ راجع لوحة الاستخدام والأسعار قبل الاستخدام المكثف. اشتراك تطبيق Gemini لا يعني تلقائيًا أن API مجاني.
- في حالة 401/403 راجع المفتاح والمشروع وصلاحية Gemini API. في حالة 429 انتظر تجدد الحصة أو راجع حدود الاستخدام.

## المحاضرات وOCR

تحتاج معالجة PDF والصور إلى Poppler وTesseract، كما تحتاج ملفات DOCX/PPTX إلى `unzip`:

- Ubuntu: `sudo apt install poppler-utils tesseract-ocr tesseract-ocr-ara tesseract-ocr-eng unzip`
- macOS: ثبّت `poppler`, `tesseract`, `tesseract-lang`, و`unzip` باستخدام مدير الحزم المناسب.
- Docker: `docker build -t nurse-mate-ai .` ثم `docker run --rm -p 3000:3000 --env-file .env -v nurse-data:/data -e DB_PATH=/data/nurse.db nurse-mate-ai`.

الإعداد الافتراضي `OCR_LANG=ara+eng` لقراءة العربية والإنجليزية. تأكد أن حزمتي اللغة مثبتتان على السيرفر.

الملفات المدعومة: PDF وDOCX وPPTX وTXT وJPG وPNG. الحد الحالي 10MB و150 صفحة (30 صفحة مصورة كحد أقصى). صور DOCX/PPTX المضمنة لا تُحلل تلقائيًا.

## قاعدة البيانات والنشر

- افتراضيًا يستخدم SQLite عبر `DB_PATH`.
- للإنتاج يمكن استخدام PostgreSQL عبر `DATABASE_URL`، مثل رابط قاعدة بيانات PostgreSQL مُدار مع إعداد SSL المناسب.
- لا تعتمد على قرص مؤقت في الاستضافة؛ استخدم PostgreSQL أو قرصًا دائمًا لحفظ البيانات.
- قبل النشر العام اختبر PostgreSQL، رفع الملفات، OCR العربي، وإعدادات HTTPS والنسخ الاحتياطي.
- لا تنشر التطبيق لطلاب آخرين قبل مراجعة الحماية وتجربة تدفق الاستخدام على الهاتف والكمبيوتر.

## الهيكل

- `backend/server.ts`: API والحسابات والجلسات.
- `backend/db.ts`: قاعدة البيانات.
- `backend/ai.ts`: تكامل Gemini API.
- `backend/lectures.ts`: رفع المحاضرات واستخراج النص وعمليات AI.
- `backend/study.ts`: أدوات المذاكرة.
- `frontend/`: واجهة المستخدم RTL.

## الحالة والقيود المعروفة

النسخة الحالية تشمل الحسابات، المواد، المحادثات، رفع المحاضرات وتحليلها، OCR، توليد أسئلة MCQ والبطاقات، وبعض أدوات المذاكرة. ليست كل المزايا المقترحة في الخطة الأصلية مكتملة. البحث داخل المحاضرات حاليًا يعتمد على الكلمات وليس Embeddings دلالية. اختبارات المشروع تستخدم خادم Gemini وهميًا للاختبار، ولا تثبت صلاحية مفتاحك أو توفر الحصة الفعلية؛ نفّذ اختبار اتصال حقيقي بمفتاحك بعد الإعداد.
