ALTER TABLE `branches` ADD `name_en` varchar(150) character set utf8mb4 collate utf8mb4_bin;--> statement-breakpoint
ALTER TABLE `departments` ADD `name_en` varchar(150) character set utf8mb4 collate utf8mb4_bin;--> statement-breakpoint
ALTER TABLE `employees` ADD `full_name_en` varchar(200) character set utf8mb4 collate utf8mb4_bin;--> statement-breakpoint
ALTER TABLE `employees` ADD `job_title_en` varchar(150) character set utf8mb4 collate utf8mb4_bin;--> statement-breakpoint
ALTER TABLE `employees` ADD `contract_type` varchar(100) character set utf8mb4 collate utf8mb4_bin;--> statement-breakpoint
ALTER TABLE `employees` ADD `gender` varchar(32) character set utf8mb4 collate utf8mb4_bin;--> statement-breakpoint
ALTER TABLE `employees` ADD `marital_status` varchar(64) character set utf8mb4 collate utf8mb4_bin;--> statement-breakpoint
ALTER TABLE `employees` ADD `address_ar` varchar(500) character set utf8mb4 collate utf8mb4_bin;--> statement-breakpoint
ALTER TABLE `employees` ADD `address_en` varchar(500) character set utf8mb4 collate utf8mb4_bin;--> statement-breakpoint
ALTER TABLE `employees` ADD `birth_date` date;--> statement-breakpoint
ALTER TABLE `employees` ADD `annual_leave_opening_balance` decimal(8,2);--> statement-breakpoint
ALTER TABLE `employees` ADD `passport_expires_on` date;--> statement-breakpoint
ALTER TABLE `employees` ADD `manager_employee_number` varchar(64) character set utf8mb4 collate utf8mb4_bin;--> statement-breakpoint
ALTER TABLE `employees` ADD `contract_expires_on` date;--> statement-breakpoint
ALTER TABLE `employees` ADD `social_insurance_number` varchar(64) character set utf8mb4 collate utf8mb4_bin;--> statement-breakpoint
ALTER TABLE `employees` ADD `driving_license_number` varchar(64) character set utf8mb4 collate utf8mb4_bin;--> statement-breakpoint
ALTER TABLE `employees` ADD `driving_license_expires_on` date;--> statement-breakpoint
ALTER TABLE `employees` ADD `identity_version` varchar(32) character set utf8mb4 collate utf8mb4_bin;--> statement-breakpoint
ALTER TABLE `employees` ADD `probation_days` int unsigned;--> statement-breakpoint
ALTER TABLE `employees` ADD `destination_country` varchar(100) character set utf8mb4 collate utf8mb4_bin;--> statement-breakpoint
ALTER TABLE `employees` ADD `rental_contract_number` varchar(64) character set utf8mb4 collate utf8mb4_bin;--> statement-breakpoint
ALTER TABLE `employees` ADD `extension_number` varchar(32) character set utf8mb4 collate utf8mb4_bin;--> statement-breakpoint
ALTER TABLE `employees` ADD `allow_redirection` boolean;--> statement-breakpoint
ALTER TABLE `employees` ADD `bank_name` varchar(150) character set utf8mb4 collate utf8mb4_bin;--> statement-breakpoint
ALTER TABLE `employees` ADD `iban` varchar(64) character set utf8mb4 collate utf8mb4_bin;--> statement-breakpoint
ALTER TABLE `employees` ADD `payment_method` varchar(64) character set utf8mb4 collate utf8mb4_bin;--> statement-breakpoint
ALTER TABLE `employees` ADD `company_code` varchar(64) character set utf8mb4 collate utf8mb4_bin;--> statement-breakpoint
ALTER TABLE `employees` ADD `team` varchar(150) character set utf8mb4 collate utf8mb4_bin;--> statement-breakpoint
ALTER TABLE `employees` ADD `insurance_occupation` varchar(150) character set utf8mb4 collate utf8mb4_bin;--> statement-breakpoint
ALTER TABLE `employees` ADD `employee_reference` varchar(64) character set utf8mb4 collate utf8mb4_bin;--> statement-breakpoint
ALTER TABLE `employees` RENAME COLUMN `residency_number` TO `identity_number`;--> statement-breakpoint
ALTER TABLE `employees` RENAME COLUMN `residency_expires_on` TO `identity_expires_on`;
