CREATE TABLE `annual_agreements` (
	`employee_id` char(36) character set ascii collate ascii_bin NOT NULL,
	`revision` int unsigned NOT NULL,
	`effective_on` date NOT NULL,
	`days` int unsigned NOT NULL,
	`previous_days` decimal(12,2) NOT NULL,
	`rule_revision` int unsigned NOT NULL,
	`required` boolean NOT NULL,
	`consent_date` date,
	`consent_reference` varchar(160) character set utf8mb4 collate utf8mb4_bin,
	`actor_id` char(36) character set ascii collate ascii_bin NOT NULL,
	`recorded_at` datetime(3) NOT NULL,
	CONSTRAINT `annual_agreements_employee_id_revision_pk` PRIMARY KEY(`employee_id`,`revision`)
);
--> statement-breakpoint
CREATE TABLE `annual_entries` (
	`id` char(36) character set ascii collate ascii_bin NOT NULL,
	`employee_id` char(36) character set ascii collate ascii_bin NOT NULL,
	`effective_on` date NOT NULL,
	`kind` varchar(20) character set ascii collate ascii_bin NOT NULL,
	`source_key` varchar(80) character set ascii collate ascii_bin NOT NULL,
	`part` int unsigned NOT NULL,
	`numerator` varchar(96) character set ascii collate ascii_bin NOT NULL,
	`denominator` varchar(96) character set ascii collate ascii_bin NOT NULL,
	`details` json NOT NULL,
	`reversal_of` char(36) character set ascii collate ascii_bin,
	`actor_id` char(36) character set ascii collate ascii_bin NOT NULL,
	`recorded_at` datetime(3) NOT NULL,
	CONSTRAINT `annual_entries_id_pk` PRIMARY KEY(`id`),
	CONSTRAINT `uq_annual_source` UNIQUE(`employee_id`,`kind`,`source_key`,`part`),
	CONSTRAINT `uq_annual_reversal` UNIQUE(`reversal_of`)
);
--> statement-breakpoint
CREATE TABLE `annual_consent_rules` (
	`revision` int unsigned NOT NULL,
	`required` boolean NOT NULL,
	`actor_id` char(36) character set ascii collate ascii_bin NOT NULL,
	`recorded_at` datetime(3) NOT NULL,
	CONSTRAINT `annual_consent_rules_revision_pk` PRIMARY KEY(`revision`)
);
--> statement-breakpoint
CREATE INDEX `ix_agreement_effective` ON `annual_agreements` (`employee_id`,`effective_on`,`revision`);
--> statement-breakpoint
CREATE INDEX `ix_agreement_actor` ON `annual_agreements` (`actor_id`);
--> statement-breakpoint
CREATE INDEX `ix_annual_statement` ON `annual_entries` (`employee_id`,`effective_on`,`id`);
--> statement-breakpoint
CREATE INDEX `ix_annual_actor` ON `annual_entries` (`actor_id`);
--> statement-breakpoint
CREATE INDEX `ix_consent_actor` ON `annual_consent_rules` (`actor_id`);
--> statement-breakpoint
ALTER TABLE `annual_agreements` ADD CONSTRAINT `annual_agreements_employee_id_employees_id_fk` FOREIGN KEY (`employee_id`) REFERENCES `employees`(`id`) ON DELETE restrict ON UPDATE restrict;
--> statement-breakpoint
ALTER TABLE `annual_agreements` ADD CONSTRAINT `annual_agreements_actor_id_users_id_fk` FOREIGN KEY (`actor_id`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE restrict;
--> statement-breakpoint
ALTER TABLE `annual_entries` ADD CONSTRAINT `annual_entries_employee_id_employees_id_fk` FOREIGN KEY (`employee_id`) REFERENCES `employees`(`id`) ON DELETE restrict ON UPDATE restrict;
--> statement-breakpoint
ALTER TABLE `annual_entries` ADD CONSTRAINT `annual_entries_actor_id_users_id_fk` FOREIGN KEY (`actor_id`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE restrict;
--> statement-breakpoint
ALTER TABLE `annual_entries` ADD CONSTRAINT `fk_annual_reversal` FOREIGN KEY (`reversal_of`) REFERENCES `annual_entries`(`id`) ON DELETE restrict ON UPDATE restrict;
--> statement-breakpoint
ALTER TABLE `annual_consent_rules` ADD CONSTRAINT `annual_consent_rules_actor_id_users_id_fk` FOREIGN KEY (`actor_id`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE restrict;
--> statement-breakpoint
INSERT INTO permissions (code) VALUES ('leave.balance.read'), ('leave.entitlement.update'), ('leave.entitlement.configure');
--> statement-breakpoint
INSERT INTO role_permissions (role_id, permission_code) SELECT r.id, p.code FROM roles r CROSS JOIN permissions p WHERE (r.code IN ('system_admin','hr') AND p.code IN ('leave.balance.read','leave.entitlement.update')) OR (r.code='system_admin' AND p.code='leave.entitlement.configure');
