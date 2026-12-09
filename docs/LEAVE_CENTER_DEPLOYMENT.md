# نشر دفعة مركز الإجازات — أوامر مستقلة على madar فقط

**اكتمل التطبيق C-274 بتاريخ2026-12-09:** تولى المساعد التنفيذ بطلب المستخدم D-100، وطابق المخطط والسجل وأغلق الاتصال. لا تعاد أوامر الإنشاء أو تسجيل0005 أدناه؛ بقي رفع المستخدم ونشره بالإعدادات الحالية ثم الفحص والقبول. [سجل التطبيق الفعلي](LEAVE_CENTER_PRODUCTION_LOG.md). الأوامر التالية مرجع تاريخي للترحيل وليست أعمالًا متبقية.

الترحيل0005 جديد؛ لا تنشر التطبيق قبله. ينفذ المستخدم الأوامر يدويًا في SQL Editor، كل أمر على حدة، ويرسل النتائج للمطابقة. لا إعداد CHECK أو إعداد مثيل أو قاعدة أخرى أو متغير بيئة جديد. تحقق من وسيلة النسخ والاستعادة المعتادة قبل تغييرات البنية.

الجرد المتوقع قبل الدفعة17 جدول تطبيق/45 مفتاحًا وفهرسًا/15 علاقة/5 ترحيلات. بعدها18/48/17/6. قاعدة الإنتاج لم يغيرها المساعد. إذا ظهرت بنية غير متوقعة أو خطأ/مهلة، توقف وافحص النتيجة قبل إعادة أي DDL.

الأسماء والسياسات تحفظ قيدالإعداد؛ لا رصيد موظف أو خصم راتب أو منح صلاحيات من الترحيل. يستعمل المركز settings.manage الموجودة.

## 1. التحقق من القاعدة

المتوقع صف واحد madar.

```sql
SELECT SCHEMA_NAME FROM information_schema.SCHEMATA WHERE SCHEMA_NAME='madar';
```

## 2. قراءة سجل الترحيلات

المتوقع خمسة سجلات0000–0004 مطابقة للخطة، دون0005.

```sql
SELECT id, hash, created_at FROM `madar`.`__drizzle_migrations` ORDER BY created_at,id;
```

## 3. التحقق من عدم وجود الجدول

المتوقع empty set قبل الإنشاء.

```sql
SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA='madar' AND TABLE_NAME='leave_type_definitions';
```

## 4. جرد ما قبل التطبيق

المتوقع17/45/15. عند أي اختلاف توقف للمراجعة.

```sql
SELECT (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA='madar' AND TABLE_TYPE='BASE TABLE' AND TABLE_NAME<>'__drizzle_migrations') AS application_tables, (SELECT COUNT(*) FROM (SELECT TABLE_NAME,INDEX_NAME FROM information_schema.STATISTICS WHERE TABLE_SCHEMA='madar' AND TABLE_NAME<>'__drizzle_migrations' GROUP BY TABLE_NAME,INDEX_NAME) AS inventory) AS indexes_and_keys, (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA='madar') AS foreign_keys;
```

## 5. إنشاء جدول التعريفات

لا بيانات أولية ولا أنواع إجازات مفترضة.

```sql
CREATE TABLE `madar`.`leave_type_definitions` (
	`id` char(36) character set ascii collate ascii_bin NOT NULL,
	`name` varchar(150) character set utf8mb4 collate utf8mb4_bin NOT NULL,
	`name_en` varchar(150) character set utf8mb4 collate utf8mb4_bin NOT NULL,
	`state` varchar(8) character set ascii collate ascii_bin NOT NULL,
	`policy_json` json NOT NULL,
	`version` int unsigned NOT NULL DEFAULT 1,
	`created_at` datetime(3) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	`created_by` char(36) character set ascii collate ascii_bin NOT NULL,
	`updated_by` char(36) character set ascii collate ascii_bin NOT NULL,
	CONSTRAINT `pk_leave_type_definitions` PRIMARY KEY(`id`)
);
```

## 6. فهرس المنشئ

```sql
CREATE INDEX `ix_leave_types_created_by` ON `madar`.`leave_type_definitions` (`created_by`);
```

## 7. فهرس آخر معدل

```sql
CREATE INDEX `ix_leave_types_updated_by` ON `madar`.`leave_type_definitions` (`updated_by`);
```

## 8. علاقة المنشئ

```sql
ALTER TABLE `madar`.`leave_type_definitions` ADD CONSTRAINT `fk_leave_types_created_by` FOREIGN KEY (`created_by`) REFERENCES `madar`.`users`(`id`) ON DELETE restrict ON UPDATE restrict;
```

## 9. علاقة آخر معدل

```sql
ALTER TABLE `madar`.`leave_type_definitions` ADD CONSTRAINT `fk_leave_types_updated_by` FOREIGN KEY (`updated_by`) REFERENCES `madar`.`users`(`id`) ON DELETE restrict ON UPDATE restrict;
```

