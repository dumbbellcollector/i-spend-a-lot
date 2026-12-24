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
