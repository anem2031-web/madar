CREATE TABLE `leave_case_history` (
	`case_id` char(36) character set ascii collate ascii_bin NOT NULL,
	`revision` int unsigned NOT NULL,
	`actor_id` char(36) character set ascii collate ascii_bin NOT NULL,
	`recorded_at` datetime(3) NOT NULL,
	`action` varchar(16) character set ascii collate ascii_bin NOT NULL,
	`detail` json NOT NULL,
	CONSTRAINT `leave_case_history_case_id_revision_pk` PRIMARY KEY(`case_id`,`revision`)
);
--> statement-breakpoint
CREATE TABLE `leave_cases` (
	`id` char(36) character set ascii collate ascii_bin NOT NULL,
	`employee_id` char(36) character set ascii collate ascii_bin NOT NULL,
	`actor_id` char(36) character set ascii collate ascii_bin NOT NULL,
	`recorded_at` datetime(3) NOT NULL,
	`issuance_id` char(36) character set ascii collate ascii_bin,
	`document_number` varchar(80) character set ascii collate ascii_bin NOT NULL,
	`annual_id` char(36) character set ascii collate ascii_bin,
	`parent_id` char(36) character set ascii collate ascii_bin,
	`base_revision` int unsigned NOT NULL,
	`action` varchar(12) character set ascii collate ascii_bin NOT NULL,
	`state` varchar(16) character set ascii collate ascii_bin NOT NULL,
	`starts_on` date NOT NULL,
	`ends_on` date NOT NULL,
	`revision` int unsigned NOT NULL DEFAULT 1,
	`details` json NOT NULL,
	`deadline` date,
	`reminder` date,
	`settlement_id` char(36) character set ascii collate ascii_bin,
	CONSTRAINT `leave_cases_id_pk` PRIMARY KEY(`id`),
	CONSTRAINT `uq_lc_number` UNIQUE(`document_number`),
	CONSTRAINT `uq_lc_issuance` UNIQUE(`issuance_id`)
);
--> statement-breakpoint
CREATE TABLE `leave_operation_policies` (
	`kind` varchar(16) character set ascii collate ascii_bin NOT NULL,
	`revision` int unsigned NOT NULL,
	`definition_id` char(36) character set ascii collate ascii_bin,
	`role_id` char(36) character set ascii collate ascii_bin NOT NULL,
	`config_json` json NOT NULL,
	`actor_id` char(36) character set ascii collate ascii_bin NOT NULL,
	`recorded_at` datetime(3) NOT NULL,
	CONSTRAINT `leave_operation_policies_kind_revision_pk` PRIMARY KEY(`kind`,`revision`)
);
--> statement-breakpoint
CREATE TABLE `settlement_reviews` (
	`settlement_id` char(36) character set ascii collate ascii_bin NOT NULL,
	`revision` int unsigned NOT NULL,
	`actor_id` char(36) character set ascii collate ascii_bin NOT NULL,
	`recorded_at` datetime(3) NOT NULL,
	`decision` varchar(12) character set ascii collate ascii_bin NOT NULL,
	`proposal` json NOT NULL,
	CONSTRAINT `settlement_reviews_settlement_id_revision_pk` PRIMARY KEY(`settlement_id`,`revision`)
);
--> statement-breakpoint
CREATE TABLE `employee_monthly_wages` (
	`employee_id` char(36) character set ascii collate ascii_bin NOT NULL,
	`revision` int unsigned NOT NULL,
	`effective_month` varchar(7) character set ascii collate ascii_bin NOT NULL,
	`wage_json` json NOT NULL,
	`actor_id` char(36) character set ascii collate ascii_bin NOT NULL,
	`recorded_at` datetime(3) NOT NULL,
	CONSTRAINT `employee_monthly_wages_employee_id_revision_pk` PRIMARY KEY(`employee_id`,`revision`)
);
--> statement-breakpoint
ALTER TABLE `leave_files` ADD `case_id` char(36) character set ascii collate ascii_bin;
--> statement-breakpoint
CREATE INDEX `ix_lch_actor` ON `leave_case_history` (`actor_id`,`recorded_at`);
--> statement-breakpoint
CREATE INDEX `ix_lc_employee_period` ON `leave_cases` (`employee_id`,`starts_on`,`ends_on`);
--> statement-breakpoint
CREATE INDEX `ix_lc_queue` ON `leave_cases` (`state`,`recorded_at`,`id`);
--> statement-breakpoint
CREATE INDEX `ix_lc_annual` ON `leave_cases` (`annual_id`,`state`);
--> statement-breakpoint
CREATE INDEX `ix_lc_parent` ON `leave_cases` (`parent_id`,`state`);
--> statement-breakpoint
CREATE INDEX `ix_lc_actor` ON `leave_cases` (`actor_id`,`reminder`);
--> statement-breakpoint
CREATE INDEX `ix_lc_money` ON `leave_cases` (`settlement_id`);
--> statement-breakpoint
CREATE INDEX `ix_lop_definition` ON `leave_operation_policies` (`definition_id`);
--> statement-breakpoint
CREATE INDEX `ix_lop_role` ON `leave_operation_policies` (`role_id`);
--> statement-breakpoint
CREATE INDEX `ix_lop_actor` ON `leave_operation_policies` (`actor_id`,`recorded_at`);
--> statement-breakpoint
CREATE INDEX `ix_sr_actor` ON `settlement_reviews` (`actor_id`,`recorded_at`);
--> statement-breakpoint
CREATE INDEX `ix_wages_effective` ON `employee_monthly_wages` (`employee_id`,`effective_month`,`revision`);
--> statement-breakpoint
CREATE INDEX `ix_wages_actor` ON `employee_monthly_wages` (`actor_id`,`recorded_at`);
--> statement-breakpoint
CREATE INDEX `ix_leave_files_case` ON `leave_files` (`case_id`,`id`);
--> statement-breakpoint
ALTER TABLE `leave_case_history` ADD CONSTRAINT `leave_case_history_case_id_leave_cases_id_fk` FOREIGN KEY (`case_id`) REFERENCES `leave_cases`(`id`) ON DELETE restrict ON UPDATE restrict;
--> statement-breakpoint
ALTER TABLE `leave_case_history` ADD CONSTRAINT `leave_case_history_actor_id_users_id_fk` FOREIGN KEY (`actor_id`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE restrict;
--> statement-breakpoint
ALTER TABLE `leave_cases` ADD CONSTRAINT `leave_cases_employee_id_employees_id_fk` FOREIGN KEY (`employee_id`) REFERENCES `employees`(`id`) ON DELETE restrict ON UPDATE restrict;
--> statement-breakpoint
ALTER TABLE `leave_cases` ADD CONSTRAINT `leave_cases_actor_id_users_id_fk` FOREIGN KEY (`actor_id`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE restrict;
--> statement-breakpoint
ALTER TABLE `leave_cases` ADD CONSTRAINT `leave_cases_issuance_id_numbering_issuances_id_fk` FOREIGN KEY (`issuance_id`) REFERENCES `numbering_issuances`(`id`) ON DELETE restrict ON UPDATE restrict;
--> statement-breakpoint
ALTER TABLE `leave_cases` ADD CONSTRAINT `leave_cases_annual_id_leave_requests_id_fk` FOREIGN KEY (`annual_id`) REFERENCES `leave_requests`(`id`) ON DELETE restrict ON UPDATE restrict;
--> statement-breakpoint
ALTER TABLE `leave_cases` ADD CONSTRAINT `leave_cases_settlement_id_settlements_id_fk` FOREIGN KEY (`settlement_id`) REFERENCES `settlements`(`id`) ON DELETE restrict ON UPDATE restrict;
--> statement-breakpoint
ALTER TABLE `leave_cases` ADD CONSTRAINT `fk_lc_parent` FOREIGN KEY (`parent_id`) REFERENCES `leave_cases`(`id`) ON DELETE restrict ON UPDATE restrict;
--> statement-breakpoint
ALTER TABLE `leave_operation_policies` ADD CONSTRAINT `fk_lop_definition` FOREIGN KEY (`definition_id`) REFERENCES `leave_type_definitions`(`id`) ON DELETE restrict ON UPDATE restrict;
--> statement-breakpoint
ALTER TABLE `leave_operation_policies` ADD CONSTRAINT `leave_operation_policies_role_id_roles_id_fk` FOREIGN KEY (`role_id`) REFERENCES `roles`(`id`) ON DELETE restrict ON UPDATE restrict;
--> statement-breakpoint
ALTER TABLE `leave_operation_policies` ADD CONSTRAINT `leave_operation_policies_actor_id_users_id_fk` FOREIGN KEY (`actor_id`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE restrict;
--> statement-breakpoint
ALTER TABLE `settlement_reviews` ADD CONSTRAINT `settlement_reviews_settlement_id_settlements_id_fk` FOREIGN KEY (`settlement_id`) REFERENCES `settlements`(`id`) ON DELETE restrict ON UPDATE restrict;
--> statement-breakpoint
ALTER TABLE `settlement_reviews` ADD CONSTRAINT `settlement_reviews_actor_id_users_id_fk` FOREIGN KEY (`actor_id`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE restrict;
--> statement-breakpoint
ALTER TABLE `employee_monthly_wages` ADD CONSTRAINT `employee_monthly_wages_employee_id_employees_id_fk` FOREIGN KEY (`employee_id`) REFERENCES `employees`(`id`) ON DELETE restrict ON UPDATE restrict;
--> statement-breakpoint
ALTER TABLE `employee_monthly_wages` ADD CONSTRAINT `employee_monthly_wages_actor_id_users_id_fk` FOREIGN KEY (`actor_id`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE restrict;
--> statement-breakpoint
ALTER TABLE `leave_files` ADD CONSTRAINT `leave_files_case_id_leave_cases_id_fk` FOREIGN KEY (`case_id`) REFERENCES `leave_cases`(`id`) ON DELETE restrict ON UPDATE restrict;
--> statement-breakpoint
INSERT INTO permissions (code) VALUES ('employees.wages.read'),('employees.wages.manage'),('leave.operations.configure'),('leave.other.submit'),('leave.absence.submit'),('leave.permit.submit'),('leave.other.approve'),('leave.absence.approve'),('leave.permit.approve'),('leave.operations.reject'),('leave.operations.return'),('leave.operations.withdraw'),('leave.requests.amend'),('leave.requests.cancel'),('leave.requests.extend'),('settlements.review'),('settlements.approve');