## 10. قراءة تعريف الجدول

```sql
SHOW CREATE TABLE `madar`.`leave_type_definitions`;
```

## 11. قراءة الفهارس

المتوقع3:PRIMARY وix_leave_types_created_by وix_leave_types_updated_by، دونفهارسFK تلقائيةمكررة.

```sql
SHOW INDEX FROM `madar`.`leave_type_definitions`;
```

## 12. قراءة العلاقات

علاقتان إلىusers معRESTRICT للحذف والتحديث.

```sql
SELECT CONSTRAINT_NAME,REFERENCED_TABLE_NAME,UPDATE_RULE,DELETE_RULE FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA='madar' AND TABLE_NAME='leave_type_definitions' ORDER BY CONSTRAINT_NAME;
```

## 13. قراءة الأعمدة

عشرة أعمدة مطابقةالسيكما؛ لا تسجل الترحيل قبل مطابقة10–13.

```sql
SELECT COLUMN_NAME,COLUMN_TYPE,IS_NULLABLE,COLUMN_DEFAULT,CHARACTER_SET_NAME,COLLATION_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA='madar' AND TABLE_NAME='leave_type_definitions' ORDER BY ORDINAL_POSITION;
```

## 14. تسجيل الترحيل بعد المطابقة

المتوقع1 row affected؛0 يعني توقف للمراجعة، ولا تعاود الإدراج تلقائيًا.

```sql
INSERT INTO `madar`.`__drizzle_migrations` (hash,created_at)
SELECT '95b3b23f13854767771a4e5b20dc36b8434efe1bb2440dac6db66324251e715e', 1796814307411
WHERE (SELECT COUNT(*) FROM `madar`.`__drizzle_migrations`)=5
AND (SELECT COUNT(*) FROM `madar`.`__drizzle_migrations` WHERE (hash='28613c7d87709947e45105ac0489c2ff99d1e5beae4009dca9cb7b0c3f4541c8' AND created_at=1795360011508) OR (hash='0c6666805e703a5b659f642ae1b1fc1bc294f68b36aa77b58e20e171ce70b927' AND created_at=1795605194621) OR (hash='8b33d941550b2d3957ce209ee798367e6b34f2e2c6d565468dcef92efbaa2b01' AND created_at=1796119294893) OR (hash='444c68b6e0e75717db9abe5c5d61bdb40953391ab00c2438e2e2161022f02854' AND created_at=1796131641667) OR (hash='da2f887694b6f050d0ff984f5848018f02302bd2e6a4cea0e60cff0131f01a5e' AND created_at=1796132380516))=5
AND NOT EXISTS(SELECT 1 FROM `madar`.`__drizzle_migrations` WHERE hash='95b3b23f13854767771a4e5b20dc36b8434efe1bb2440dac6db66324251e715e' OR created_at=1796814307411)
AND (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA='madar' AND TABLE_NAME='leave_type_definitions')=10
AND (SELECT COUNT(DISTINCT INDEX_NAME) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA='madar' AND TABLE_NAME='leave_type_definitions')=3
AND (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA='madar' AND TABLE_NAME='leave_type_definitions' AND REFERENCED_TABLE_NAME='users' AND UPDATE_RULE='RESTRICT' AND DELETE_RULE='RESTRICT')=2;
```

## 15. قراءة سجل الترحيلات النهائي

ستة سجلات؛بصمة0005 أدناه.

```sql
SELECT id,hash,created_at FROM `madar`.`__drizzle_migrations` ORDER BY created_at,id;
```

## 16. الجرد النهائي

المتوقع18/48/17. بعدالمطابقةيرفعالمستخدم وينشر،ثميفحصالمساعدالحزمةوالجاهزيةوالحارسوالصفحةدونزرعبياناتإنتاج.

```sql
SELECT (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA='madar' AND TABLE_TYPE='BASE TABLE' AND TABLE_NAME<>'__drizzle_migrations') AS application_tables, (SELECT COUNT(*) FROM (SELECT TABLE_NAME,INDEX_NAME FROM information_schema.STATISTICS WHERE TABLE_SCHEMA='madar' AND TABLE_NAME<>'__drizzle_migrations' GROUP BY TABLE_NAME,INDEX_NAME) AS inventory) AS indexes_and_keys, (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA='madar') AS foreign_keys;
```

بصمة0005: 95b3b23f13854767771a4e5b20dc36b8434efe1bb2440dac6db66324251e715e
وقت سجل0005: 1796814307411

لا يلزم تشغيل bootstrap-admin أو إعادة تعيين ADMIN أو تغيير.env أو Railway variables. لا يعادل نجاح الترحيل قبول الدفعة أو تفعيل حسم الرواتب.
