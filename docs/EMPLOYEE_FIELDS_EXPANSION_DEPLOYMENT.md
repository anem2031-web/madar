# دليل ترحيل توسعة حقول الموظفين إلى إنتاج مدار

التاريخ: 2026-12-01. النطاق C-209 و D-089/D-090. **هذا دليل مجهز للتنفيذ اليدوي بواسطة المستخدم، وليس إثباتًا لتطبيق الترحيل أو نشره.** المصدر [0002_employee_fields_expansion.sql](../database/migrations/0002_employee_fields_expansion.sql)، والتفاصيل في [السيكما](DATABASE_SCHEMA.md) و[عقد التوسعة](EMPLOYEE_FIELDS_EXPANSION.md).

الوجهة الوحيدة لكل كتابة في هذا الدليل هي قاعدة `madar` داخل مورد مدار في TiDB Cloud. استعلامات information_schema تقرأ بيانات تعريفها فقط بشرط madar. لا تغيير لإعداد CHECK أو المثيل أو حسابات الاتصال أو القواعد الأخرى، ولا حذف سجلات أو أعمدة أو فهارس أو علاقات. لا تُنفذ هذه الأوامر على madartest أو على مورد آخر باسم مشابه.

نفذ كتلة واحدة في كل مرة داخل SQL Editor، واحفظ رقم الأمر ونتيجته قبل التالي. لا تلصق الدليل كله دفعة واحدة. جهّز وسيلة نسخ واستعادة خاصة لبيانات مدار وتحقق من إمكان استخدامها قبل البدء؛ لا تُرسل نسخة البيانات أو أسرار الاتصال في المحادثة. لا تضف بيانات اختبار إلى الإنتاج ولا تملأ الحقول الجديدة بقيم مفترضة.

## المرحلة 1 — الجرد قبل التغيير

اختر مورد مدار الصحيح في TiDB Cloud. المطلوب مخطط 0000/0001 المعروف؛ اختلافه أو وجود أجزاء من 0002 يتطلب مراجعة الحالة الجزئية أدناه قبل أي تعديل. الجرد لا يتطلب فراغ بيانات المنشأة ولا يعيد إنشاءها.

### الأمر 01 — وجود قاعدة مدار

```sql
SELECT SCHEMA_NAME
FROM information_schema.SCHEMATA
WHERE SCHEMA_NAME = 'madar';
```

المتوقع صف واحد باسم madar.

### الأمر 02 — أسماء جداول مدار

```sql
SELECT TABLE_NAME
FROM information_schema.TABLES
WHERE TABLE_SCHEMA = 'madar' AND TABLE_TYPE = 'BASE TABLE'
ORDER BY TABLE_NAME;
```

المتوقع 16 جدول تطبيق بالإضافة إلى __drizzle_migrations؛ لا جدول أعمال جديد في هذا الترحيل.

### الأمر 03 — سجل الترحيل قبل البدء

```sql
SELECT id, hash, created_at
FROM `madar`.`__drizzle_migrations`
ORDER BY created_at, id;
```

المتوقع صفان فقط؛ لا يشترط تسلسل معرفيهما id:

| الترحيل | hash | created_at |
| --- | --- | --- |
| 0000 | 28613c7d87709947e45105ac0489c2ff99d1e5beae4009dca9cb7b0c3f4541c8 | 1795360011508 |
| 0001 | 0c6666805e703a5b659f642ae1b1fc1bc294f68b36aa77b58e20e171ce70b927 | 1795605194621 |

إذا ظهر 0002 ببصمته وتوقيته الصحيحين، لا تعِد الإضافات أو إعادة التسمية؛ انتقل للمطابقة وتحقق من اكتمال التطبيق. إذا كان السجل مختلفًا فلا تستبدله أو تحذف صفوفه.

### الأمر 04 — عدد الأعمدة قبل التوسعة

```sql
SELECT TABLE_NAME, COUNT(*) AS column_count
FROM information_schema.COLUMNS
WHERE TABLE_SCHEMA = 'madar'
  AND TABLE_NAME IN ('employees', 'branches', 'departments')
GROUP BY TABLE_NAME
ORDER BY TABLE_NAME;
```

المتوقع employees=20 و branches=5 و departments=6. بعد إضافات المرحلة 2 يصبح employees=48 و branches=6 و departments=7؛ إعادة التسمية لا تغير العدد.

### الأمر 05 — كشف التطبيق الجزئي والأسماء القديمة

```sql
SELECT TABLE_NAME, COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE,
       CHARACTER_SET_NAME, COLLATION_NAME
FROM information_schema.COLUMNS
WHERE TABLE_SCHEMA = 'madar'
  AND (
    (TABLE_NAME IN ('branches', 'departments') AND COLUMN_NAME = 'name_en')
    OR (TABLE_NAME = 'employees' AND COLUMN_NAME IN (
      'full_name_en', 'job_title_en', 'contract_type', 'gender', 'marital_status', 'address_ar', 'address_en', 'birth_date', 'annual_leave_opening_balance', 'passport_expires_on', 'manager_employee_number', 'contract_expires_on', 'social_insurance_number', 'driving_license_number', 'driving_license_expires_on', 'identity_version', 'probation_days', 'destination_country', 'rental_contract_number', 'extension_number', 'allow_redirection', 'bank_name', 'iban', 'payment_method', 'company_code', 'team', 'insurance_occupation', 'employee_reference', 'residency_number', 'residency_expires_on', 'identity_number', 'identity_expires_on'
    ))
  )
ORDER BY TABLE_NAME, ORDINAL_POSITION;
```

