-- Keep at most one outstanding recovery link per account.
CREATE INDEX podium_auth_verifications_recovery_user_idx
ON podium_auth_verifications(value) WHERE identifier GLOB 'podium-reset:*';

CREATE TRIGGER podium_auth_replace_recovery_link
AFTER INSERT ON podium_auth_verifications
WHEN NEW.identifier GLOB 'podium-reset:*'
BEGIN
  DELETE FROM podium_auth_verifications
  WHERE value = NEW.value AND identifier GLOB 'podium-reset:*' AND id <> NEW.id;
END;

-- Clear outstanding links and sessions in the same D1 write as a credential change.
CREATE TRIGGER podium_auth_clear_recovery_on_password_change
AFTER UPDATE OF password ON podium_auth_accounts
WHEN NEW.providerId = 'credential' AND NEW.password IS NOT OLD.password
BEGIN
  DELETE FROM podium_auth_verifications
  WHERE value = NEW.userId AND identifier GLOB 'podium-reset:*';
  DELETE FROM podium_auth_sessions WHERE userId = NEW.userId;
END;

INSERT INTO podium_schema_migrations(version) VALUES ('0007_password_recovery');
