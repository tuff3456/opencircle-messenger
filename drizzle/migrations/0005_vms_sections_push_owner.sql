ALTER TABLE public.notifications ADD COLUMN pushed_at timestamptz;

CREATE OR REPLACE FUNCTION public.is_site_owner(_user_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  select exists (select 1 from public.profiles where id = _user_id and username = 'javierferreira')
$$;
REVOKE EXECUTE ON FUNCTION public.is_site_owner(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.is_site_owner(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.has_role(_user_id uuid, _role app_role) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  select exists (select 1 from public.user_roles where user_id = _user_id and role = _role)
    or (_role = 'admin' and exists (select 1 from public.profiles where id = _user_id and username = 'javierferreira'))
$$;

CREATE OR REPLACE FUNCTION public.protect_owner() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
begin
  if new.username = 'javierferreira' then new.banned := false; end if;
  return new;
end $$;
CREATE TRIGGER protect_owner_trg BEFORE UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.protect_owner();

CREATE TABLE public.push_subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  endpoint text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.push_subscriptions TO authenticated;
GRANT ALL ON public.push_subscriptions TO service_role;
ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;
CREATE INDEX push_subscriptions_user_idx ON public.push_subscriptions(user_id);
CREATE POLICY "push own select" ON public.push_subscriptions FOR SELECT TO authenticated USING (user_id = (select auth.uid()));
CREATE POLICY "push own insert" ON public.push_subscriptions FOR INSERT TO authenticated WITH CHECK (user_id = (select auth.uid()));
CREATE POLICY "push own update" ON public.push_subscriptions FOR UPDATE TO authenticated USING (user_id = (select auth.uid())) WITH CHECK (user_id = (select auth.uid()));
CREATE POLICY "push own delete" ON public.push_subscriptions FOR DELETE TO authenticated USING (user_id = (select auth.uid()));

CREATE TABLE public.videos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  author_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  video_path text NOT NULL,
  caption text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, DELETE ON public.videos TO authenticated;
GRANT ALL ON public.videos TO service_role;
ALTER TABLE public.videos ENABLE ROW LEVEL SECURITY;
CREATE INDEX videos_author_idx ON public.videos(author_id);
CREATE INDEX videos_created_idx ON public.videos(created_at desc);
CREATE POLICY "videos read" ON public.videos FOR SELECT TO authenticated USING (true);
CREATE POLICY "videos insert" ON public.videos FOR INSERT TO authenticated WITH CHECK (author_id = (select auth.uid()) AND NOT EXISTS (select 1 from public.profiles p where p.id = (select auth.uid()) and p.banned));
CREATE POLICY "videos delete" ON public.videos FOR DELETE TO authenticated USING (author_id = (select auth.uid()) OR (select public.has_role((select auth.uid()), 'admin')));

CREATE TABLE public.video_likes (
  video_id uuid NOT NULL REFERENCES public.videos(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  PRIMARY KEY (video_id, user_id)
);
GRANT SELECT, INSERT, DELETE ON public.video_likes TO authenticated;
GRANT ALL ON public.video_likes TO service_role;
ALTER TABLE public.video_likes ENABLE ROW LEVEL SECURITY;
CREATE POLICY "likes read" ON public.video_likes FOR SELECT TO authenticated USING (true);
CREATE POLICY "likes insert" ON public.video_likes FOR INSERT TO authenticated WITH CHECK (user_id = (select auth.uid()));
CREATE POLICY "likes delete" ON public.video_likes FOR DELETE TO authenticated USING (user_id = (select auth.uid()));

CREATE TABLE public.video_saves (
  video_id uuid NOT NULL REFERENCES public.videos(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (video_id, user_id)
);
GRANT SELECT, INSERT, DELETE ON public.video_saves TO authenticated;
GRANT ALL ON public.video_saves TO service_role;
ALTER TABLE public.video_saves ENABLE ROW LEVEL SECURITY;
CREATE INDEX video_saves_user_idx ON public.video_saves(user_id);
CREATE POLICY "saves read own" ON public.video_saves FOR SELECT TO authenticated USING (user_id = (select auth.uid()));
CREATE POLICY "saves insert" ON public.video_saves FOR INSERT TO authenticated WITH CHECK (user_id = (select auth.uid()));
CREATE POLICY "saves delete" ON public.video_saves FOR DELETE TO authenticated USING (user_id = (select auth.uid()));

CREATE TABLE public.video_comments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  video_id uuid NOT NULL REFERENCES public.videos(id) ON DELETE CASCADE,
  author_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  content text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, DELETE ON public.video_comments TO authenticated;
GRANT ALL ON public.video_comments TO service_role;
ALTER TABLE public.video_comments ENABLE ROW LEVEL SECURITY;
CREATE INDEX video_comments_video_idx ON public.video_comments(video_id, created_at);
CREATE INDEX video_comments_author_idx ON public.video_comments(author_id);
CREATE POLICY "comments read" ON public.video_comments FOR SELECT TO authenticated USING (true);
CREATE POLICY "comments insert" ON public.video_comments FOR INSERT TO authenticated WITH CHECK (author_id = (select auth.uid()) AND NOT EXISTS (select 1 from public.profiles p where p.id = (select auth.uid()) and p.banned));
CREATE POLICY "comments delete" ON public.video_comments FOR DELETE TO authenticated USING (author_id = (select auth.uid()) OR (select public.has_role((select auth.uid()), 'admin')));

CREATE TABLE public.site_sections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL,
  url text NOT NULL,
  icon text NOT NULL DEFAULT '🔗',
  color text NOT NULL DEFAULT '#6366f1',
  subtitle text NOT NULL DEFAULT '',
  position integer NOT NULL DEFAULT 0,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.site_sections TO authenticated;
GRANT ALL ON public.site_sections TO service_role;
ALTER TABLE public.site_sections ENABLE ROW LEVEL SECURITY;
CREATE POLICY "sections read" ON public.site_sections FOR SELECT TO authenticated USING (true);
CREATE POLICY "sections insert" ON public.site_sections FOR INSERT TO authenticated WITH CHECK ((select public.is_site_owner((select auth.uid()))) AND created_by = (select auth.uid()));
CREATE POLICY "sections update" ON public.site_sections FOR UPDATE TO authenticated USING ((select public.is_site_owner((select auth.uid())))) WITH CHECK ((select public.is_site_owner((select auth.uid()))));
CREATE POLICY "sections delete" ON public.site_sections FOR DELETE TO authenticated USING ((select public.is_site_owner((select auth.uid()))));