قبل البدء من 0001 يظهر فقط employees.residency_number و employees.residency_expires_on. ظهور أي حقل جديد يعني مراجعة التطبيق الجزئي؛ لا تستخدم ADD أو RENAME عشوائيًا.

### الأمر 06 — أعداد الجداول والفهارس والعلاقات قبل التغيير

```sql
SELECT
  (SELECT COUNT(*) FROM information_schema.TABLES
   WHERE TABLE_SCHEMA = 'madar' AND TABLE_TYPE = 'BASE TABLE'
     AND TABLE_NAME <> '__drizzle_migrations') AS application_tables,
  (SELECT COUNT(*) FROM (
     SELECT TABLE_NAME, INDEX_NAME
     FROM information_schema.STATISTICS
     WHERE TABLE_SCHEMA = 'madar' AND TABLE_NAME <> '__drizzle_migrations'
     GROUP BY TABLE_NAME, INDEX_NAME
   ) AS index_inventory) AS indexes_and_keys,
  (SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS
   WHERE CONSTRAINT_SCHEMA = 'madar'
     AND CONSTRAINT_TYPE = 'FOREIGN KEY') AS foreign_keys;
```

المتوقع 16 جدول تطبيق و 42 مفتاحًا/فهرسًا و 13 علاقة. لا يحتسب فهرس جدول Drizzle الداخلي.

### الأمر 07 — حفظ جرد الفهارس المرتبة

```sql
SELECT TABLE_NAME, INDEX_NAME, NON_UNIQUE, INDEX_TYPE,
       SEQ_IN_INDEX, COLUMN_NAME, COLLATION, SUB_PART
FROM information_schema.STATISTICS
WHERE TABLE_SCHEMA = 'madar' AND TABLE_NAME <> '__drizzle_migrations'
ORDER BY TABLE_NAME, INDEX_NAME, SEQ_IN_INDEX;
```

احتفظ بالنتيجة للمقارنة بعد الترحيل. ترتيب أعمدة كل فهرس ونوعه وتفرده كما في السيكما؛ لا يتغير أي منها في 0002.

### الأمر 08 — حفظ جرد العلاقات

```sql
SELECT k.TABLE_NAME, k.CONSTRAINT_NAME, k.ORDINAL_POSITION,
       k.COLUMN_NAME, k.REFERENCED_TABLE_SCHEMA,
       k.REFERENCED_TABLE_NAME, k.REFERENCED_COLUMN_NAME,
       r.DELETE_RULE, r.UPDATE_RULE
FROM information_schema.KEY_COLUMN_USAGE AS k
INNER JOIN information_schema.REFERENTIAL_CONSTRAINTS AS r
  ON r.CONSTRAINT_SCHEMA = k.CONSTRAINT_SCHEMA
 AND r.TABLE_NAME = k.TABLE_NAME
 AND r.CONSTRAINT_NAME = k.CONSTRAINT_NAME
WHERE k.CONSTRAINT_SCHEMA = 'madar'
  AND k.REFERENCED_TABLE_NAME IS NOT NULL
ORDER BY k.TABLE_NAME, k.CONSTRAINT_NAME, k.ORDINAL_POSITION;
```

المتوقع 13 علاقة، وقد يزيد عدد صفوف النتيجة لوجود علاقة مركبة. كل REFERENCED_TABLE_SCHEMA يجب أن يكون madar؛ سياسات الحذف والتحديث القائمة RESTRICT.

### الأمر 09 — حفظ التعريف الأصلي لجدول employees

```sql
SHOW CREATE TABLE `madar`.`employees`;
```

احفظ نتيجة التعريف الخاصة دون تضمين بيانات صفوف أو أسرار، للمطابقة اللاحقة.

### الأمر 10 — حفظ التعريف الأصلي لجدول branches

```sql
SHOW CREATE TABLE `madar`.`branches`;
```

احفظ نتيجة التعريف الخاصة دون تضمين بيانات صفوف أو أسرار، للمطابقة اللاحقة.

### الأمر 11 — حفظ التعريف الأصلي لجدول departments

```sql
SHOW CREATE TABLE `madar`.`departments`;
```

احفظ نتيجة التعريف الخاصة دون تضمين بيانات صفوف أو أسرار، للمطابقة اللاحقة.

## المرحلة 2 — إضافة 30 عمودًا

هذه 30 إضافة مطابقة للمصدر الأصلي، مع تأهيل الجدول بقاعدة madar فقط. جميعها nullable وبلا ملء تلقائي؛ الإلزامية الجديدة يفرضها الخادم والنموذج عند إنشاء/تعديل ملف. يبقى الاسمان العربيان name في مرجعي الفرع والقسم، وتضاف الإنجليزية مستقلة.

