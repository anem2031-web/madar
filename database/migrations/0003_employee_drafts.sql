CREATE TABLE `employee_drafts` (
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
--> statement-breakpoint
ALTER TABLE `employee_drafts` ADD CONSTRAINT `fk_employee_drafts_owner` FOREIGN KEY (`owner_user_id`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `employee_drafts` ADD CONSTRAINT `fk_employee_drafts_employee` FOREIGN KEY (`employee_id`) REFERENCES `employees`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
CREATE INDEX `ix_employee_drafts_owner_id` ON `employee_drafts` (`owner_user_id`,`id`);--> statement-breakpoint
CREATE INDEX `ix_employee_drafts_employee` ON `employee_drafts` (`employee_id`);