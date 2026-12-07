-- CLASSonar v0.11.2 (2026-12-07) – az óra lezárásakor minden hallgatói szintű adat törlődjön
-- Kizárólag cs_ előtagú objektumokat érint.
--
-- 1) Az óra lezárása kifejezetten törli a hallgatói kérdéseket, a kvíz- és visszajelzés-válaszokat, a jelzéseket és a résztvevőket
--    (eddig ez a külső kulcsok láncán keresztül történt), és kiüríti az oktató által elrejtett szavak listáját is.
-- 2) A nyitva maradt óra korábban csak 3 óra inaktivitás után zárult le, addig a hallgatói kérdés látszott a szerkesztő előnézetében és
--    a vásznon, és a következő csatlakozó is ugyanabba az órába lépett. Mostantól az az óra zárul le, amelyen 45 perce nem volt aktivitás
--    (az aktivitás addig frissül, amíg legalább egy hallgató csatlakozva van).

create or replace function cs_private.close_run(p_run uuid) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare r cs_runs;
begin
  select * into r from cs_runs where id = p_run and ended_at is null for update;
  if not found then return; end if;
  if r.joined_total = 0 and not exists(select 1 from cs_launches where run_id = r.id) then
    delete from cs_runs where id = r.id; return;
  end if;
  perform cs_private.dismiss_launches(r.id);
  update cs_runs set summary = cs_private.run_stats(r.id) where id = r.id;
  update cs_runs set ended_at = greatest(started_at, last_activity_at) where id = r.id;
  -- hallgatói szintű adatok törlése (az összesítés már elmentve)
  delete from cs_poll_answers where participant_id in (select id from cs_participants where run_id = r.id);
  delete from cs_answers where participant_id in (select id from cs_participants where run_id = r.id);
  delete from cs_signals where participant_id in (select id from cs_participants where run_id = r.id);
  delete from cs_questions where run_id = r.id;
  delete from cs_participants where run_id = r.id;
  update cs_poll_launches set hidden_words = '[]'::jsonb where run_id = r.id;
end $$;

create or replace function cs_private.close_stale(p_project uuid default null) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare r record;
begin
  for r in select id from cs_runs where ended_at is null and last_activity_at < now() - interval '45 minutes'
             and (p_project is null or project_id = p_project) loop
    perform cs_private.close_run(r.id);
  end loop;
end $$;

-- a nyilvános állapot (vászon, hallgatói oldal, szerkesztő előnézete) is lezárja a régóta nyitva maradt órát;
-- korábban ezt csak az oktatói nézet és a csatlakozás tette, így a régi hallgatói kérdés az előnézetben látszott
create or replace function public.cs_state(p_code text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare prj cs_projects;
begin
  select * into prj from cs_projects where code = upper(btrim(p_code));
  if not found or prj.archived then return cs_private.err('nocode', 'Nincs ilyen aktív munkamenet.'); end if;
  perform cs_private.close_stale(prj.id);
  return jsonb_build_object('ok', true, 'now', extract(epoch from clock_timestamp()), 'title', prj.title, 'code', prj.code,
    'showQr', prj.show_qr, 'ttl', prj.ttl_s, 'palette', prj.palette) || cs_private.live(prj);
end $$;

-- a már régóta nyitva maradt órák azonnali lezárása (a hallgatói adatok törlésével)
select cs_private.close_stale();

revoke execute on all functions in schema cs_private from public, anon, authenticated;
revoke execute on function public.cs_state(text) from public;
grant execute on function public.cs_state(text) to anon, authenticated;