يمكن أن تبقى النسخة القديمة خلال هذه المرحلة الإضافية فقط؛ لا تنشر النسخة الجديدة قبل إكمال إعادة التسمية والتحقق والتسجيل. عند خطأ أو مهلة، توقف وافحص العمود المحدد قبل تكرار الأمر، لأن انتهاء مهلة المحرر لا يثبت فشل DDL.

### الأمر 12 — إضافة 1/30: branches.name_en

```sql
ALTER TABLE `madar`.`branches` ADD `name_en` varchar(150) character set utf8mb4 collate utf8mb4_bin;
```

### الأمر 13 — إضافة 2/30: departments.name_en

```sql
ALTER TABLE `madar`.`departments` ADD `name_en` varchar(150) character set utf8mb4 collate utf8mb4_bin;
```

### الأمر 14 — إضافة 3/30: employees.full_name_en

```sql
ALTER TABLE `madar`.`employees` ADD `full_name_en` varchar(200) character set utf8mb4 collate utf8mb4_bin;
```

### الأمر 15 — إضافة 4/30: employees.job_title_en

```sql
ALTER TABLE `madar`.`employees` ADD `job_title_en` varchar(150) character set utf8mb4 collate utf8mb4_bin;
```

### الأمر 16 — إضافة 5/30: employees.contract_type

```sql
ALTER TABLE `madar`.`employees` ADD `contract_type` varchar(100) character set utf8mb4 collate utf8mb4_bin;
```

### الأمر 17 — إضافة 6/30: employees.gender

```sql
ALTER TABLE `madar`.`employees` ADD `gender` varchar(32) character set utf8mb4 collate utf8mb4_bin;
```

### الأمر 18 — إضافة 7/30: employees.marital_status

```sql
ALTER TABLE `madar`.`employees` ADD `marital_status` varchar(64) character set utf8mb4 collate utf8mb4_bin;
```

### الأمر 19 — إضافة 8/30: employees.address_ar

```sql
ALTER TABLE `madar`.`employees` ADD `address_ar` varchar(500) character set utf8mb4 collate utf8mb4_bin;
```

### الأمر 20 — إضافة 9/30: employees.address_en

```sql
ALTER TABLE `madar`.`employees` ADD `address_en` varchar(500) character set utf8mb4 collate utf8mb4_bin;
```

### الأمر 21 — إضافة 10/30: employees.birth_date

```sql
ALTER TABLE `madar`.`employees` ADD `birth_date` date;
```

### الأمر 22 — إضافة 11/30: employees.annual_leave_opening_balance

```sql
ALTER TABLE `madar`.`employees` ADD `annual_leave_opening_balance` decimal(8,2);
```

### الأمر 23 — إضافة 12/30: employees.passport_expires_on

```sql
ALTER TABLE `madar`.`employees` ADD `passport_expires_on` date;
```

### الأمر 24 — إضافة 13/30: employees.manager_employee_number

```sql
ALTER TABLE `madar`.`employees` ADD `manager_employee_number` varchar(64) character set utf8mb4 collate utf8mb4_bin;
```

### الأمر 25 — إضافة 14/30: employees.contract_expires_on

```sql
ALTER TABLE `madar`.`employees` ADD `contract_expires_on` date;
```

### الأمر 26 — إضافة 15/30: employees.social_insurance_number

```sql
ALTER TABLE `madar`.`employees` ADD `social_insurance_number` varchar(64) character set utf8mb4 collate utf8mb4_bin;
```

### الأمر 27 — إضافة 16/30: employees.driving_license_number

```sql
ALTER TABLE `madar`.`employees` ADD `driving_license_number` varchar(64) character set utf8mb4 collate utf8mb4_bin;
```

### الأمر 28 — إضافة 17/30: employees.driving_license_expires_on

```sql
ALTER TABLE `madar`.`employees` ADD `driving_license_expires_on` date;
```

### الأمر 29 — إضافة 18/30: employees.identity_version

```sql
ALTER TABLE `madar`.`employees` ADD `identity_version` varchar(32) character set utf8mb4 collate utf8mb4_bin;
```

### الأمر 30 — إضافة 19/30: employees.probation_days

```sql
ALTER TABLE `madar`.`employees` ADD `probation_days` int unsigned;
```

### الأمر 31 — إضافة 20/30: employees.destination_country

```sql
ALTER TABLE `madar`.`employees` ADD `destination_country` varchar(100) character set utf8mb4 collate utf8mb4_bin;
```

### الأمر 32 — إضافة 21/30: employees.rental_contract_number

```sql
ALTER TABLE `madar`.`employees` ADD `rental_contract_number` varchar(64) character set utf8mb4 collate utf8mb4_bin;
```

### الأمر 33 — إضافة 22/30: employees.extension_number

```sql
ALTER TABLE `madar`.`employees` ADD `extension_number` varchar(32) character set utf8mb4 collate utf8mb4_bin;
```

### الأمر 34 — إضافة 23/30: employees.allow_redirection

```sql
ALTER TABLE `madar`.`employees` ADD `allow_redirection` boolean;
```

### الأمر 35 — إضافة 24/30: employees.bank_name

