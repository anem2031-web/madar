# تطبيق خطوات الموظف والمسودات على الإنتاج — 0003 و0004

الحالة: جاهزان محليًا ومطبقان ومفحوصان علىmadartest فقط. الإنتاج لم يتغير. ينفذ المستخدم كل أمر مستقلًا فيSQL Editor ويرسل نتيجته للمراجعة؛ يتوقف عند خطأ أو مهلة ولا يعيد DDL دون جرد نتيجته. كل أوامر هذا الدليل مقيدة بـmadar ولا تغيرCHECK أوإعداداتالمثيل أوالحسابات أوالقواعدالأخرى.

0003 ينشئ جدول المسودات فقط؛0004 ينظف فهرسين تلقائيين مكررين أنشأهماTiDB بعد التحقق من الفهارس البديلة. لا يحذف0004 علاقة أوبيانات؛ تشابه اسم الفهرس مع القيد لا يعني حذف القيد. ملفاتSQL التاريخية وبصماتها لا تعدل. راجع النتائج قبل التسجيل، ولا تسجل صفًا إذا كان الجرد مختلفًا.

لا يتطلب التغيير إيقاف النسخة القديمة لأنها لا تستخدم الجدول الجديد. جهز وسيلة النسخ والاستعادة المعتادة قبل التنفيذ. لا تنشر النسخة الجديدة حتى اكتمال الترحيلين والمطابقة؛ لا متغير أوbootstrap أوحساب جديد.

## 01 — وجود القاعدة

```sql
SELECT SCHEMA_NAME FROM information_schema.SCHEMATA WHERE SCHEMA_NAME = 'madar';
```

## 02 — سجل الترحيلات قبل التنفيذ

```sql
SELECT id, hash, created_at FROM `madar`.`__drizzle_migrations` ORDER BY created_at, id;
```

المتوقع3صفوف للترحيلات0000/0001/0002 بالبصمات والتوقيتات المعروفة، وأحدثها8b33d941550b2d3957ce209ee798367e6b34f2e2c6d565468dcef92efbaa2b01 /1796119294893. اختلافid التسلسلي ليس نقصًا.

## 03 — التأكد من عدم وجود جدول المسودات قبل الإنشاء

```sql
SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA='madar' AND TABLE_NAME='employee_drafts';
```

المتوقعلاصفوف. إذا ظهر الجدول، توقف وأرسل تعريفه وسجل الترحيلات؛ لا تتجاوز الجرد بـIF NOT EXISTS.

## 04 — إنشاء جدول المسودات

```sql
CREATE TABLE `madar`.`employee_drafts` (
	`id` char(36) character set ascii collate ascii_bin NOT NULL,
	`owner_user_id` char(36) character set ascii collate ascii_bin NOT NULL,
	`employee_id` char(36) character set ascii collate ascii_bin,
	`base_employee_version` int unsigned,
	`step` tinyint unsigned NOT NULL,
	`fields_json` json NOT NULL,
	`version` int unsigned NOT NULL DEFAULT 1,
	`created_at` datetime(3) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	CONSTRAINT `pk_employee_drafts` PRIMARY KEY(`id`)
);
```

## 05 — إضافة علاقة مالك المسودة

```sql
ALTER TABLE `madar`.`employee_drafts` ADD CONSTRAINT `fk_employee_drafts_owner` FOREIGN KEY (`owner_user_id`) REFERENCES `madar`.`users`(`id`) ON DELETE restrict ON UPDATE restrict;
```

## 06 — إضافة علاقة الموظف

```sql
ALTER TABLE `madar`.`employee_drafts` ADD CONSTRAINT `fk_employee_drafts_employee` FOREIGN KEY (`employee_id`) REFERENCES `madar`.`employees`(`id`) ON DELETE restrict ON UPDATE restrict;
```

## 07 — إضافة فهرس قائمة المالك

```sql
CREATE INDEX `ix_employee_drafts_owner_id` ON `madar`.`employee_drafts` (`owner_user_id`,`id`);
```

## 08 — إضافة فهرس ربط الموظف

```sql
CREATE INDEX `ix_employee_drafts_employee` ON `madar`.`employee_drafts` (`employee_id`);
```

## 09 — تعريف الجدول

```sql
SHOW CREATE TABLE `madar`.`employee_drafts`;
```

## 10 — جرد الفهارس قبل التنظيف

```sql
SHOW INDEX FROM `madar`.`employee_drafts`;
```

المتوقع9أعمدة، ومفتاحPRIMARY، والفهرسانix_employee_drafts_owner_id(owner_user_id,id) وix_employee_drafts_employee(employee_id)، وفهرسانتلقائيانfk_employee_drafts_owner(owner_user_id) وfk_employee_drafts_employee(employee_id)، وعلاقتانRESTRICT. إذا لم تظهرهذهالنتيجةلا تنفذ التنظيفالتالي قبل المراجعة.

## 11 — تسجيل0003 بعد مطابقة الجدول والقيود والفهارس

