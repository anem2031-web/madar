CREATE TABLE `leave_type_definitions` (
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
--> statement-breakpoint
CREATE INDEX `ix_leave_types_created_by` ON `leave_type_definitions` (`created_by`);--> statement-breakpoint
CREATE INDEX `ix_leave_types_updated_by` ON `leave_type_definitions` (`updated_by`);--> statement-breakpoint
ALTER TABLE `leave_type_definitions` ADD CONSTRAINT `fk_leave_types_created_by` FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `leave_type_definitions` ADD CONSTRAINT `fk_leave_types_updated_by` FOREIGN KEY (`updated_by`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE restrict;