```sql
ALTER TABLE `madar`.`employees` ADD `bank_name` varchar(150) character set utf8mb4 collate utf8mb4_bin;
```

### الأمر 36 — إضافة 25/30: employees.iban

```sql
ALTER TABLE `madar`.`employees` ADD `iban` varchar(64) character set utf8mb4 collate utf8mb4_bin;
```

### الأمر 37 — إضافة 26/30: employees.payment_method

```sql
ALTER TABLE `madar`.`employees` ADD `payment_method` varchar(64) character set utf8mb4 collate utf8mb4_bin;
```

### الأمر 38 — إضافة 27/30: employees.company_code

```sql
ALTER TABLE `madar`.`employees` ADD `company_code` varchar(64) character set utf8mb4 collate utf8mb4_bin;
```

### الأمر 39 — إضافة 28/30: employees.team

```sql
ALTER TABLE `madar`.`employees` ADD `team` varchar(150) character set utf8mb4 collate utf8mb4_bin;
```

### الأمر 40 — إضافة 29/30: employees.insurance_occupation

```sql
ALTER TABLE `madar`.`employees` ADD `insurance_occupation` varchar(150) character set utf8mb4 collate utf8mb4_bin;
```

### الأمر 41 — إضافة 30/30: employees.employee_reference

```sql
ALTER TABLE `madar`.`employees` ADD `employee_reference` varchar(64) character set utf8mb4 collate utf8mb4_bin;
```

## المرحلة 3 — الصيانة ثم إعادة التسمية

**أوقف خدمة النسخة القديمة ونسخها المكررة والعامل الذي يصل للقاعدة، أو اجعلها في صيانة تمنع الطلبات والكتابات الفعلية، قبل أمرَي RENAME.** إغلاق تبويب المتصفح أو إخفاء زر الحفظ لا يوقف الخادم. السبب أن النسخة القديمة تستخدم اسمي residency_number و residency_expires_on؛ بعد إعادة التسمية لا تصلح للعودة إلى التشغيل مباشرة. أبقِ الصيانة إلى نهاية التحقق والتسجيل ونشر النسخة الجديدة.

بعد التأكد من توقف أعمال النسخة القديمة، سجل الأعداد التالية للمقارنة بعد إعادة التسمية. لا يعرض الاستعلام قيم موظفين.

### الأمر 42 — مرجع أعداد الصفوف والقيم قبل إعادة التسمية

```sql
SELECT 'employees' AS table_name, COUNT(*) AS row_count,
       COUNT(residency_number) AS identity_number_nonnull,
       COUNT(residency_expires_on) AS identity_expiry_nonnull
FROM `madar`.`employees`
UNION ALL
SELECT 'branches', COUNT(*), NULL, NULL FROM `madar`.`branches`
UNION ALL
SELECT 'departments', COUNT(*), NULL, NULL FROM `madar`.`departments`;
```

احفظ النتيجة. قد تكون الصفوف صفرًا أو أكثر؛ لا يُشترط تفريغها ولا تُعدل بياناتها.

### الأمر 43 — إعادة التسمية 1/2 مع حفظ القيم

```sql
ALTER TABLE `madar`.`employees` RENAME COLUMN `residency_number` TO `identity_number`;
```

نجاح هذا الأمر لا يعني اكتمال الترحيل؛ أبقِ الصيانة ونفذ الأمر التالي ثم المطابقة.

### الأمر 44 — إعادة التسمية 2/2 مع حفظ القيم

```sql
ALTER TABLE `madar`.`employees` RENAME COLUMN `residency_expires_on` TO `identity_expires_on`;
```

نجاح هذا الأمر لا يعني اكتمال الترحيل؛ أبقِ الصيانة ونفذ الأمر التالي ثم المطابقة.

## المرحلة 4 — المطابقة قبل تسجيل النجاح

لا تسجل 0002 قبل نجاح الإضافات الثلاثين وإعادتي التسمية ومطابقة النتائج التالية. تحقق العدد وحده لا يكفي لإثبات الأنواع أو الفهارس أو العلاقات؛ قارن الجرد المفصل بالسيكما وبنتيجة ما قبل التغيير.

### الأمر 45 — أعداد أعمدة الجداول بعد الترحيل

```sql
SELECT TABLE_NAME, COUNT(*) AS column_count
FROM information_schema.COLUMNS
WHERE TABLE_SCHEMA = 'madar'
  AND TABLE_NAME IN ('employees', 'branches', 'departments')
GROUP BY TABLE_NAME
ORDER BY TABLE_NAME;
```

المتوقع employees=48 و branches=6 و departments=7. جدول الموظفين يشمل 42 حقل أعمال و 6 حقول تقنية قائمة؛ الاسمان الإنجليزيان للمرجعين محفوظان في جدوليهما.

### الأمر 46 — تفاصيل الأعمدة وأنواعها وقيمها الافتراضية

```sql
SELECT TABLE_NAME, COLUMN_NAME, ORDINAL_POSITION, COLUMN_TYPE,
       IS_NULLABLE, COLUMN_DEFAULT, CHARACTER_SET_NAME, COLLATION_NAME,
       EXTRA, GENERATION_EXPRESSION
FROM information_schema.COLUMNS
WHERE TABLE_SCHEMA = 'madar'
  AND TABLE_NAME IN ('employees', 'branches', 'departments')
ORDER BY TABLE_NAME, ORDINAL_POSITION;
```

