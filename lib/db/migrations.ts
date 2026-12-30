/**
 * Ordered schema migrations. Append new entries; never edit or reorder one
 * that has shipped. Each runs once, inside a transaction.
 */
export type Migration = { id: number; name: string; sql: string };

export const MIGRATIONS: Migration[] = [
  {
    id: 1,
    name: "users",
    sql: `
      CREATE TABLE users (
        sub          text PRIMARY KEY,
        email        text,
        created_at   timestamptz NOT NULL DEFAULT now(),
        last_seen_at timestamptz NOT NULL DEFAULT now()
      );
    `,
  },
  {
    id: 2,
    name: "sessions and google tokens",
    sql: `
      CREATE TABLE sessions (
        id_hash      text PRIMARY KEY,
        sub          text NOT NULL REFERENCES users(sub) ON DELETE CASCADE,
        user_agent   text,
        created_at   timestamptz NOT NULL DEFAULT now(),
        last_seen_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX sessions_sub_idx ON sessions (sub);

      CREATE TABLE google_tokens (
        sub                  text PRIMARY KEY REFERENCES users(sub) ON DELETE CASCADE,
        refresh_token_sealed text NOT NULL,
        access_token_sealed  text,
        access_expires_at    timestamptz,
        scopes               text NOT NULL DEFAULT '',
        created_at           timestamptz NOT NULL DEFAULT now(),
        last_used_at         timestamptz NOT NULL DEFAULT now()
      );
    `,
  },
  {
    id: 3,
    name: "append-only audit events",
    sql: `
      CREATE TABLE audit_events (
        id                 bigserial PRIMARY KEY,
        at                 timestamptz NOT NULL DEFAULT now(),
        request_id         text,
        actor_sub          text,
        actor_key          text NOT NULL DEFAULT 'ui',
        client             text NOT NULL DEFAULT 'ui' CHECK (client IN ('ui', 'api', 'mcp')),
        event              text NOT NULL,
        file_id            text,
        base_revision_id   text,
        result_revision_id text,
        op_count           integer,
        op_kinds           text[],
        outcome            text NOT NULL CHECK (outcome IN ('ok', 'denied', 'error')),
        status             integer,
        error_code         text,
        idempotency_key    text,
        ip_hash            text
      );
      CREATE INDEX audit_events_actor_idx ON audit_events (actor_sub, at DESC);
      CREATE INDEX audit_events_file_idx ON audit_events (file_id, at DESC);

      -- History cannot be changed by the app. Retention deletes set
      -- pagefirst.audit_maintenance = 'on' for their own transaction only.
      CREATE FUNCTION audit_events_append_only() RETURNS trigger LANGUAGE plpgsql AS $fn$
      BEGIN
        IF TG_OP = 'DELETE' AND current_setting('pagefirst.audit_maintenance', true) = 'on' THEN
          RETURN OLD;
        END IF;
        RAISE EXCEPTION 'audit_events is append-only';
      END;
      $fn$;
      CREATE TRIGGER audit_events_no_update_delete
        BEFORE UPDATE OR DELETE ON audit_events
        FOR EACH ROW EXECUTE FUNCTION audit_events_append_only();
      CREATE TRIGGER audit_events_no_truncate
        BEFORE TRUNCATE ON audit_events
        FOR EACH STATEMENT EXECUTE FUNCTION audit_events_append_only();
    `,
  },
  {
    id: 4,
    name: "shared rate limits, previews and media",
    sql: `
      -- Counters are disposable, so skip the write-ahead log.
      CREATE UNLOGGED TABLE rate_limits (
        key          text NOT NULL,
        window_start bigint NOT NULL,
        count        integer NOT NULL,
        PRIMARY KEY (key, window_start)
      );

      CREATE TABLE previews (
        file_id     text PRIMARY KEY,
        revision_id text,
        html        text NOT NULL,
        -- Per-page CSP for the theme engine (#54); null means the default policy.
        csp         text,
        updated_at  timestamptz NOT NULL DEFAULT now()
      );

      CREATE TABLE media (
        id         text PRIMARY KEY,
        owner_key  text NOT NULL,
        mime       text NOT NULL,
        bytes      bytea NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX media_owner_idx ON media (owner_key, created_at);
    `,
  },
  {
    id: 5,
    name: "sites and site theme config",
    sql: `
      -- Minimal site identity (#56). #94 adds hostname and publish target columns.
      CREATE TABLE sites (
        id         text PRIMARY KEY,
        owner_sub  text NOT NULL REFERENCES users(sub) ON DELETE CASCADE,
        created_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX sites_owner_idx ON sites (owner_sub, created_at);

      -- Immutable theme package snapshots, addressed by integrity hash, so a
      -- site's lock keeps rendering with the same bytes after an app deploy.
      CREATE TABLE theme_packages (
        integrity  text PRIMARY KEY,
        name       text NOT NULL,
        version    text NOT NULL,
        package    jsonb NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now()
      );

      -- Presentation lives in the app, never in the Doc (#56).
      CREATE TABLE site_themes (
        site_id            text PRIMARY KEY REFERENCES sites(id) ON DELETE CASCADE,
        theme_name         text NOT NULL,
        version_range      text NOT NULL,
        tokens             jsonb NOT NULL DEFAULT '{}',
        settings           jsonb NOT NULL DEFAULT '{}',
        custom_css         text NOT NULL DEFAULT '',
        template_overrides jsonb NOT NULL DEFAULT '{}',
        locks              jsonb NOT NULL DEFAULT '[]',
        locked_version     text NOT NULL,
        locked_integrity   text NOT NULL REFERENCES theme_packages(integrity),
        updated_at         timestamptz NOT NULL DEFAULT now()
      );

      CREATE TABLE page_presentation (
        site_id        text NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
        file_id        text NOT NULL,
        template       text NOT NULL DEFAULT 'page',
        section_styles jsonb NOT NULL DEFAULT '{}',
        updated_at     timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (site_id, file_id)
      );
    `,
  },
  {
    id: 6,
    name: "site hostnames and publish audit",
    sql: `
      -- Each site's label under PUBLISH_DOMAIN (#94), assigned on first public publish.
      ALTER TABLE sites ADD COLUMN subdomain text UNIQUE;
      ALTER TABLE audit_events ADD COLUMN site_id text, ADD COLUMN page_path text;
    `,
  },
  {
    id: 7,
    name: "image renditions per site",
    sql: `
      -- Image renditions already uploaded to a site (#61), keyed by a hash of the
      -- source bytes, so republishing an unchanged image encodes and uploads nothing.
      CREATE TABLE image_renditions (
        site_id     text NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
        source_hash text NOT NULL,
        width       integer NOT NULL CHECK (width > 0),
        height      integer NOT NULL CHECK (height > 0),
        widths      integer[] NOT NULL,
        created_at  timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (site_id, source_hash)
      );
    `,
  },
  {
    id: 8,
    name: "files already on each site",
    sql: `
      -- What each site's bucket folder holds (#63), so republishing an unchanged
      -- page or asset uploads nothing. key is the path inside the site's folder,
      -- or host:<hostname> for the hostname record.
      CREATE TABLE site_files (
        site_id    text NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
        key        text NOT NULL,
        sha256     text NOT NULL,
        updated_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (site_id, key)
      );
    `,
  },
  {
    id: 9,
    name: "theme registry versions",
    sql: `
      -- Published theme versions (#64). A version is immutable once written:
      -- only its yank time and advisory can change, and it is never deleted.
      CREATE TABLE theme_versions (
        name              text NOT NULL,
        version           text NOT NULL,
        integrity         text NOT NULL UNIQUE,
        archive           bytea NOT NULL,
        manifest          jsonb NOT NULL,
        budgets           jsonb NOT NULL,
        scores            jsonb,
        provenance        jsonb NOT NULL,
        countersignature  text NOT NULL,
        published_at      timestamptz NOT NULL DEFAULT now(),
        yanked_at         timestamptz,
        advisory          text,
        PRIMARY KEY (name, version)
      );

      CREATE FUNCTION theme_versions_immutable() RETURNS trigger LANGUAGE plpgsql AS $fn$
      BEGIN
        IF TG_OP = 'UPDATE'
          AND NEW.name = OLD.name AND NEW.version = OLD.version AND NEW.integrity = OLD.integrity
          AND NEW.archive = OLD.archive AND NEW.manifest = OLD.manifest AND NEW.budgets = OLD.budgets
          AND NEW.scores IS NOT DISTINCT FROM OLD.scores AND NEW.provenance = OLD.provenance
          AND NEW.countersignature = OLD.countersignature AND NEW.published_at = OLD.published_at THEN
          RETURN NEW;
        END IF;
        RAISE EXCEPTION 'theme versions are immutable; only yanked_at and advisory can change';
      END;
      $fn$;
      CREATE TRIGGER theme_versions_no_rewrite
        BEFORE UPDATE OR DELETE ON theme_versions
        FOR EACH ROW EXECUTE FUNCTION theme_versions_immutable();
      CREATE TRIGGER theme_versions_no_truncate
        BEFORE TRUNCATE ON theme_versions
        FOR EACH STATEMENT EXECUTE FUNCTION theme_versions_immutable();

      -- A lock now points at a registry version (sha512-) or, for bundled
      -- themes and older locks, a package snapshot (sha256-).
      ALTER TABLE site_themes DROP CONSTRAINT site_themes_locked_integrity_fkey;
    `,
  },
  {
    id: 10,
    name: "site pages and theme change previews",
    sql: `
      -- Each page a site has published (#66): what a theme change previews and
      -- what applying it republishes.
      CREATE TABLE site_pages (
        site_id      text NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
        file_id      text NOT NULL,
        path         text NOT NULL,
        revision_id  text,
        published_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (site_id, file_id)
      );
      CREATE INDEX site_pages_recent_idx ON site_pages (site_id, published_at DESC);

      -- A dry run of a theme change: the change, the lock it was measured
      -- against, and the report. Applying checks the site has not moved on.
      CREATE TABLE theme_change_previews (
        id          text PRIMARY KEY,
        site_id     text NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
        change      jsonb NOT NULL,
        from_config jsonb NOT NULL,
        to_config   jsonb NOT NULL,
        report      jsonb NOT NULL,
        status      text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'applied', 'discarded')),
        created_at  timestamptz NOT NULL DEFAULT now(),
        resolved_at timestamptz
      );
      CREATE INDEX theme_change_previews_site_idx ON theme_change_previews (site_id, created_at DESC);
    `,
  },
  {
    id: 11,
    name: "api keys",
    sql: `
      -- Scoped credentials for scripts and agents (#36). The key itself is never
      -- stored, only a keyed hash, so a database leak cannot be replayed.
      CREATE TABLE api_keys (
        id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        sub          text NOT NULL REFERENCES users(sub) ON DELETE CASCADE,
        name         text NOT NULL,
        key_prefix   text NOT NULL,
        key_hash     text NOT NULL UNIQUE,
        scopes       text[] NOT NULL,
        site_folders text[],
        expires_at   timestamptz NOT NULL,
        created_at   timestamptz NOT NULL DEFAULT now(),
        last_used_at timestamptz,
        revoked_at   timestamptz
      );
      CREATE INDEX api_keys_sub_idx ON api_keys (sub, created_at DESC);
    `,
  },
  {
    id: 12,
    name: "oauth 2.1 server for MCP clients",
    sql: `
      -- Pagefirst as an OAuth authorization server (#36, ADR 0003). Secrets are
      -- stored only as a keyed hash. Clients are public (PKCE, no client secret).
      CREATE TABLE oauth_clients (
        client_id     text PRIMARY KEY,
        name          text NOT NULL,
        redirect_uris text[] NOT NULL,
        created_at    timestamptz NOT NULL DEFAULT now()
      );

      CREATE TABLE oauth_codes (
        code_hash      text PRIMARY KEY,
        client_id      text NOT NULL REFERENCES oauth_clients(client_id) ON DELETE CASCADE,
        sub            text NOT NULL REFERENCES users(sub) ON DELETE CASCADE,
        scopes         text[] NOT NULL,
        code_challenge text NOT NULL,
        redirect_uri   text NOT NULL,
        expires_at     timestamptz NOT NULL,
        used_at        timestamptz
      );

      CREATE TABLE oauth_tokens (
        token_hash text PRIMARY KEY,
        kind       text NOT NULL CHECK (kind IN ('access', 'refresh')),
        family_id  uuid NOT NULL,
        client_id  text NOT NULL REFERENCES oauth_clients(client_id) ON DELETE CASCADE,
        sub        text NOT NULL REFERENCES users(sub) ON DELETE CASCADE,
        scopes     text[] NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        expires_at timestamptz NOT NULL,
        used_at    timestamptz,
        revoked_at timestamptz
      );
      CREATE INDEX oauth_tokens_family_idx ON oauth_tokens (family_id);
      CREATE INDEX oauth_tokens_sub_idx ON oauth_tokens (sub);
    `,
  },
  {
    id: 13,
    name: "organizations, members, roles and plans",
    sql: `
      -- The tenant boundary for the hosted service (#45). Every site belongs to
      -- one organization, and an organization carries the plan that gates paid
      -- features (#65). Existing sites move into a personal organization.
      CREATE TABLE organizations (
        id         text PRIMARY KEY,
        name       text NOT NULL,
        plan       text NOT NULL DEFAULT 'free' CHECK (plan IN ('free', 'pro', 'team', 'enterprise')),
        created_at timestamptz NOT NULL DEFAULT now()
      );

      CREATE TABLE org_members (
        org_id     text NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        sub        text NOT NULL REFERENCES users(sub) ON DELETE CASCADE,
        role       text NOT NULL CHECK (role IN ('owner', 'admin', 'editor', 'viewer')),
        created_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (org_id, sub)
      );
      CREATE INDEX org_members_sub_idx ON org_members (sub);

      ALTER TABLE sites ADD COLUMN org_id text REFERENCES organizations(id) ON DELETE CASCADE;

      -- One personal organization per existing site owner.
      INSERT INTO organizations (id, name)
        SELECT 'org_' || md5(owner_sub), 'Personal' FROM (SELECT DISTINCT owner_sub FROM sites) o;
      INSERT INTO org_members (org_id, sub, role)
        SELECT 'org_' || md5(owner_sub), owner_sub, 'owner' FROM (SELECT DISTINCT owner_sub FROM sites) o;
      UPDATE sites SET org_id = 'org_' || md5(owner_sub);
      ALTER TABLE sites ALTER COLUMN org_id SET NOT NULL;
      CREATE INDEX sites_org_idx ON sites (org_id);
    `,
  },
  {
    id: 14,
    name: "idempotency keys",
    sql: `
      -- (credential, key) -> what the first request did, kept 24 hours (#38).
      CREATE TABLE idempotency_keys (
        credential_id   text NOT NULL,
        key             text NOT NULL,
        request_hash    text NOT NULL,
        state           text NOT NULL CHECK (state IN ('in_progress', 'done')),
        response_status integer,
        response_body   text,
        created_at      timestamptz NOT NULL DEFAULT now(),
        expires_at      timestamptz NOT NULL DEFAULT now() + interval '24 hours',
        PRIMARY KEY (credential_id, key)
      );
      CREATE INDEX idempotency_keys_expires_idx ON idempotency_keys (expires_at);
    `,
  },
  {
    id: 15,
    name: "content audit decisions",
    sql: `
      -- Append-only history of what a person decided about a flagged page (#50).
      CREATE TABLE content_audit_decisions (
        id          bigserial PRIMARY KEY,
        file_id     text NOT NULL,
        actor_sub   text,
        finding     text NOT NULL CHECK (finding IN ('stale', 'expired', 'thin', 'duplicate')),
        decision    text NOT NULL CHECK (decision IN ('keep', 'update', 'merge', 'rewrite', 'noindex', 'remove')),
        note        text NOT NULL DEFAULT '',
        revision_id text,
        created_at  timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX content_audit_decisions_file_idx ON content_audit_decisions (file_id, created_at DESC);
    `,
  },
  {
    id: 16,
    name: "billing: stripe subscriptions per organization",
    sql: `
      -- One Stripe customer and at most one live subscription per organization (#47).
      CREATE TABLE org_billing (
        org_id                 text PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
        stripe_customer_id     text NOT NULL UNIQUE,
        stripe_subscription_id text UNIQUE,
        status                 text,
        plan                   text CHECK (plan IN ('pro', 'team')),
        billing_interval       text CHECK (billing_interval IN ('month', 'year')),
        seats                  integer,
        current_period_end     timestamptz,
        updated_at             timestamptz NOT NULL DEFAULT now()
      );

      -- Stripe retries webhooks; each event id is handled once.
      CREATE TABLE stripe_events (
        id          text PRIMARY KEY,
        type        text NOT NULL,
        received_at timestamptz NOT NULL DEFAULT now()
      );
    `,
  },
  {
    id: 17,
    name: "google workspace domain lock and pending memberships",
    sql: `
      -- The Google Workspace domain (hd claim) of the account, recorded at sign-in (#49).
      ALTER TABLE users ADD COLUMN hd text;

      -- When set, only accounts whose hd equals it can use the organization.
      ALTER TABLE organizations ADD COLUMN enforced_domain text;

      -- Membership granted before the person has signed in (an invite or a SCIM
      -- provisioning), claimed when a verified Google email matches.
      CREATE TABLE org_pending_members (
        org_id     text NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        email      text NOT NULL CHECK (email = lower(email)),
        role       text NOT NULL CHECK (role IN ('owner', 'admin', 'editor', 'viewer')),
        source     text NOT NULL DEFAULT 'invite',
        created_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (org_id, email)
      );
      CREATE INDEX org_pending_members_email_idx ON org_pending_members (email);
    `,
  },
  {
    id: 18,
    name: "scim tokens and provisioned users",
    sql: `
      -- Per-organization bearer tokens for an identity provider's SCIM client (#49).
      CREATE TABLE scim_tokens (
        id           text PRIMARY KEY,
        org_id       text NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        label        text NOT NULL,
        token_prefix text NOT NULL,
        token_hash   text NOT NULL UNIQUE,
        created_by   text REFERENCES users(sub) ON DELETE SET NULL,
        created_at   timestamptz NOT NULL DEFAULT now(),
        last_used_at timestamptz,
        revoked_at   timestamptz
      );
      CREATE INDEX scim_tokens_org_idx ON scim_tokens (org_id);

      -- What the identity provider has told us about each person. Membership itself
      -- lives in org_members (or org_pending_members until the person signs in).
      CREATE TABLE scim_users (
        id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        org_id       text NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        user_name    text NOT NULL CHECK (user_name = lower(user_name)),
        external_id  text,
        display_name text,
        given_name   text,
        family_name  text,
        active       boolean NOT NULL DEFAULT true,
        role         text NOT NULL CHECK (role IN ('owner', 'admin', 'editor', 'viewer')),
        sub          text REFERENCES users(sub) ON DELETE SET NULL,
        created_at   timestamptz NOT NULL DEFAULT now(),
        updated_at   timestamptz NOT NULL DEFAULT now(),
        UNIQUE (org_id, user_name)
      );
      CREATE INDEX scim_users_org_role_idx ON scim_users (org_id, role);
    `,
  },
  {
    id: 20,
    name: "bulk jobs",
    sql: `
      -- Background jobs run as a credential's owner (#40). Progress lives here, so
      -- a job survives a process restart and resumes where it stopped.
      CREATE TABLE jobs (
        id               text PRIMARY KEY,
        credential_id    text NOT NULL,
        sub              text NOT NULL,
        scopes           text[] NOT NULL,
        site_folders     text[],
        kind             text NOT NULL CHECK (kind IN ('commit', 'publish', 'import', 'import_and_publish')),
        status           text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'done', 'cancelled')),
        dry_run          boolean NOT NULL DEFAULT false,
        policy           jsonb NOT NULL DEFAULT '{}',
        cancel_requested boolean NOT NULL DEFAULT false,
        created_at       timestamptz NOT NULL DEFAULT now(),
        started_at       timestamptz,
        finished_at      timestamptz
      );
      CREATE INDEX jobs_credential_idx ON jobs (credential_id, created_at DESC);

      CREATE TABLE job_items (
        job_id      text NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
        idx         integer NOT NULL,
        file_id     text NOT NULL,
        params      jsonb NOT NULL DEFAULT '{}',
        status      text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'running', 'ok', 'skipped', 'conflict', 'error', 'cancelled')),
        code        text,
        message     text,
        result      jsonb,
        attempts    integer NOT NULL DEFAULT 0,
        started_at  timestamptz,
        finished_at timestamptz,
        PRIMARY KEY (job_id, idx)
      );
      CREATE INDEX job_items_pending_idx ON job_items (job_id, status, idx);
    `,
  },
  {
    id: 21,
    name: "render keys",
    sql: `
      -- hash(revision + theme integrity + site config) of what a page was last
      -- published with (#67): an unchanged key is not rendered or uploaded again.
      ALTER TABLE site_pages ADD COLUMN render_key text;
    `,
  },
  {
    id: 22,
    name: "job webhooks",
    sql: `
      -- Completion webhook for a bulk job (#40). The secret is sealed; a job
      -- queues its delivery when it settles, and attempts back off from there.
      ALTER TABLE jobs
        ADD COLUMN webhook_url text,
        ADD COLUMN webhook_secret text,
        ADD COLUMN webhook_state text NOT NULL DEFAULT 'none' CHECK (webhook_state IN ('none', 'pending', 'sent', 'failed')),
        ADD COLUMN webhook_attempts integer NOT NULL DEFAULT 0,
        ADD COLUMN webhook_next_at timestamptz;
      CREATE INDEX jobs_webhook_due_idx ON jobs (webhook_next_at) WHERE webhook_state = 'pending';
    `,
  },
  {
    id: 24,
    name: "page snapshots",
    sql: `
      -- The parsed page at each commit, public publish and import (#29, ADR 0006).
      -- An import diffs the Doc against the newest of these. Retention keeps the
      -- newest 20 per Doc and always the newest published one.
      CREATE TABLE page_snapshots (
        id bigserial PRIMARY KEY,
        file_id text NOT NULL,
        revision_id text NOT NULL,
        source text NOT NULL CHECK (source IN ('commit', 'publish', 'import')),
        actor_sub text,
        content_hash text NOT NULL,
        doc_modified_time timestamptz,
        modified_by text,
        page jsonb NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        UNIQUE (file_id, revision_id, source)
      );
      CREATE INDEX page_snapshots_file_idx ON page_snapshots (file_id, id DESC);
      CREATE INDEX page_snapshots_published_idx ON page_snapshots (file_id, id DESC) WHERE source = 'publish';
    `,
  },
  {
    id: 25,
    name: "job site",
    sql: `
      -- The organization site a job publishes to, when the caller chose one (#45).
      ALTER TABLE jobs ADD COLUMN site_id text;
    `,
  },
  {
    id: 26,
    name: "page imports",
    sql: `
      -- One row per import of Doc changes (#34, ADR 0006), dry runs included. The
      -- import id links the Doc revision, the snapshot, the audit entry and a later publish.
      CREATE TABLE page_imports (
        id text PRIMARY KEY,
        file_id text NOT NULL,
        actor_sub text,
        policy text NOT NULL,
        dry_run boolean NOT NULL,
        from_revision_id text,
        to_revision_id text NOT NULL,
        change_count integer NOT NULL,
        conflict_count integer NOT NULL,
        adopted integer NOT NULL DEFAULT 0,
        suggestions integer NOT NULL DEFAULT 0,
        doc_author text,
        doc_modified_time timestamptz,
        created_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX page_imports_file_idx ON page_imports (file_id, created_at DESC);
      ALTER TABLE page_snapshots ADD COLUMN import_id text;
      ALTER TABLE audit_events
        ADD COLUMN import_id text,
        ADD COLUMN doc_author text,
        ADD COLUMN change_count integer,
        ADD COLUMN job_id text;
    `,
  },
  {
    id: 27,
    name: "field speed report",
    sql: `
      -- Opt-in field speed beacon (#70): off by default, so a site ships no script until its owner turns it on.
      ALTER TABLE sites ADD COLUMN speed_report boolean NOT NULL DEFAULT false;
      -- One row per metric per visit: a site, a path, a number. No identifier, no IP, no user agent.
      CREATE TABLE vitals_samples (
        id bigserial PRIMARY KEY,
        site_id text NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
        path text NOT NULL,
        metric text NOT NULL CHECK (metric IN ('lcp', 'cls', 'inp')),
        value real NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX vitals_samples_site_idx ON vitals_samples (site_id, created_at DESC);
    `,
  },
  {
    id: 28,
    name: "organization theme policy",
    sql: `
      -- One organization's theme governance (#69): brand tokens its sites cannot
      -- change, which themes they may install, and whether a budget breach blocks publishing.
      CREATE TABLE org_theme_policy (
        org_id          text PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
        locked_tokens   jsonb NOT NULL DEFAULT '{}',
        allowed_themes  jsonb,
        require_signed  boolean NOT NULL DEFAULT false,
        block_on_budget boolean NOT NULL DEFAULT false,
        updated_by      text,
        updated_at      timestamptz NOT NULL DEFAULT now()
      );
    `,
  },
  {
    id: 29,
    name: "private theme versions",
    sql: `
      -- A version owned by one organization (#69) is installable and listed only for its sites.
      -- NULL is the public registry. Set when the version is written, never changed.
      ALTER TABLE theme_versions ADD COLUMN owner_org text;
      CREATE INDEX theme_versions_owner_idx ON theme_versions (owner_org) WHERE owner_org IS NOT NULL;
    `,
  },
  {
    id: 30,
    name: "organization theme rollouts",
    sql: `
      -- A theme change applied to an organization's sites a stage at a time (#69).
      CREATE TABLE org_theme_rollouts (
        id         text PRIMARY KEY,
        org_id     text NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        change     jsonb NOT NULL,
        stages     jsonb NOT NULL,
        next_stage integer NOT NULL DEFAULT 0,
        status     text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'halted', 'complete', 'cancelled')),
        results    jsonb NOT NULL DEFAULT '{}',
        created_by text,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX org_theme_rollouts_org_idx ON org_theme_rollouts (org_id, created_at DESC);
    `,
  },
  {
    id: 31,
    name: "theme trust tiers",
    sql: `
      -- Who vouches for a version (#68): first-party (this project), verified (identity checked,
      -- reviewed by a person), community (automated checks only) or private (one organization's).
      -- Not part of the immutable columns: a review can promote a version without rewriting it.
      ALTER TABLE theme_versions ADD COLUMN trust_tier text NOT NULL DEFAULT 'first-party'
        CHECK (trust_tier IN ('first-party', 'verified', 'community', 'private'));
      UPDATE theme_versions SET trust_tier = 'private' WHERE owner_org IS NOT NULL;
    `,
  },
  {
    id: 32,
    name: "theme publishers and submissions",
    sql: `
      -- Outside theme publishers are invite-only (#68): a system administrator adds a scope
      -- (@slug/) bound to one GitHub repository; only that repository's publish workflow may
      -- submit versions under it.
      CREATE TABLE theme_publishers (
        slug        text PRIMARY KEY CHECK (slug ~ '^[a-z0-9][a-z0-9-]{1,38}$'),
        repository  text NOT NULL UNIQUE,
        invited_by  text NOT NULL,
        created_at  timestamptz NOT NULL DEFAULT now(),
        revoked_at  timestamptz
      );
      -- A submitted version waits here, unlisted, until a system administrator approves it.
      CREATE TABLE theme_submissions (
        id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        name        text NOT NULL,
        version     text NOT NULL,
        integrity   text NOT NULL,
        archive     bytea NOT NULL,
        manifest    jsonb NOT NULL,
        report      jsonb NOT NULL,
        provenance  jsonb NOT NULL,
        status      text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
        reviewed_by text,
        reason      text,
        created_at  timestamptz NOT NULL DEFAULT now(),
        reviewed_at timestamptz
      );
      CREATE UNIQUE INDEX theme_submissions_pending_idx ON theme_submissions (name, version) WHERE status = 'pending';
      CREATE INDEX theme_submissions_status_idx ON theme_submissions (status, created_at DESC);
    `,
  },
  {
    id: 33,
    name: "custom domains for sites",
    sql: `
      -- A site's own domains (#181). A hostname is held by at most one site while it
      -- is not removed; it only serves once its status is 'active' (#186).
      CREATE TABLE site_domains (
        id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        site_id            text NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
        hostname           text NOT NULL CHECK (hostname = lower(hostname)),
        status             text NOT NULL DEFAULT 'pending'
                           CHECK (status IN ('pending', 'verifying', 'active', 'error', 'removed')),
        verification_token text NOT NULL,
        provider_ref       text,
        last_error         text,
        created_at         timestamptz NOT NULL DEFAULT now(),
        verified_at        timestamptz,
        removed_at         timestamptz
      );
      CREATE UNIQUE INDEX site_domains_hostname_held_idx ON site_domains (hostname) WHERE status <> 'removed';
      CREATE INDEX site_domains_site_idx ON site_domains (site_id, created_at);
    `,
  },
  {
    id: 34,
    name: "custom domain downgrade grace",
    sql: `
      -- When a site's plan stops including custom domains, an active domain keeps
      -- serving until this time, then is deactivated (#189). Cleared if the plan returns.
      ALTER TABLE site_domains ADD COLUMN grace_until timestamptz;
    `,
  },
  {
    id: 35,
    name: "blocked domains",
    sql: `
      -- Hostnames an operator has disabled for abuse (#190). A blocked name, and any
      -- name under it, can't be added or served.
      CREATE TABLE blocked_domains (
        hostname   text PRIMARY KEY CHECK (hostname = lower(hostname)),
        reason     text NOT NULL DEFAULT '',
        created_at timestamptz NOT NULL DEFAULT now()
      );
    `,
  },
  {
    id: 36,
    name: "pending Drive temp shares",
    sql: `
      -- Temporary "anyone with the link" Drive permissions used around
      -- insertInlineImage (#20). Rows older than a few minutes are swept.
      CREATE TABLE pending_drive_shares (
        id             bigserial PRIMARY KEY,
        file_id        text NOT NULL,
        permission_id  text NOT NULL,
        actor_sub      text NOT NULL,
        created_at     timestamptz NOT NULL DEFAULT now(),
        UNIQUE (file_id, permission_id)
      );
      CREATE INDEX pending_drive_shares_age_idx ON pending_drive_shares (created_at);
    `,
  },
  {
    id: 37,
    name: "publish reservations",
    sql: `
      -- One row per accepted public publish, from every path (editor, API, MCP,
      -- jobs). The daily limit counts these, and a reservation is taken under a
      -- per-organization lock so concurrent publishes cannot pass the limit.
      CREATE TABLE publish_reservations (
        id        bigserial PRIMARY KEY,
        org_id    text NOT NULL,
        site_id   text NOT NULL,
        file_id   text NOT NULL,
        at        timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX publish_reservations_org_at_idx ON publish_reservations (org_id, at);
    `,
  },
  {
    id: 38,
    name: "preview owners",
    sql: `
      -- A preview is private to the account that rendered it (and expires).
      ALTER TABLE previews ADD COLUMN owner_sub text;
    `,
  },
  {
    id: 39,
    name: "content providers and sign-in identities",
    sql: `
      CREATE TABLE user_identities (
        provider     text NOT NULL,
        provider_sub text NOT NULL,
        sub          text NOT NULL REFERENCES users(sub) ON DELETE CASCADE,
        PRIMARY KEY (provider, provider_sub),
        UNIQUE (sub, provider)
      );
      -- Google was the only sign-in provider. Preserve every existing Pagefirst key.
      INSERT INTO user_identities (provider, provider_sub, sub)
        SELECT 'google', sub, sub FROM users;
      ALTER TABLE sessions ADD COLUMN provider text NOT NULL DEFAULT 'google';

      ALTER TABLE site_pages ADD COLUMN provider text NOT NULL DEFAULT 'google';
      ALTER TABLE site_pages
        DROP CONSTRAINT site_pages_pkey,
        ADD PRIMARY KEY (site_id, provider, file_id);

      ALTER TABLE page_snapshots ADD COLUMN provider text NOT NULL DEFAULT 'google';
      ALTER TABLE page_snapshots
        DROP CONSTRAINT page_snapshots_file_id_revision_id_source_key,
        ADD UNIQUE (provider, file_id, revision_id, source);
      DROP INDEX page_snapshots_file_idx;
      DROP INDEX page_snapshots_published_idx;
      CREATE INDEX page_snapshots_file_idx ON page_snapshots (provider, file_id, id DESC);
      CREATE INDEX page_snapshots_published_idx ON page_snapshots (provider, file_id, id DESC) WHERE source = 'publish';

      ALTER TABLE page_imports ADD COLUMN provider text NOT NULL DEFAULT 'google';
      DROP INDEX page_imports_file_idx;
      CREATE INDEX page_imports_file_idx ON page_imports (provider, file_id, created_at DESC);
    `,
  },
  {
    id: 40,
    name: "dashboard layout preferences",
    sql: `
      ALTER TABLE users ADD COLUMN dashboard_layout jsonb;
    `,
  },
  {
    id: 41,
    name: "admin site ownership and block state",
    sql: `
      ALTER TABLE sites
        ALTER COLUMN owner_sub DROP NOT NULL,
        ALTER COLUMN org_id DROP NOT NULL,
        ADD COLUMN blocked_at timestamptz,
        ADD COLUMN blocked_reason text,
        ADD COLUMN blocked_by text;

      UPDATE sites s
         SET blocked_at = b.at,
             blocked_reason = NULLIF(regexp_replace(COALESCE(b.page_path, ''), '^reason:', ''), ''),
             blocked_by = b.actor_sub
        FROM (
          SELECT DISTINCT ON (site_id) site_id, event, at, page_path, actor_sub
            FROM audit_events
           WHERE site_id IS NOT NULL
             AND outcome = 'ok'
             AND event IN ('admin.site_block', 'admin.site_unblock')
           ORDER BY site_id, at DESC, id DESC
        ) b
       WHERE s.id = b.site_id AND b.event = 'admin.site_block';
    `,
  },
  {
    id: 42,
    name: "per-site Drive root folder",
    sql: `
      -- The Google Drive folder a site's pages live in (#439). Null until an
      -- owner or admin picks one; existing sites keep listing published pages.
      ALTER TABLE sites
        ADD COLUMN drive_root_folder_id text,
        ADD COLUMN drive_root_folder_name text;
    `,
  },
  {
    id: 43,
    name: "per-site managed Drive asset folder",
    sql: `
      -- Creator-owned Google Drive folder for linked Sheets and future site
      -- assets (#319). Created on demand inside the site's bound Drive root
      -- (#439). folder_id follows Drive's folder-id rule.
      CREATE TABLE site_asset_folders (
        site_id         text PRIMARY KEY REFERENCES sites(id) ON DELETE CASCADE,
        provider        text NOT NULL DEFAULT 'google',
        folder_id       text NOT NULL CHECK (folder_id ~ '^[\\w-]{10,128}$'),
        folder_name     text NOT NULL,
        owner_sub       text NOT NULL,
        app_properties  jsonb NOT NULL,
        created_at      timestamptz NOT NULL DEFAULT now()
      );
      CREATE UNIQUE INDEX site_asset_folders_folder_id_idx ON site_asset_folders (folder_id);
    `,
  },
  {
    id: 44,
    name: "sheets-backed data table bindings",
    sql: `
      -- Server-side Sheet bindings and frozen grids (#320). Bindings are never
      -- trusted from Doc text. Grids are stored by hash so page_snapshots stay small.
      CREATE TABLE data_table_bindings (
        site_id                      text NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
        provider                     text NOT NULL DEFAULT 'google',
        file_id                      text NOT NULL,
        node_id                      text NOT NULL,
        sheet_file_id                text NOT NULL CHECK (sheet_file_id ~ '^[\\w-]{10,128}$'),
        actor_sub                    text NOT NULL,
        tab_name                     text NOT NULL,
        a1_range                     text NOT NULL,
        header_row                   boolean NOT NULL DEFAULT true,
        last_synced_modified_time    timestamptz,
        last_synced_grid_hash        text,
        last_published_grid_hash     text,
        last_published_modified_time timestamptz,
        editor_dirty                 boolean NOT NULL DEFAULT false,
        status                       text NOT NULL DEFAULT 'ok' CHECK (status IN ('ok', 'unavailable', 'unlinked')),
        caption                      text NOT NULL DEFAULT 'Data table',
        created_at                   timestamptz NOT NULL DEFAULT now(),
        updated_at                   timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (provider, file_id, node_id)
      );
      CREATE INDEX data_table_bindings_sheet_idx ON data_table_bindings (sheet_file_id);
      CREATE INDEX data_table_bindings_file_idx ON data_table_bindings (file_id);

      CREATE TABLE data_table_grids (
        grid_hash  text PRIMARY KEY,
        grid       jsonb NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now()
      );
    `,
  },
];
