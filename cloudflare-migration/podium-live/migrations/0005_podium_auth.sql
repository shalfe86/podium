-- Better Auth 1.7.28 schema for Podium's D1 authentication.
create table "podium_auth_users" ("id" text not null primary key, "name" text not null, "email" text not null unique, "emailVerified" integer not null, "image" text, "createdAt" date not null, "updatedAt" date not null);

create table "podium_auth_sessions" ("id" text not null primary key, "expiresAt" date not null, "token" text not null unique, "createdAt" date not null, "updatedAt" date not null, "ipAddress" text, "userAgent" text, "userId" text not null references "podium_auth_users" ("id") on delete cascade);

create table "podium_auth_accounts" ("id" text not null primary key, "accountId" text not null, "providerId" text not null, "userId" text not null references "podium_auth_users" ("id") on delete cascade, "accessToken" text, "refreshToken" text, "idToken" text, "accessTokenExpiresAt" date, "refreshTokenExpiresAt" date, "scope" text, "password" text, "createdAt" date not null, "updatedAt" date not null);

create table "podium_auth_verifications" ("id" text not null primary key, "identifier" text not null, "value" text not null, "expiresAt" date not null, "createdAt" date not null, "updatedAt" date not null);

create table "podium_auth_rate_limits" ("id" text not null primary key, "key" text not null unique, "count" integer not null, "lastRequest" bigint not null);

create index "podium_auth_sessions_userId_idx" on "podium_auth_sessions" ("userId");

create index "podium_auth_accounts_userId_idx" on "podium_auth_accounts" ("userId");

create index "podium_auth_verifications_identifier_idx" on "podium_auth_verifications" ("identifier");
CREATE UNIQUE INDEX podium_auth_accounts_provider_account_unique ON podium_auth_accounts("providerId", "accountId");
INSERT INTO podium_schema_migrations(version) VALUES ('0005_podium_auth');