قارن مع [تعريفات الموظفين](../database/schema/employees.ts) و[التنظيم](../database/schema/organization.ts) ولقطة 0002. الأعمدة المضافة كلها IS_NULLABLE=YES وبدون قيمة أعمال افتراضية؛ النصوص utf8mb4/utf8mb4_bin. الرصيد decimal(8,2)ذو إشارة، وفترة التجربة int unsigned، و allow_redirection من نوع boolean الذي قد يعرضه TiDB بوصفه tinyint(1). هوية/إقامة الموظف identity_number من varchar(64)والانتهاء identity_expires_on من date، مع بقاء قابليتهما القديمة لـ NULL.

هذه مطابقة أعمدة التغيير بحسب المصدر؛ إعادة التسمية تحفظ تعريف عموديها وقيمهما:

| الجدول | العمود النهائي | النوع في الترحيل |
| --- | --- | --- |
| branches | name_en | varchar(150) character set utf8mb4 collate utf8mb4_bin |
| departments | name_en | varchar(150) character set utf8mb4 collate utf8mb4_bin |
| employees | full_name_en | varchar(200) character set utf8mb4 collate utf8mb4_bin |
| employees | job_title_en | varchar(150) character set utf8mb4 collate utf8mb4_bin |
| employees | contract_type | varchar(100) character set utf8mb4 collate utf8mb4_bin |
| employees | gender | varchar(32) character set utf8mb4 collate utf8mb4_bin |
| employees | marital_status | varchar(64) character set utf8mb4 collate utf8mb4_bin |
| employees | address_ar | varchar(500) character set utf8mb4 collate utf8mb4_bin |
| employees | address_en | varchar(500) character set utf8mb4 collate utf8mb4_bin |
| employees | birth_date | date |
| employees | annual_leave_opening_balance | decimal(8,2) |
| employees | passport_expires_on | date |
| employees | manager_employee_number | varchar(64) character set utf8mb4 collate utf8mb4_bin |
| employees | contract_expires_on | date |
| employees | social_insurance_number | varchar(64) character set utf8mb4 collate utf8mb4_bin |
| employees | driving_license_number | varchar(64) character set utf8mb4 collate utf8mb4_bin |
| employees | driving_license_expires_on | date |
| employees | identity_version | varchar(32) character set utf8mb4 collate utf8mb4_bin |
| employees | probation_days | int unsigned |
| employees | destination_country | varchar(100) character set utf8mb4 collate utf8mb4_bin |
| employees | rental_contract_number | varchar(64) character set utf8mb4 collate utf8mb4_bin |
| employees | extension_number | varchar(32) character set utf8mb4 collate utf8mb4_bin |
| employees | allow_redirection | boolean |
| employees | bank_name | varchar(150) character set utf8mb4 collate utf8mb4_bin |
| employees | iban | varchar(64) character set utf8mb4 collate utf8mb4_bin |
| employees | payment_method | varchar(64) character set utf8mb4 collate utf8mb4_bin |
| employees | company_code | varchar(64) character set utf8mb4 collate utf8mb4_bin |
| employees | team | varchar(150) character set utf8mb4 collate utf8mb4_bin |
| employees | insurance_occupation | varchar(150) character set utf8mb4 collate utf8mb4_bin |
| employees | employee_reference | varchar(64) character set utf8mb4 collate utf8mb4_bin |
| employees | identity_number | varchar(64) character set utf8mb4 collate utf8mb4_bin؛ إعادة تسمية |
| employees | identity_expires_on | date؛ إعادة تسمية |

### الأمر 47 — غياب اسمي الإقامة القديمين

```sql
SELECT COLUMN_NAME
FROM information_schema.COLUMNS
WHERE TABLE_SCHEMA = 'madar' AND TABLE_NAME = 'employees'
  AND COLUMN_NAME IN ('residency_number', 'residency_expires_on');
```

المتوقع empty set. وجود الاسمين الجديدين مع القديمين ليس النتيجة المقصودة ولا يبرر حذف أحدهما قبل مراجعة بياناته.

### الأمر 48 — مطابقة أعداد الصفوف والقيم أثناء الصيانة

```sql
SELECT 'employees' AS table_name, COUNT(*) AS row_count,
       COUNT(identity_number) AS identity_number_nonnull,
       COUNT(identity_expires_on) AS identity_expiry_nonnull
FROM `madar`.`employees`
UNION ALL
SELECT 'branches', COUNT(*), NULL, NULL FROM `madar`.`branches`
UNION ALL
SELECT 'departments', COUNT(*), NULL, NULL FROM `madar`.`departments`;
```

يجب أن تطابق أعداد الأمر السابق لإعادة التسمية أثناء الصيانة. هذه مقارنة أعداد وليست فحصًا لكل قيمة؛ حفظ القيم يعتمد على RENAME نفسه ومطابقة التطبيق وخطة الاستعادة، دون نسخ/حذف أو عرض قيم شخصية.

