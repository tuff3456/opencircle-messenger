CREATE TABLE public.multiplayer_games (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL,
  description text NOT NULL DEFAULT '',
  cover_path text NOT NULL,
  source_type text NOT NULL CHECK (source_type IN ('upload', 'link', 'builtin')),
  source text NOT NULL,
  max_players integer NOT NULL DEFAULT 8 CHECK (max_players BETWEEN 2 AND 32),
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.multiplayer_games TO authenticated;
GRANT ALL ON public.multiplayer_games TO service_role;
ALTER TABLE public.multiplayer_games ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.game_creator_access (
  user_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  granted_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, DELETE ON public.game_creator_access TO authenticated;
GRANT ALL ON public.game_creator_access TO service_role;
ALTER TABLE public.game_creator_access ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.game_rooms (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  game_id uuid NOT NULL REFERENCES public.multiplayer_games(id) ON DELETE CASCADE,
  host_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  name text NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, UPDATE, DELETE ON public.game_rooms TO authenticated;
GRANT ALL ON public.game_rooms TO service_role;
ALTER TABLE public.game_rooms ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.game_room_members (
  room_id uuid NOT NULL REFERENCES public.game_rooms(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  joined_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (room_id, user_id)
);
GRANT SELECT, DELETE ON public.game_room_members TO authenticated;
GRANT ALL ON public.game_room_members TO service_role;
ALTER TABLE public.game_room_members ENABLE ROW LEVEL SECURITY;

CREATE INDEX multiplayer_games_created_by_idx ON public.multiplayer_games(created_by, created_at DESC);
CREATE INDEX game_rooms_game_id_idx ON public.game_rooms(game_id, created_at DESC);
CREATE INDEX game_rooms_host_id_idx ON public.game_rooms(host_id);
CREATE INDEX game_room_members_user_id_idx ON public.game_room_members(user_id, room_id);

CREATE OR REPLACE FUNCTION public.can_upload_games(_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.is_site_owner(_user_id) OR EXISTS (
    SELECT 1 FROM public.game_creator_access WHERE user_id = _user_id
  );
$$;
REVOKE EXECUTE ON FUNCTION public.can_upload_games(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.can_upload_games(uuid) TO authenticated, service_role;

CREATE POLICY "Signed-in users can read games"
ON public.multiplayer_games FOR SELECT TO authenticated USING (true);
CREATE POLICY "Approved creators can add their games"
ON public.multiplayer_games FOR INSERT TO authenticated
WITH CHECK ((select public.can_upload_games((select auth.uid()))) AND created_by = (select auth.uid()));
CREATE POLICY "Owner and creators can manage games"
ON public.multiplayer_games FOR UPDATE TO authenticated
USING ((select public.is_site_owner((select auth.uid()))) OR (created_by = (select auth.uid()) AND (select public.can_upload_games((select auth.uid())))))
WITH CHECK ((select public.is_site_owner((select auth.uid()))) OR (created_by = (select auth.uid()) AND (select public.can_upload_games((select auth.uid())))));
CREATE POLICY "Owner and creators can delete games"
ON public.multiplayer_games FOR DELETE TO authenticated
USING ((select public.is_site_owner((select auth.uid()))) OR (created_by = (select auth.uid()) AND (select public.can_upload_games((select auth.uid())))));

CREATE POLICY "Creators and owner can read upload access"
ON public.game_creator_access FOR SELECT TO authenticated
USING (user_id = (select auth.uid()) OR (select public.is_site_owner((select auth.uid()))));
CREATE POLICY "Owner can grant upload access"
ON public.game_creator_access FOR INSERT TO authenticated
WITH CHECK ((select public.is_site_owner((select auth.uid()))) AND granted_by = (select auth.uid()));
CREATE POLICY "Owner can revoke upload access"
ON public.game_creator_access FOR DELETE TO authenticated
USING ((select public.is_site_owner((select auth.uid()))));

CREATE POLICY "Signed-in users can read rooms"
ON public.game_rooms FOR SELECT TO authenticated USING (true);
CREATE POLICY "Hosts can update rooms"
ON public.game_rooms FOR UPDATE TO authenticated
USING (host_id = (select auth.uid())) WITH CHECK (host_id = (select auth.uid()));
CREATE POLICY "Hosts can delete rooms"
ON public.game_rooms FOR DELETE TO authenticated USING (host_id = (select auth.uid()));

CREATE POLICY "Signed-in users can read room members"
ON public.game_room_members FOR SELECT TO authenticated USING (true);
CREATE POLICY "Members and hosts can remove room members"
ON public.game_room_members FOR DELETE TO authenticated
USING (user_id = (select auth.uid()) OR EXISTS (SELECT 1 FROM public.game_rooms r WHERE r.id = room_id AND r.host_id = (select auth.uid())));

CREATE OR REPLACE FUNCTION public.create_game_room(_game uuid, _name text)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE _room uuid;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Sign in to create a room'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.multiplayer_games WHERE id = _game AND source_type IN ('upload', 'builtin')) THEN
    RAISE EXCEPTION 'This game does not support site-hosted rooms';
  END IF;
  IF length(trim(_name)) < 1 OR length(trim(_name)) > 60 THEN RAISE EXCEPTION 'Room name must be 1 to 60 characters'; END IF;
  INSERT INTO public.game_rooms (game_id, host_id, name) VALUES (_game, auth.uid(), trim(_name)) RETURNING id INTO _room;
  INSERT INTO public.game_room_members (room_id, user_id) VALUES (_room, auth.uid());
  RETURN _room;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.create_game_room(uuid, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.create_game_room(uuid, text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.join_game_room(_room uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE _status text; _max integer; _count integer;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Sign in to join a room'; END IF;
  SELECT r.status, g.max_players INTO _status, _max
  FROM public.game_rooms r JOIN public.multiplayer_games g ON g.id = r.game_id
  WHERE r.id = _room FOR UPDATE OF r;
  IF NOT FOUND THEN RAISE EXCEPTION 'Room not found'; END IF;
  IF EXISTS (SELECT 1 FROM public.game_room_members WHERE room_id = _room AND user_id = auth.uid()) THEN RETURN; END IF;
  IF _status <> 'open' THEN RAISE EXCEPTION 'This room is closed'; END IF;
  SELECT count(*) INTO _count FROM public.game_room_members WHERE room_id = _room;
  IF _count >= _max THEN RAISE EXCEPTION 'This room is full'; END IF;
  INSERT INTO public.game_room_members (room_id, user_id) VALUES (_room, auth.uid());
END;
$$;
REVOKE EXECUTE ON FUNCTION public.join_game_room(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.join_game_room(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.leave_game_room(_room uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE _host uuid;
BEGIN
  IF auth.uid() IS NULL THEN RETURN; END IF;
  SELECT host_id INTO _host FROM public.game_rooms WHERE id = _room;
  IF _host = auth.uid() THEN
    DELETE FROM public.game_rooms WHERE id = _room;
  ELSE
    DELETE FROM public.game_room_members WHERE room_id = _room AND user_id = auth.uid();
  END IF;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.leave_game_room(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.leave_game_room(uuid) TO authenticated, service_role;

INSERT INTO public.multiplayer_games (title, description, cover_path, source_type, source, max_players, created_by)
VALUES ('Tic-Tac-Toe', 'A quick two-player match. The room host plays X and their opponent plays O.', '/games/tic-tac-toe-cover.svg', 'builtin', '/games/tic-tac-toe.html', 2, NULL);
