-- BidVault 2.0 Migration 0004: Auth Session RPCs (for service_role backend) & Realtime Publication

-- 1. Auth credential lookup (service_role only)
CREATE OR REPLACE FUNCTION public.auth_get_user_for_login(p_username TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_row RECORD;
BEGIN
    SELECT
        u.user_id,
        u.username,
        u.full_name,
        u.user_status,
        u.is_demo,
        c.password_hash,
        c.failed_login_attempts,
        c.locked_until
    INTO v_row
    FROM public.users u
    JOIN app_private.user_credentials c ON c.user_id = u.user_id
    WHERE lower(u.username) = lower(btrim(p_username));

    IF NOT FOUND THEN
        RETURN jsonb_build_object('found', false);
    END IF;

    RETURN jsonb_build_object(
        'found', true,
        'user_id', v_row.user_id,
        'username', v_row.username,
        'full_name', COALESCE(v_row.full_name, v_row.username),
        'user_status', v_row.user_status,
        'is_demo', v_row.is_demo,
        'password_hash', v_row.password_hash,
        'failed_login_attempts', v_row.failed_login_attempts,
        'locked_until', v_row.locked_until
    );
END;
$$;

-- 2. Record failed or successful login attempt (brute-force protection)
CREATE OR REPLACE FUNCTION public.auth_record_login_result(
    p_user_id BIGINT,
    p_success BOOLEAN
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_attempts INTEGER;
    v_locked_until TIMESTAMPTZ := NULL;
BEGIN
    IF p_success THEN
        UPDATE app_private.user_credentials
        SET failed_login_attempts = 0,
            locked_until = NULL
        WHERE user_id = p_user_id;

        RETURN jsonb_build_object('locked', false, 'failed_login_attempts', 0);
    ELSE
        UPDATE app_private.user_credentials
        SET failed_login_attempts = failed_login_attempts + 1,
            locked_until = CASE
                WHEN failed_login_attempts + 1 >= 5 THEN now() + interval '15 minutes'
                ELSE locked_until
            END
        WHERE user_id = p_user_id
        RETURNING failed_login_attempts, locked_until INTO v_attempts, v_locked_until;

        RETURN jsonb_build_object(
            'locked', v_locked_until IS NOT NULL AND v_locked_until > now(),
            'failed_login_attempts', COALESCE(v_attempts, 0),
            'locked_until', v_locked_until
        );
    END IF;
END;
$$;

-- 3. Create server-side session
CREATE OR REPLACE FUNCTION public.auth_create_session(
    p_user_id BIGINT,
    p_token_hash TEXT,
    p_csrf_token TEXT,
    p_user_agent TEXT DEFAULT NULL,
    p_ip_address TEXT DEFAULT NULL,
    p_ttl_seconds INTEGER DEFAULT 604800
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_session_id UUID;
    v_expires_at TIMESTAMPTZ := now() + make_interval(secs => GREATEST(300, p_ttl_seconds));
BEGIN
    INSERT INTO app_private.user_sessions (
        user_id, token_hash, csrf_token, user_agent, ip_address, expires_at
    )
    VALUES (
        p_user_id, p_token_hash, p_csrf_token, left(COALESCE(p_user_agent, ''), 300), left(COALESCE(p_ip_address, ''), 64), v_expires_at
    )
    RETURNING session_id INTO v_session_id;

    RETURN jsonb_build_object('session_id', v_session_id, 'expires_at', v_expires_at);
END;
$$;

-- 4. Validate & touch active session
CREATE OR REPLACE FUNCTION public.auth_validate_session(p_token_hash TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_row RECORD;
BEGIN
    SELECT
        s.session_id,
        s.user_id,
        s.csrf_token,
        s.expires_at,
        u.username,
        u.full_name,
        u.user_status,
        u.is_demo
    INTO v_row
    FROM app_private.user_sessions s
    JOIN public.users u ON u.user_id = s.user_id
    WHERE s.token_hash = p_token_hash
      AND s.revoked_at IS NULL
      AND s.expires_at > now();

    IF NOT FOUND OR v_row.user_status <> 'ACTIVE' THEN
        RETURN jsonb_build_object('valid', false);
    END IF;

    UPDATE app_private.user_sessions
    SET last_seen_at = now()
    WHERE session_id = v_row.session_id;

    RETURN jsonb_build_object(
        'valid', true,
        'session_id', v_row.session_id,
        'user_id', v_row.user_id,
        'username', v_row.username,
        'full_name', COALESCE(v_row.full_name, v_row.username),
        'is_demo', v_row.is_demo,
        'csrf_token', v_row.csrf_token,
        'expires_at', v_row.expires_at
    );
END;
$$;

-- 5. Revoke session (logout)
CREATE OR REPLACE FUNCTION public.auth_revoke_session(p_token_hash TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    UPDATE app_private.user_sessions
    SET revoked_at = now()
    WHERE token_hash = p_token_hash
      AND revoked_at IS NULL;

    RETURN jsonb_build_object('revoked', FOUND);
END;
$$;

REVOKE ALL ON FUNCTION
    public.auth_get_user_for_login(TEXT),
    public.auth_record_login_result(BIGINT, BOOLEAN),
    public.auth_create_session(BIGINT, TEXT, TEXT, TEXT, TEXT, INTEGER),
    public.auth_validate_session(TEXT),
    public.auth_revoke_session(TEXT)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION
    public.auth_get_user_for_login(TEXT),
    public.auth_record_login_result(BIGINT, BOOLEAN),
    public.auth_create_session(BIGINT, TEXT, TEXT, TEXT, TEXT, INTEGER),
    public.auth_validate_session(TEXT),
    public.auth_revoke_session(TEXT)
TO service_role;

-- 6. Enable Supabase Realtime on auction tables
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'auctions') THEN
        ALTER PUBLICATION supabase_realtime ADD TABLE public.auctions;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'bids') THEN
        ALTER PUBLICATION supabase_realtime ADD TABLE public.bids;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'auction_events') THEN
        ALTER PUBLICATION supabase_realtime ADD TABLE public.auction_events;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'auction_participants') THEN
        ALTER PUBLICATION supabase_realtime ADD TABLE public.auction_participants;
    END IF;
END $$;

