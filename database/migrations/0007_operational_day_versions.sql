CREATE TABLE `operational_day_versions` (
	`id` char(36) character set ascii collate ascii_bin NOT NULL,
	`revision` int unsigned NOT NULL,
	`effective_date` date NOT NULL,
	`start_minute` smallint unsigned NOT NULL,
	`time_zone` varchar(32) character set ascii collate ascii_bin NOT NULL,
	`calendar_kind` varchar(16) character set ascii collate ascii_bin NOT NULL,
	`input_calendar` varchar(16) character set ascii collate ascii_bin NOT NULL,
	`input_date` varchar(10) character set ascii collate ascii_bin NOT NULL,
	`conversion_version` varchar(96) character set ascii collate ascii_bin NOT NULL,
	`basis_ref` varchar(160) character set utf8mb4 collate utf8mb4_bin,
	`supersedes_id` char(36) character set ascii collate ascii_bin,
	`created_at` datetime(3) NOT NULL,
	`created_by` char(36) character set ascii collate ascii_bin NOT NULL,
	CONSTRAINT `pk_operational_day_versions` PRIMARY KEY(`id`),
	CONSTRAINT `uq_operational_day_versions_revision` UNIQUE(`revision`),
	CONSTRAINT `uq_operational_day_versions_supersedes` UNIQUE(`supersedes_id`)
);
--> statement-breakpoint
CREATE INDEX `ix_operational_day_versions_effective` ON `operational_day_versions` (`effective_date`,`revision`);--> statement-breakpoint
CREATE INDEX `ix_operational_day_versions_creator` ON `operational_day_versions` (`created_by`);--> statement-breakpoint
ALTER TABLE `operational_day_versions` ADD CONSTRAINT `fk_operational_day_versions_creator` FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `operational_day_versions` ADD CONSTRAINT `fk_operational_day_versions_previous` FOREIGN KEY (`supersedes_id`) REFERENCES `operational_day_versions`(`id`) ON DELETE restrict ON UPDATE restrict;
