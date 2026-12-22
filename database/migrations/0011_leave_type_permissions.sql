INSERT INTO permissions (code) VALUES ('leave.types.read'), ('leave.types.create'), ('leave.types.update');
--> statement-breakpoint
INSERT INTO user_permission_overrides (user_id, permission_code, effect, updated_at)
SELECT old_rule.user_id, p.code, 'deny', old_rule.updated_at
FROM user_permission_overrides old_rule CROSS JOIN permissions p
WHERE old_rule.permission_code = 'settings.manage' AND old_rule.effect = 'deny'
AND p.code IN ('leave.types.read', 'leave.types.create', 'leave.types.update');
--> statement-breakpoint
INSERT INTO role_permissions (role_id, permission_code)
SELECT r.id, p.code FROM roles r CROSS JOIN permissions p
WHERE r.code IN ('system_admin', 'hr')
AND p.code IN ('leave.types.read', 'leave.types.create', 'leave.types.update');