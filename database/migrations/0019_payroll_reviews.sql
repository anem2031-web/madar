CREATE TABLE `payroll_bank_entries` (
	`id` char(36) character set ascii collate ascii_bin NOT NULL,
	`draft_id` char(36) character set ascii collate ascii_bin NOT NULL,
	`revision` int unsigned NOT NULL,
	`employee_id` char(36) character set ascii collate ascii_bin NOT NULL,
	`source` varchar(100) character set ascii collate ascii_bin NOT NULL,
	`transaction_ref` varchar(100) character set ascii collate ascii_bin NOT NULL,
	`batch_ref` varchar(100) character set ascii collate ascii_bin NOT NULL,
	`line_key` varchar(100) character set ascii collate ascii_bin NOT NULL,
	`amount` bigint unsigned NOT NULL,
	`executed_on` date,
	`original_id` char(36) character set ascii collate ascii_bin,
	`state` varchar(24) character set ascii collate ascii_bin NOT NULL,
	`version` int unsigned NOT NULL DEFAULT 1,
	CONSTRAINT `payroll_bank_entries_id` PRIMARY KEY(`id`),
	CONSTRAINT `uq_bank_operation` UNIQUE(`source`,`transaction_ref`,`line_key`)
);
--> statement-breakpoint
CREATE TABLE `payroll_match_events` (
	`id` char(36) character set ascii collate ascii_bin NOT NULL,
	`draft_id` char(36) character set ascii collate ascii_bin NOT NULL,
	`revision` int unsigned NOT NULL,
	`employee_id` char(36) character set ascii collate ascii_bin NOT NULL,
	`bank_entry_id` char(36) character set ascii collate ascii_bin,
	`match_version` int unsigned NOT NULL DEFAULT 1,
	`actor_id` char(36) character set ascii collate ascii_bin NOT NULL,
	`recorded_at` datetime(3) NOT NULL,
	`action` varchar(32) character set ascii collate ascii_bin NOT NULL,
	`previous` varchar(24) character set ascii collate ascii_bin,
	`state` varchar(24) character set ascii collate ascii_bin NOT NULL,
	`reason` varchar(500) character set utf8mb4 collate utf8mb4_bin,
	CONSTRAINT `payroll_match_events_id` PRIMARY KEY(`id`),
	CONSTRAINT `uq_match_event` UNIQUE(`draft_id`,`revision`,`employee_id`,`match_version`)
);
--> statement-breakpoint
CREATE TABLE `payroll_matches` (
	`draft_id` char(36) character set ascii collate ascii_bin NOT NULL,
	`revision` int unsigned NOT NULL,
	`employee_id` char(36) character set ascii collate ascii_bin NOT NULL,
	`state` varchar(24) character set ascii collate ascii_bin NOT NULL,
	`version` int unsigned NOT NULL DEFAULT 1,
	CONSTRAINT `payroll_matches_draft_id_revision_employee_id_pk` PRIMARY KEY(`draft_id`,`revision`,`employee_id`)
);
--> statement-breakpoint
CREATE TABLE `payroll_review_events` (
	`draft_id` char(36) character set ascii collate ascii_bin NOT NULL,
	`revision` int unsigned NOT NULL,
	`version` int unsigned NOT NULL DEFAULT 1,
	`actor_id` char(36) character set ascii collate ascii_bin NOT NULL,
	`recorded_at` datetime(3) NOT NULL,
	`action` varchar(32) character set ascii collate ascii_bin NOT NULL,
	`previous` varchar(24) character set ascii collate ascii_bin,
	`state` varchar(24) character set ascii collate ascii_bin NOT NULL,
	`reason` varchar(500) character set utf8mb4 collate utf8mb4_bin,
	CONSTRAINT `payroll_review_events_draft_id_revision_version_pk` PRIMARY KEY(`draft_id`,`revision`,`version`)
);
--> statement-breakpoint
CREATE TABLE `payroll_reviews` (
	`draft_id` char(36) character set ascii collate ascii_bin NOT NULL,
	`revision` int unsigned NOT NULL,
	`maker_id` char(36) character set ascii collate ascii_bin NOT NULL,
	`source_digest` varchar(64) character set ascii collate ascii_bin NOT NULL,
	`policy_revision` int unsigned NOT NULL,
	`due_on` date NOT NULL,
	`planned_on` date NOT NULL,
	`summary` json NOT NULL,
	`state` varchar(24) character set ascii collate ascii_bin NOT NULL,
	`version` int unsigned NOT NULL DEFAULT 1,
	`issuance_id` char(36) character set ascii collate ascii_bin,
	CONSTRAINT `payroll_reviews_draft_id_revision_pk` PRIMARY KEY(`draft_id`,`revision`),
	CONSTRAINT `uq_review_no` UNIQUE(`issuance_id`)
);
--> statement-breakpoint
CREATE TABLE `payroll_slips` (
	`id` char(36) character set ascii collate ascii_bin NOT NULL,
	`draft_id` char(36) character set ascii collate ascii_bin NOT NULL,
	`revision` int unsigned NOT NULL,
	`employee_id` char(36) character set ascii collate ascii_bin NOT NULL,
	`actor_id` char(36) character set ascii collate ascii_bin NOT NULL,
	`recorded_at` datetime(3) NOT NULL,
	`match_version` int unsigned NOT NULL DEFAULT 1,
	`issuance_id` char(36) character set ascii collate ascii_bin NOT NULL,
	`snapshot` json NOT NULL,
	CONSTRAINT `payroll_slips_id` PRIMARY KEY(`id`),
	CONSTRAINT `uq_slip_match` UNIQUE(`draft_id`,`revision`,`employee_id`,`match_version`),
	CONSTRAINT `uq_slip_issue` UNIQUE(`issuance_id`)
);
--> statement-breakpoint
CREATE TABLE `payroll_source_guard` (
	`id` int NOT NULL,
	`version` int unsigned NOT NULL DEFAULT 1,
	CONSTRAINT `payroll_source_guard_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE INDEX `ix_bank_original` ON `payroll_bank_entries` (`original_id`);
--> statement-breakpoint
CREATE INDEX `ix_bank_match` ON `payroll_bank_entries` (`draft_id`,`revision`,`employee_id`,`state`);
--> statement-breakpoint
CREATE INDEX `ix_match_actor` ON `payroll_match_events` (`actor_id`,`recorded_at`);
--> statement-breakpoint
CREATE INDEX `ix_match_bank` ON `payroll_match_events` (`bank_entry_id`,`recorded_at`);
--> statement-breakpoint
CREATE INDEX `ix_match_state` ON `payroll_matches` (`draft_id`,`revision`,`state`,`employee_id`);
--> statement-breakpoint
CREATE INDEX `ix_review_actor` ON `payroll_review_events` (`actor_id`,`recorded_at`);
--> statement-breakpoint
CREATE INDEX `ix_review_maker` ON `payroll_reviews` (`maker_id`);
--> statement-breakpoint
CREATE INDEX `ix_review_policy` ON `payroll_reviews` (`policy_revision`);
--> statement-breakpoint
CREATE INDEX `ix_review_state` ON `payroll_reviews` (`state`,`draft_id`,`revision`);
--> statement-breakpoint
CREATE INDEX `ix_slip_actor` ON `payroll_slips` (`actor_id`,`recorded_at`);
--> statement-breakpoint
CREATE INDEX `ix_slip_employee` ON `payroll_slips` (`employee_id`,`recorded_at`);
--> statement-breakpoint
ALTER TABLE `payroll_bank_entries` ADD CONSTRAINT `fk_bank_original` FOREIGN KEY (`original_id`) REFERENCES `payroll_bank_entries`(`id`) ON DELETE restrict ON UPDATE restrict;
--> statement-breakpoint
ALTER TABLE `payroll_bank_entries` ADD CONSTRAINT `fk_bank_match` FOREIGN KEY (`draft_id`,`revision`,`employee_id`) REFERENCES `payroll_matches`(`draft_id`,`revision`,`employee_id`) ON DELETE restrict ON UPDATE restrict;
--> statement-breakpoint
ALTER TABLE `payroll_match_events` ADD CONSTRAINT `payroll_match_events_bank_entry_id_payroll_bank_entries_id_fk` FOREIGN KEY (`bank_entry_id`) REFERENCES `payroll_bank_entries`(`id`) ON DELETE restrict ON UPDATE restrict;
--> statement-breakpoint
ALTER TABLE `payroll_match_events` ADD CONSTRAINT `payroll_match_events_actor_id_users_id_fk` FOREIGN KEY (`actor_id`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE restrict;
--> statement-breakpoint
ALTER TABLE `payroll_match_events` ADD CONSTRAINT `fk_event_match` FOREIGN KEY (`draft_id`,`revision`,`employee_id`) REFERENCES `payroll_matches`(`draft_id`,`revision`,`employee_id`) ON DELETE restrict ON UPDATE restrict;
--> statement-breakpoint
ALTER TABLE `payroll_matches` ADD CONSTRAINT `fk_match_review` FOREIGN KEY (`draft_id`,`revision`) REFERENCES `payroll_reviews`(`draft_id`,`revision`) ON DELETE restrict ON UPDATE restrict;
--> statement-breakpoint
ALTER TABLE `payroll_matches` ADD CONSTRAINT `fk_match_line` FOREIGN KEY (`draft_id`,`revision`,`employee_id`) REFERENCES `payroll_draft_lines`(`draft_id`,`revision`,`employee_id`) ON DELETE restrict ON UPDATE restrict;
--> statement-breakpoint
ALTER TABLE `payroll_review_events` ADD CONSTRAINT `payroll_review_events_actor_id_users_id_fk` FOREIGN KEY (`actor_id`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE restrict;
--> statement-breakpoint
ALTER TABLE `payroll_review_events` ADD CONSTRAINT `fk_review_event` FOREIGN KEY (`draft_id`,`revision`) REFERENCES `payroll_reviews`(`draft_id`,`revision`) ON DELETE restrict ON UPDATE restrict;
--> statement-breakpoint
ALTER TABLE `payroll_reviews` ADD CONSTRAINT `payroll_reviews_maker_id_users_id_fk` FOREIGN KEY (`maker_id`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE restrict;
--> statement-breakpoint
ALTER TABLE `payroll_reviews` ADD CONSTRAINT `payroll_reviews_policy_revision_payroll_policies_revision_fk` FOREIGN KEY (`policy_revision`) REFERENCES `payroll_policies`(`revision`) ON DELETE restrict ON UPDATE restrict;
--> statement-breakpoint
ALTER TABLE `payroll_reviews` ADD CONSTRAINT `payroll_reviews_issuance_id_numbering_issuances_id_fk` FOREIGN KEY (`issuance_id`) REFERENCES `numbering_issuances`(`id`) ON DELETE restrict ON UPDATE restrict;
--> statement-breakpoint
ALTER TABLE `payroll_reviews` ADD CONSTRAINT `fk_review_run` FOREIGN KEY (`draft_id`) REFERENCES `payroll_drafts`(`id`) ON DELETE restrict ON UPDATE restrict;
--> statement-breakpoint
ALTER TABLE `payroll_slips` ADD CONSTRAINT `payroll_slips_actor_id_users_id_fk` FOREIGN KEY (`actor_id`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE restrict;
--> statement-breakpoint
ALTER TABLE `payroll_slips` ADD CONSTRAINT `payroll_slips_issuance_id_numbering_issuances_id_fk` FOREIGN KEY (`issuance_id`) REFERENCES `numbering_issuances`(`id`) ON DELETE restrict ON UPDATE restrict;
--> statement-breakpoint
ALTER TABLE `payroll_slips` ADD CONSTRAINT `fk_slip_match` FOREIGN KEY (`draft_id`,`revision`,`employee_id`) REFERENCES `payroll_matches`(`draft_id`,`revision`,`employee_id`) ON DELETE restrict ON UPDATE restrict;
--> statement-breakpoint
INSERT INTO payroll_source_guard (id,version) VALUES (1,1);
--> statement-breakpoint
INSERT INTO permissions (code) VALUES ('payroll.submit'),('payroll.review'),('payroll.return'),('payroll.approve'),('payroll.withdraw'),('payroll.prove'),('payroll.reverse'),('payroll.reconcile'),('payroll.slips.read'),('payroll.slips.print'),('payroll.slips.download');
