-- Supabase SQL Editor에서 실행한다. 여러 번 실행해도 데이터는 그대로다.
CREATE TABLE IF NOT EXISTS public.user_sync (
    user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    initial_balance_enc TEXT,
    transactions_enc TEXT,
    recurring_transactions_enc TEXT,
    recurring_exceptions_enc TEXT,
    updated_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL
);

ALTER TABLE public.user_sync ENABLE ROW LEVEL SECURITY;
-- 로그인하지 않은 사람은 표에 손댈 수 없다. 로그인한 사람도 아래 정책에 따라 자기 줄만 다룬다.
REVOKE ALL ON public.user_sync FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.user_sync TO authenticated;

DROP POLICY IF EXISTS "Allow select for owner" ON public.user_sync;
DROP POLICY IF EXISTS "Allow insert/update for owner" ON public.user_sync;
DROP POLICY IF EXISTS "Allow all for owner" ON public.user_sync;

CREATE POLICY "Allow all for owner" ON public.user_sync
    FOR ALL
    TO authenticated
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);

-- 탈퇴: 로그인한 본인의 계정만 지운다. 대상을 인자로 받지 않으므로 다른 사람을 지울 수 없다.
-- user_sync의 내역은 위의 ON DELETE CASCADE로 함께 지워진다.
CREATE OR REPLACE FUNCTION public.delete_my_account()
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
    DELETE FROM auth.users WHERE id = (SELECT auth.uid());
$$;

REVOKE ALL ON FUNCTION public.delete_my_account() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_my_account() TO authenticated;

-- ---------- 카드 알림 ----------
-- 카드 탭의 내용. 앱이 가림 처리해서 한 덩어리로 넣는다.
ALTER TABLE public.user_sync ADD COLUMN IF NOT EXISTS cards_enc TEXT;

-- 아이폰 단축어 주소에 들어가는 열쇠. 원본이 아니라 해시만 둔다.
CREATE TABLE IF NOT EXISTS public.card_keys (
    user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    key_hash TEXT NOT NULL UNIQUE,
    -- 카드별로 마지막에 받은 때와 결과. 단축어가 제대로 보내는지 앱에서 보여준다
    seen JSONB NOT NULL DEFAULT '{}'::jsonb
);

-- 앱이 읽어 가기 전까지만 두는 알림. 앱이 장부에 옮긴 뒤 지운다.
CREATE TABLE IF NOT EXISTS public.card_inbox (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    card TEXT NOT NULL,
    message TEXT NOT NULL,
    fx NUMERIC,
    received_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS card_inbox_user ON public.card_inbox (user_id, received_at);

ALTER TABLE public.card_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.card_inbox ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.card_keys, public.card_inbox FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.card_keys TO authenticated;
GRANT SELECT, DELETE ON public.card_inbox TO authenticated;

DROP POLICY IF EXISTS "Own card key" ON public.card_keys;
CREATE POLICY "Own card key" ON public.card_keys
    FOR ALL TO authenticated
    USING ((SELECT auth.uid()) = user_id)
    WITH CHECK ((SELECT auth.uid()) = user_id);
DROP POLICY IF EXISTS "Read own card inbox" ON public.card_inbox;
CREATE POLICY "Read own card inbox" ON public.card_inbox
    FOR SELECT TO authenticated USING ((SELECT auth.uid()) = user_id);
DROP POLICY IF EXISTS "Clear own card inbox" ON public.card_inbox;
CREATE POLICY "Clear own card inbox" ON public.card_inbox
    FOR DELETE TO authenticated USING ((SELECT auth.uid()) = user_id);

-- 단축어는 로그인할 수 없으므로 열쇠로 주인을 찾는다. 열쇠를 아는 사람도 넣기만 하고 읽지는 못한다.
CREATE OR REPLACE FUNCTION public.card_receive(secret TEXT, card TEXT, result TEXT, message TEXT, fx NUMERIC)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    owner UUID;
    note JSONB;
BEGIN
    -- 빈 값(NULL)이 섞여도 통과하지 않도록 IS NOT TRUE로 본다
    IF (length(secret) BETWEEN 40 AND 64 AND card ~ '^[a-z0-9-]{1,40}$' AND result IN ('saved', 'skipped', 'empty')) IS NOT TRUE THEN
        RETURN 'unknown';
    END IF;
    note := jsonb_build_object(card, jsonb_build_object('at', now(), 'result', result));
    UPDATE public.card_keys k
        SET seen = CASE WHEN length(k.seen::text) < 4000 THEN k.seen || note ELSE note END
        WHERE k.key_hash = encode(sha256(convert_to(secret, 'UTF8')), 'hex')
        RETURNING k.user_id INTO owner;
    IF owner IS NULL THEN
        RETURN 'unknown';
    END IF;
    IF result = 'saved' AND message <> '' THEN
        IF (SELECT count(*) FROM public.card_inbox i WHERE i.user_id = owner) >= 1000 THEN
            RETURN 'full';
        END IF;
        INSERT INTO public.card_inbox (user_id, card, message, fx) VALUES (owner, card, left(message, 1000), fx);
    END IF;
    RETURN 'ok';
END;
$$;

REVOKE ALL ON FUNCTION public.card_receive(TEXT, TEXT, TEXT, TEXT, NUMERIC) FROM PUBLIC, authenticated;
GRANT EXECUTE ON FUNCTION public.card_receive(TEXT, TEXT, TEXT, TEXT, NUMERIC) TO anon;