### الأمر 49 — مطابقة الفهارس بعد الترحيل

```sql
SELECT TABLE_NAME, INDEX_NAME, NON_UNIQUE, INDEX_TYPE,
       SEQ_IN_INDEX, COLUMN_NAME, COLLATION, SUB_PART
FROM information_schema.STATISTICS
WHERE TABLE_SCHEMA = 'madar' AND TABLE_NAME <> '__drizzle_migrations'
ORDER BY TABLE_NAME, INDEX_NAME, SEQ_IN_INDEX;
```

يجب أن تطابق النتيجة جرد ما قبل التغيير بالأسماء والتفرد وترتيب الأعمدة والنوع، دون فهرس زائد أو ناقص.

### الأمر 50 — مطابقة العلاقات بعد الترحيل

```sql
SELECT k.TABLE_NAME, k.CONSTRAINT_NAME, k.ORDINAL_POSITION,
       k.COLUMN_NAME, k.REFERENCED_TABLE_SCHEMA,
       k.REFERENCED_TABLE_NAME, k.REFERENCED_COLUMN_NAME,
       r.DELETE_RULE, r.UPDATE_RULE
FROM information_schema.KEY_COLUMN_USAGE AS k
INNER JOIN information_schema.REFERENTIAL_CONSTRAINTS AS r
  ON r.CONSTRAINT_SCHEMA = k.CONSTRAINT_SCHEMA
 AND r.TABLE_NAME = k.TABLE_NAME
 AND r.CONSTRAINT_NAME = k.CONSTRAINT_NAME
WHERE k.CONSTRAINT_SCHEMA = 'madar'
  AND k.REFERENCED_TABLE_NAME IS NOT NULL
ORDER BY k.TABLE_NAME, k.CONSTRAINT_NAME, k.ORDINAL_POSITION;
```

يجب أن تطابق 13 علاقة السابقة وبترتيب الأعمدة والوجهات وسياسات RESTRICT؛ لا علاقة جديدة لرقم المدير أو رقم المرجع.

### الأمر 51 — الأعداد النهائية للبنية

```sql
SELECT
  (SELECT COUNT(*) FROM information_schema.TABLES
   WHERE TABLE_SCHEMA = 'madar' AND TABLE_TYPE = 'BASE TABLE'
     AND TABLE_NAME <> '__drizzle_migrations') AS application_tables,
  (SELECT COUNT(*) FROM (
     SELECT TABLE_NAME, INDEX_NAME
     FROM information_schema.STATISTICS
     WHERE TABLE_SCHEMA = 'madar' AND TABLE_NAME <> '__drizzle_migrations'
     GROUP BY TABLE_NAME, INDEX_NAME
   ) AS index_inventory) AS indexes_and_keys,
  (SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS
   WHERE CONSTRAINT_SCHEMA = 'madar'
     AND CONSTRAINT_TYPE = 'FOREIGN KEY') AS foreign_keys;
```

المتوقع 16/42/13 كما قبل التغيير. عند اختلاف أي نتيجة توقف ولا تسجل الترحيل.

## المرحلة 5 — تسجيل 0002 بعد المطابقة فقط

البصمة التالية للبايتات الفعلية لملف SQL الأصلي في المستودع، وليست إعادة حساب لنسخة الدليل المؤهلة باسم madar. طابقت البصمة ووقت journal محليًا عند إعداد هذا الدليل:

- hash: `8b33d941550b2d3957ce209ee798367e6b34f2e2c6d565468dcef92efbaa2b01`.
- created_at: `1796119294893`؛ هو توقيت journal، وليس ساعة تنفيذ المستخدم.

يشترط الإدراج صفَّي 0000/0001 الصحيحين فقط، واكتمال أعمدة التغيير وأنواعها وقابلية NULL، وغياب الاسمين القديمين، وأعداد البنية المعتمدة. لا يصلح هذا الشرط بدل مراجعة التفاصيل السابقة، ولا يغير نوع أي عمود عند اختلافه. نفذه مرة واحدة ومن محرر واحد بعد المطابقة، مع بقاء الصيانة. لا يستخدم INSERT IGNORE أو استبدال سجل سابق.

### الأمر 52 — إدراج سجل 0002 بشروط تمنع تسجيل تطبيق ناقص

