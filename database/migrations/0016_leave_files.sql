CREATE TABLE `leave_file_parts` (
	`file_id` char(36) character set ascii collate ascii_bin NOT NULL,
	`part_no` tinyint unsigned NOT NULL,
	`content` mediumblob NOT NULL,
	CONSTRAINT `leave_file_parts_file_id_part_no_pk` PRIMARY KEY(`file_id`,`part_no`)
);
--> statement-breakpoint
CREATE TABLE `leave_files` (
	`id` char(36) character set ascii collate ascii_bin NOT NULL,
	`employee_id` char(36) character set ascii collate ascii_bin NOT NULL,
	`actor_id` char(36) character set ascii collate ascii_bin NOT NULL,
	`request_id` char(36) character set ascii collate ascii_bin,
	`format` varchar(4) character set ascii collate ascii_bin NOT NULL,
	`byte_count` int unsigned NOT NULL,
	`digest` binary(32) NOT NULL,
	`created_at` datetime(3) NOT NULL,
	`expires_at` datetime(3),
	CONSTRAINT `leave_files_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `leave_requests` ADD `evidence_mode` varchar(12) character set ascii collate ascii_bin;
--> statement-breakpoint
CREATE INDEX `ix_leave_files_request` ON `leave_files` (`request_id`,`id`);
--> statement-breakpoint
CREATE INDEX `ix_leave_files_employee` ON `leave_files` (`employee_id`,`actor_id`);
--> statement-breakpoint
CREATE INDEX `ix_leave_files_actor` ON `leave_files` (`actor_id`,`expires_at`);
--> statement-breakpoint
CREATE INDEX `ix_leave_files_expiry` ON `leave_files` (`expires_at`,`id`);
--> statement-breakpoint
ALTER TABLE `leave_file_parts` ADD CONSTRAINT `leave_file_parts_file_id_leave_files_id_fk` FOREIGN KEY (`file_id`) REFERENCES `leave_files`(`id`) ON DELETE restrict ON UPDATE restrict;
--> statement-breakpoint
ALTER TABLE `leave_files` ADD CONSTRAINT `leave_files_employee_id_employees_id_fk` FOREIGN KEY (`employee_id`) REFERENCES `employees`(`id`) ON DELETE restrict ON UPDATE restrict;
--> statement-breakpoint
ALTER TABLE `leave_files` ADD CONSTRAINT `leave_files_actor_id_users_id_fk` FOREIGN KEY (`actor_id`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE restrict;
--> statement-breakpoint
ALTER TABLE `leave_files` ADD CONSTRAINT `leave_files_request_id_leave_requests_id_fk` FOREIGN KEY (`request_id`) REFERENCES `leave_requests`(`id`) ON DELETE restrict ON UPDATE restrict;
--> statement-breakpoint
INSERT INTO permissions (code) VALUES ('leave.files.upload'), ('leave.files.view'), ('leave.files.download');