```sql
INSERT INTO `madar`.`__drizzle_migrations` (hash, created_at)
SELECT '444c68b6e0e75717db9abe5c5d61bdb40953391ab00c2438e2e2161022f02854', 1796131641667
WHERE (SELECT COUNT(*) FROM `madar`.`__drizzle_migrations`)=3
  AND EXISTS (SELECT 1 FROM `madar`.`__drizzle_migrations` WHERE hash='28613c7d87709947e45105ac0489c2ff99d1e5beae4009dca9cb7b0c3f4541c8' AND created_at=1795360011508)
  AND EXISTS (SELECT 1 FROM `madar`.`__drizzle_migrations` WHERE hash='0c6666805e703a5b659f642ae1b1fc1bc294f68b36aa77b58e20e171ce70b927' AND created_at=1795605194621)
  AND EXISTS (SELECT 1 FROM `madar`.`__drizzle_migrations` WHERE hash='8b33d941550b2d3957ce209ee798367e6b34f2e2c6d565468dcef92efbaa2b01' AND created_at=1796119294893)
  AND NOT EXISTS (SELECT 1 FROM `madar`.`__drizzle_migrations` WHERE hash='444c68b6e0e75717db9abe5c5d61bdb40953391ab00c2438e2e2161022f02854' OR created_at=1796131641667)
  AND (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA='madar' AND TABLE_NAME='employee_drafts')=9
  AND (SELECT COUNT(DISTINCT INDEX_NAME) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA='madar' AND TABLE_NAME='employee_drafts')=5
  AND (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA='madar' AND TABLE_NAME='employee_drafts')=2;
```

المتوقع1rowaffected. لا تعِد الإدراج عند مهلة؛ اقرأ سجل الترحيلات أولًا.

## 12 — إزالة الفهرس التلقائي المكرر 1 مع إبقاء العلاقة والفهرس الصريح

```sql
DROP INDEX `fk_employee_drafts_owner` ON `madar`.`employee_drafts`;
```

## 13 — إزالة الفهرس التلقائي المكرر 2 مع إبقاء العلاقة والفهرس الصريح

```sql
DROP INDEX `fk_employee_drafts_employee` ON `madar`.`employee_drafts`;
```

## 14 — التحقق من الفهارس بعد التنظيف

```sql
SHOW INDEX FROM `madar`.`employee_drafts`;
```

## 15 — التحقق من بقاء العلاقتين

```sql
SELECT CONSTRAINT_NAME, UPDATE_RULE, DELETE_RULE FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA='madar' AND TABLE_NAME='employee_drafts' ORDER BY CONSTRAINT_NAME;
```

المتوقع3فهارس فقط (PRIMARY والفهرسانix_*) و4صفوفSHOW INDEX لأن فهرس المالك مركب منعمودين. تبقى علاقتاfk_* بسياساتيRESTRICT.

## 16 — تسجيل0004 بعد مطابقة التنظيف

```sql
INSERT INTO `madar`.`__drizzle_migrations` (hash, created_at)
SELECT 'da2f887694b6f050d0ff984f5848018f02302bd2e6a4cea0e60cff0131f01a5e', 1796132380516
WHERE (SELECT COUNT(*) FROM `madar`.`__drizzle_migrations`)=4
  AND EXISTS (SELECT 1 FROM `madar`.`__drizzle_migrations` WHERE hash='28613c7d87709947e45105ac0489c2ff99d1e5beae4009dca9cb7b0c3f4541c8' AND created_at=1795360011508)
  AND EXISTS (SELECT 1 FROM `madar`.`__drizzle_migrations` WHERE hash='0c6666805e703a5b659f642ae1b1fc1bc294f68b36aa77b58e20e171ce70b927' AND created_at=1795605194621)
  AND EXISTS (SELECT 1 FROM `madar`.`__drizzle_migrations` WHERE hash='8b33d941550b2d3957ce209ee798367e6b34f2e2c6d565468dcef92efbaa2b01' AND created_at=1796119294893)
  AND EXISTS (SELECT 1 FROM `madar`.`__drizzle_migrations` WHERE hash='444c68b6e0e75717db9abe5c5d61bdb40953391ab00c2438e2e2161022f02854' AND created_at=1796131641667)
  AND NOT EXISTS (SELECT 1 FROM `madar`.`__drizzle_migrations` WHERE hash='da2f887694b6f050d0ff984f5848018f02302bd2e6a4cea0e60cff0131f01a5e' OR created_at=1796132380516)
  AND (SELECT COUNT(DISTINCT INDEX_NAME) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA='madar' AND TABLE_NAME='employee_drafts')=3
  AND NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA='madar' AND TABLE_NAME='employee_drafts' AND INDEX_NAME IN ('fk_employee_drafts_owner','fk_employee_drafts_employee'))
  AND (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA='madar' AND TABLE_NAME='employee_drafts')=2;
```

## 17 — السجل النهائي

```sql
SELECT id, hash, created_at FROM `madar`.`__drizzle_migrations` ORDER BY created_at, id;
```

## 18 — الجرد النهائي

```sql
SELECT
 (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA='madar' AND TABLE_TYPE='BASE TABLE' AND TABLE_NAME<>'__drizzle_migrations') AS application_tables,
 (SELECT COUNT(*) FROM (SELECT TABLE_NAME,INDEX_NAME FROM information_schema.STATISTICS WHERE TABLE_SCHEMA='madar' AND TABLE_NAME<>'__drizzle_migrations' GROUP BY TABLE_NAME,INDEX_NAME) i) AS indexes_and_keys,
 (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA='madar') AS foreign_keys;
```

المتوقع17جدول تطبيق و45مفتاحًاوفهرسًا و15علاقة، وسجل5ترحيلات. لا تغيرأعمدةemployeesأوالقيمالمعتمدة.

بعدالمطابقة يرفعالمستخدم وينشر، ثم يفحصالمساعدADMIN والخطوات والمسودات دون زرع بياناتاختبارإنتاجية. يمكن الرجوع إلى حزمة التطبيق السابقة عند تعذر نشرالجديد مع إبقاءالجداولوالترحيلاتوالبيانات؛ لا DROP TABLE أوحذف سجلترحيل أوإتلاف مسودات فعلية للرجوع. معالجة اختلاف أوتطبيق جزئي تبدأبقراءةالبنيةوالسجل، وليس بإعادةDDLعشوائيًا.