```sql
INSERT INTO `madar`.`__drizzle_migrations` (`hash`, `created_at`)
SELECT '8b33d941550b2d3957ce209ee798367e6b34f2e2c6d565468dcef92efbaa2b01', 1796119294893
WHERE
  (SELECT COUNT(*) FROM `madar`.`__drizzle_migrations`) = 2
  AND (SELECT COUNT(*) FROM `madar`.`__drizzle_migrations`
       WHERE `hash` = '28613c7d87709947e45105ac0489c2ff99d1e5beae4009dca9cb7b0c3f4541c8'
         AND `created_at` = 1795360011508) = 1
  AND (SELECT COUNT(*) FROM `madar`.`__drizzle_migrations`
       WHERE `hash` = '0c6666805e703a5b659f642ae1b1fc1bc294f68b36aa77b58e20e171ce70b927'
         AND `created_at` = 1795605194621) = 1
  AND NOT EXISTS (
    SELECT 1 FROM `madar`.`__drizzle_migrations`
    WHERE `hash` = '8b33d941550b2d3957ce209ee798367e6b34f2e2c6d565468dcef92efbaa2b01'
       OR `created_at` = 1796119294893
  )
  AND (SELECT COUNT(*) FROM information_schema.TABLES
       WHERE TABLE_SCHEMA = 'madar' AND TABLE_TYPE = 'BASE TABLE'
         AND TABLE_NAME <> '__drizzle_migrations') = 16
  AND (SELECT COUNT(*) FROM information_schema.TABLES
       WHERE TABLE_SCHEMA = 'madar' AND TABLE_TYPE = 'BASE TABLE'
         AND TABLE_NAME IN ('audit_events', 'audit_outbox', 'auth_throttles',
                            'branches', 'departments', 'employees', 'numbering_counters',
                            'numbering_issuances', 'numbering_series', 'permissions',
                            'role_permissions', 'roles', 'sessions',
                            'user_permission_overrides', 'users', 'write_operation_receipts')) = 16
  AND (SELECT COUNT(*) FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = 'madar' AND TABLE_NAME = 'employees') = 48
  AND (SELECT COUNT(*) FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = 'madar' AND TABLE_NAME = 'branches') = 6
  AND (SELECT COUNT(*) FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = 'madar' AND TABLE_NAME = 'departments') = 7
  AND NOT EXISTS (
    SELECT 1 FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = 'madar' AND TABLE_NAME = 'employees'
      AND COLUMN_NAME IN ('residency_number', 'residency_expires_on')
  )
  AND (
    SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = 'madar' AND IS_NULLABLE = 'YES'
      AND COLUMN_DEFAULT IS NULL AND EXTRA = ''
      AND (
        (DATA_TYPE = 'varchar' AND CHARACTER_SET_NAME = 'utf8mb4'
          AND COLLATION_NAME = 'utf8mb4_bin'
          AND (
            (TABLE_NAME IN ('branches', 'departments') AND COLUMN_NAME = 'name_en'
              AND CHARACTER_MAXIMUM_LENGTH = 150)
            OR (TABLE_NAME = 'employees' AND (
              (COLUMN_NAME = 'full_name_en' AND CHARACTER_MAXIMUM_LENGTH = 200)
              OR (COLUMN_NAME IN ('job_title_en', 'bank_name', 'team', 'insurance_occupation')
                AND CHARACTER_MAXIMUM_LENGTH = 150)
              OR (COLUMN_NAME IN ('contract_type', 'destination_country')
                AND CHARACTER_MAXIMUM_LENGTH = 100)
              OR (COLUMN_NAME IN ('gender', 'identity_version', 'extension_number')
                AND CHARACTER_MAXIMUM_LENGTH = 32)
              OR (COLUMN_NAME IN ('marital_status', 'manager_employee_number', 'social_insurance_number',
                                  'driving_license_number', 'rental_contract_number', 'iban', 'payment_method',
                                  'company_code', 'employee_reference', 'identity_number')
                AND CHARACTER_MAXIMUM_LENGTH = 64)
              OR (COLUMN_NAME IN ('address_ar', 'address_en') AND CHARACTER_MAXIMUM_LENGTH = 500)
            ))
          ))
        OR (TABLE_NAME = 'employees' AND DATA_TYPE = 'date'
          AND COLUMN_NAME IN ('birth_date', 'passport_expires_on', 'contract_expires_on',
                              'driving_license_expires_on', 'identity_expires_on'))
        OR (TABLE_NAME = 'employees' AND COLUMN_NAME = 'annual_leave_opening_balance'
          AND DATA_TYPE = 'decimal' AND NUMERIC_PRECISION = 8 AND NUMERIC_SCALE = 2
          AND LOWER(COLUMN_TYPE) NOT LIKE '%unsigned%')
        OR (TABLE_NAME = 'employees' AND COLUMN_NAME = 'probation_days'
          AND DATA_TYPE = 'int' AND LOWER(COLUMN_TYPE) LIKE '%unsigned%')
        OR (TABLE_NAME = 'employees' AND COLUMN_NAME = 'allow_redirection'
          AND DATA_TYPE = 'tinyint' AND LOWER(COLUMN_TYPE) NOT LIKE '%unsigned%')
      )
  ) = 32
  AND (
    SELECT COUNT(*) FROM (
      SELECT TABLE_NAME, INDEX_NAME
      FROM information_schema.STATISTICS
      WHERE TABLE_SCHEMA = 'madar' AND TABLE_NAME <> '__drizzle_migrations'
      GROUP BY TABLE_NAME, INDEX_NAME
    ) AS index_inventory
  ) = 42
  AND (SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS
       WHERE CONSTRAINT_SCHEMA = 'madar'
         AND CONSTRAINT_TYPE = 'FOREIGN KEY') = 13;
```

المتوقع Query OK و 1 row affected. نتيجة 0 صف لا تعني النجاح؛ افحص سجل الترحيل والبنية دون تكرار عشوائي أو إزالة الشروط. إذا سبق تسجيل نفس الصف بسبب نجاح لم يظهر رده، تثبته القراءة التالية ولا تحتاج إدراجًا ثانيًا.

