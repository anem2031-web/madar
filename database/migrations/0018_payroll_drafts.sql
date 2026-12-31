CREATE TABLE `payroll_drafts` (
	`id` char(36) character set ascii collate ascii_bin NOT NULL,
	`pay_month` varchar(7) character set ascii collate ascii_bin NOT NULL,
	`revision` int unsigned NOT NULL,
	`policy_revision` int unsigned NOT NULL,
	`due_on` date NOT NULL,
	`planned_on` date NOT NULL,
	`source_digest` varchar(64) character set ascii collate ascii_bin NOT NULL,
	`summary` json NOT NULL,
	`actor_id` char(36) character set ascii collate ascii_bin NOT NULL,
	`recorded_at` datetime(3) NOT NULL,
	CONSTRAINT `payroll_drafts_id` PRIMARY KEY(`id`),
	CONSTRAINT `uq_pay_month` UNIQUE(`pay_month`)
);
--> statement-breakpoint
CREATE TABLE `payroll_draft_lines` (
	`draft_id` char(36) character set ascii collate ascii_bin NOT NULL,
	`employee_id` char(36) character set ascii collate ascii_bin NOT NULL,
	`revision` int unsigned NOT NULL,
	`snapshot` json NOT NULL,
	CONSTRAINT `payroll_draft_lines_draft_id_revision_employee_id_pk` PRIMARY KEY(`draft_id`,`revision`,`employee_id`)
);
--> statement-breakpoint
CREATE TABLE `payroll_policies` (
	`revision` int unsigned NOT NULL,
	`due_day` int unsigned NOT NULL,
	`actor_id` char(36) character set ascii collate ascii_bin NOT NULL,
	`recorded_at` datetime(3) NOT NULL,
	CONSTRAINT `payroll_policies_revision` PRIMARY KEY(`revision`)
);
--> statement-breakpoint
CREATE TABLE `payroll_draft_settlements` (
	`settlement_id` char(36) character set ascii collate ascii_bin NOT NULL,
	`draft_id` char(36) character set ascii collate ascii_bin NOT NULL,
	`revision` int unsigned NOT NULL,
	CONSTRAINT `payroll_draft_settlements_settlement_id` PRIMARY KEY(`settlement_id`)
);
--> statement-breakpoint
CREATE INDEX `ix_pay_policy` ON `payroll_drafts` (`policy_revision`);
--> statement-breakpoint
CREATE INDEX `ix_pay_actor` ON `payroll_drafts` (`actor_id`,`recorded_at`);
--> statement-breakpoint
CREATE INDEX `ix_pay_employee` ON `payroll_draft_lines` (`employee_id`,`draft_id`);
--> statement-breakpoint
CREATE INDEX `ix_pay_policy_actor` ON `payroll_policies` (`actor_id`,`recorded_at`);
--> statement-breakpoint
CREATE INDEX `ix_pay_reserved` ON `payroll_draft_settlements` (`draft_id`);
--> statement-breakpoint
ALTER TABLE `payroll_drafts` ADD CONSTRAINT `payroll_drafts_policy_revision_payroll_policies_revision_fk` FOREIGN KEY (`policy_revision`) REFERENCES `payroll_policies`(`revision`) ON DELETE restrict ON UPDATE restrict;
--> statement-breakpoint
ALTER TABLE `payroll_drafts` ADD CONSTRAINT `payroll_drafts_actor_id_users_id_fk` FOREIGN KEY (`actor_id`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE restrict;
--> statement-breakpoint
ALTER TABLE `payroll_draft_lines` ADD CONSTRAINT `payroll_draft_lines_draft_id_payroll_drafts_id_fk` FOREIGN KEY (`draft_id`) REFERENCES `payroll_drafts`(`id`) ON DELETE restrict ON UPDATE restrict;
--> statement-breakpoint
ALTER TABLE `payroll_draft_lines` ADD CONSTRAINT `payroll_draft_lines_employee_id_employees_id_fk` FOREIGN KEY (`employee_id`) REFERENCES `employees`(`id`) ON DELETE restrict ON UPDATE restrict;
--> statement-breakpoint
ALTER TABLE `payroll_policies` ADD CONSTRAINT `payroll_policies_actor_id_users_id_fk` FOREIGN KEY (`actor_id`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE restrict;
--> statement-breakpoint
ALTER TABLE `payroll_draft_settlements` ADD CONSTRAINT `payroll_draft_settlements_settlement_id_settlements_id_fk` FOREIGN KEY (`settlement_id`) REFERENCES `settlements`(`id`) ON DELETE restrict ON UPDATE restrict;
--> statement-breakpoint
ALTER TABLE `payroll_draft_settlements` ADD CONSTRAINT `payroll_draft_settlements_draft_id_payroll_drafts_id_fk` FOREIGN KEY (`draft_id`) REFERENCES `payroll_drafts`(`id`) ON DELETE restrict ON UPDATE restrict;
--> statement-breakpoint
INSERT INTO permissions (code) VALUES ('payroll.read'),('payroll.prepare'),('payroll.configure');
