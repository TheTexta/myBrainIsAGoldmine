begin;

-- PostgREST sessions load safeupdate, which rejects an unqualified UPDATE
-- even on a singleton table. Replace in place to retain the editor-only ACL.
create or replace function public.mybrain_save_gallery(p_revision bigint, p_items jsonb, p_publish boolean) returns bigint
language plpgsql security definer set search_path = '' as $$
declare g mybrain_private.gallery; item jsonb; key text; details jsonb; selection jsonb := '[]';
begin
    if not exists(select from public.mybrain_editors where user_id=auth.uid()) then
        raise insufficient_privilege using message='Editorial access required';
    end if;
    perform pg_advisory_xact_lock(hashtextextended('mybrain-media-references',0));
    select * into strict g from mybrain_private.gallery for update;
    if g.revision is distinct from p_revision then raise serialization_failure using message='Gallery changed'; end if;
    if p_publish is null or jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items)>100 then
        raise check_violation using message='Invalid gallery';
    end if;
    for item in select value from jsonb_array_elements(p_items) loop
        key := item->>'id';
        if jsonb_typeof(item->'id') is distinct from 'string' or jsonb_typeof(item->'frontpage') is distinct from 'boolean'
            or jsonb_typeof(item->'description') is distinct from 'string' or length(item->>'description')>300
            or (p_publish and (item->>'description') !~ '[^[:space:]]')
            or selection @> jsonb_build_array(jsonb_build_object('id',key)) then
            raise check_violation using message='Invalid gallery entry';
        end if;
        if key = any(array['original:ab8f2798-749d-4c54-a3ba-a6488179292d','original:d82146f0-77ce-4afa-82f8-bd1eba788ad4',
            'original:fullsizerender-1','original:fullsizerender','original:image','original:img-0098','original:img-0199',
            'original:img-1303','original:img-1421','original:img-1438','original:img-1512','original:img-1541',
            'original:img-1620','original:img-1626','original:img-1657','original:img-1786']) then
            details := '{}';
        else
            select jsonb_build_object('width',a.width,'height',a.height,'kind',
                case when a.duration is not null then 'video' when m.content_type='image/gif' then 'gif' else 'image' end)
                into details from public.mybrain_media m join mybrain_private.gallery_assets a using(id)
                where m.id::text=key and m.state='ready' and m.removal_state='active';
            if not found then raise check_violation using message='Gallery item unavailable'; end if;
        end if;
        selection := selection || jsonb_build_array(details || jsonb_build_object(
            'id',key,'description',item->>'description','frontpage',item->'frontpage'));
    end loop;
    update public.mybrain_media m set revision=m.revision+1,
        ever_public=m.ever_public or (p_publish and selection @> jsonb_build_array(jsonb_build_object('id',m.id)))
        where m.id::text in (select value->>'id' from jsonb_array_elements(
            selection || coalesce(g.draft,'[]') || coalesce(g.live,'[]')));
    update mybrain_private.gallery set draft=selection, live=case when p_publish then selection else live end,
        revision=g.revision+1
        where singleton=g.singleton;
    return g.revision+1;
end;
$$;

commit;