### الأمر 53 — مطابقة سجل الترحيلات بعد الإدراج

```sql
SELECT id, hash, created_at
FROM `madar`.`__drizzle_migrations`
ORDER BY created_at, id;
```

المتوقع 3 صفوف فقط: 0000/0001 بقيمتيهما السابقتين وصف واحد لـ 0002 بالبصمة 8b33d941550b2d3957ce209ee798367e6b34f2e2c6d565468dcef92efbaa2b01 والتوقيت 1796119294893. لا تفترض id=3؛ TiDB قد يصدر معرفًا أكبر. احفظ النتائج المنقحة لتوثيق التطبيق، ولا تحذف سجلًا مطبقًا.

## المرحلة 6 — النشر وفحص النسخة

بعد نجاح التحقق والتسجيل واستكمال فحوص C-209 الفنية، يرفع المستخدم الإصدار المعتمد إلى GitHub وينشره على Railway، ثم يعيد الخدمة بالنسخة الجديدة فقط. لا متغيرات تشغيل أو كلمات مرور أو bootstrap جديدة لهذه الدفعة، ولا ترحيل تلقائي عند بدء التطبيق. افتح الإصدار المحدث حتى لا تبقى واجهة قديمة مخزنة في تبويب؛ رفض العميل القديم برسالة تحديث مقصود.

يفحص المساعد الرابط المنشور بجلسة ADMIN الخاصة الموجودة، مع تحقق النسخة والجاهزية والصلاحيات والدليل والنماذج والتفاصيل المتاحة واللغتين والجوال، دون زرع موظفين أو مراجع تجريبية في الإنتاج. وجود English=NULL للصفوف القديمة متوقع؛ يستكمله المخول من النماذج ولا يملؤه SQL بدائل مفترضة. يُوثق تطبيق الإنتاج والنشر والفحوص وقبول المستخدم كلٌّ بدليله؛ نجاح SQL ليس قبولًا نهائيًا للوحدة.

## عند مهلة أو تطبيق جزئي أو الحاجة للاستعادة

- إضافات DDL وإعادة التسمية ليست معاملة أعمال واحدة يمكن الاعتماد على ROLLBACK لإلغائها. قد ينجح أمر قبل تعطل المحرر، وقد يبقى تنفيذ TiDB غير محسوم عند مهلة. افحص اسم العمود وتعريفه حتى تتضح نتيجة الأمر قبل إرسال أمر مقابل أو تكراره.
- قبل إعادة التسمية: راجع الأعمدة المضافة في الأمر 05 والتعريفات، وطابق كل موجود مع المصدر؛ أكمل الإضافات الغائبة فقط بعد التحقق. لا تستخدم IF NOT EXISTS لتجاوز اختلاف تعريف، ولا تحذف الأعمدة المكتملة لتنظيف محاولة جزئية. تبقى النسخة القديمة قابلة للتشغيل في هذه المرحلة الإضافية إن لم يحدث تغيير آخر، ويظل نشر الجديد مؤجلًا.
- إذا نجحت إعادة تسمية واحدة: أبقِ الصيانة. تحقق من وجود الاسم القديم أو الجديد لكل عمود على حدة؛ أكمل إعادة تسمية العمود الذي ما زال قديمًا بعد المطابقة فقط. لا تنفذ RENAME على اسم غير موجود، ولا تنشئ عمودًا بديلًا فارغًا، ولا تنسخ القيم عشوائيًا بين عمودين إذا وجدا معًا.
- بعد أي إعادة تسمية: لا تشغل الحزمة القديمة لمجرد تأخر النشر. المسار المفضل استكمال المطابقة ثم نشر الحزمة المتوافقة. إن تعذر، تبقى الخدمة في صيانة إلى تحديد خطة استعادة تحافظ على كل القيم، وأي إعادة تسمية عكسية لها مراجعة وتفويض مستقلان؛ لا توجد أوامر عكسية تلقائية في هذا الدليل.
- إذا استُخدمت الحقول الجديدة بالفعل: لا تحذفها ولا تستعد نسخة قديمة فوق بيانات أحدث. تُراجع البيانات والنسخة الاحتياطية في بيئة معزولة أولًا، وتحدد استعادة موجهة تحفظ ما كُتب بعد الترحيل. لا يُحذف سجل 0002 لجعل التاريخ يبدو غير مطبق؛ أي إصلاح هيكلي لاحق يزامن السيكما ويُوثق بترحيل مناسب.
- اختلاف الفهارس أو العلاقات أو سجل الترحيلات يوقف بوابة التسجيل/النشر. احتفظ بالنتائج المنقحة ورقم الأمر وأبلغ عنها؛ لا تعدل المثيل أو CHECK أو حساب الاتصال لحل اختلاف في هذا الترحيل.

لم ينفذ إعداد هذه الوثيقة أي SQL إنتاجي أو اتصال أو قراءة .env. تطابق البصمة وترتيب 32 أمر DDL في الملف مراجعة مصدر فقط؛ حالة التنفيذ الفعلي تعتمد على نتائج المستخدم والتحقق الموثق.
