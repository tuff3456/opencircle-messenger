CREATE TABLE public.game_edit_access (
  game_id uuid NOT NULL REFERENCES public.multiplayer_games(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  granted_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (game_id, user_id)
);
GRANT SELECT, INSERT, DELETE ON public.game_edit_access TO authenticated;
GRANT ALL ON public.game_edit_access TO service_role;
ALTER TABLE public.game_edit_access ENABLE ROW LEVEL SECURITY;

CREATE INDEX game_edit_access_user_id_idx ON public.game_edit_access(user_id, game_id);
CREATE INDEX game_edit_access_granted_by_idx ON public.game_edit_access(granted_by);

CREATE OR REPLACE FUNCTION public.can_edit_game(_user_id uuid, _game_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.is_site_owner(_user_id) OR EXISTS (
    SELECT 1 FROM public.multiplayer_games g WHERE g.id = _game_id AND g.created_by = _user_id
  ) OR EXISTS (
    SELECT 1 FROM public.game_edit_access e WHERE e.game_id = _game_id AND e.user_id = _user_id
  );
$$;
REVOKE EXECUTE ON FUNCTION public.can_edit_game(uuid, uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.can_edit_game(uuid, uuid) TO authenticated, service_role;

CREATE POLICY "Editors and creators can read game edit access"
ON public.game_edit_access FOR SELECT TO authenticated
USING (user_id = (select auth.uid()) OR (select public.is_site_owner((select auth.uid()))) OR EXISTS (
  SELECT 1 FROM public.multiplayer_games g WHERE g.id = game_id AND g.created_by = (select auth.uid())
));
CREATE POLICY "Owner and game creator can grant edit access"
ON public.game_edit_access FOR INSERT TO authenticated
WITH CHECK (granted_by = (select auth.uid()) AND ((select public.is_site_owner((select auth.uid()))) OR EXISTS (
  SELECT 1 FROM public.multiplayer_games g WHERE g.id = game_id AND g.created_by = (select auth.uid())
)));
CREATE POLICY "Owner and game creator can revoke edit access"
ON public.game_edit_access FOR DELETE TO authenticated
USING ((select public.is_site_owner((select auth.uid()))) OR EXISTS (
  SELECT 1 FROM public.multiplayer_games g WHERE g.id = game_id AND g.created_by = (select auth.uid())
));

DROP POLICY "Owner and creators can manage games" ON public.multiplayer_games;
DROP POLICY "Owner and creators can delete games" ON public.multiplayer_games;

CREATE POLICY "Owner creators and editors can update games"
ON public.multiplayer_games FOR UPDATE TO authenticated
USING ((select public.can_edit_game((select auth.uid()), id)))
WITH CHECK ((select public.can_edit_game((select auth.uid()), id)));
CREATE POLICY "Owner and game creator can delete games"
ON public.multiplayer_games FOR DELETE TO authenticated
USING ((select public.is_site_owner((select auth.uid()))) OR created_by = (select auth.uid()));

CREATE OR REPLACE FUNCTION public.protect_game_ownership()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NOT public.is_site_owner(auth.uid()) AND NEW.created_by IS DISTINCT FROM OLD.created_by THEN
    RAISE EXCEPTION 'Only the site owner can transfer game ownership';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER protect_game_ownership
BEFORE UPDATE ON public.multiplayer_games
FOR EACH ROW EXECUTE FUNCTION public.protect_game_ownership();
