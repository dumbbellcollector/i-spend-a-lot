-- Supabase SQL Editor에서 한 번 실행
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
