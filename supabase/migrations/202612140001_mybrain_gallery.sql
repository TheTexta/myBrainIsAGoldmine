begin;

-- NULL means the bundled collection. [] is an explicitly empty selection.
create table mybrain_private.gallery (
    singleton boolean primary key default true check(singleton),
    revision bigint not null default 0,
    draft jsonb,
    live jsonb
);
insert into mybrain_private.gallery(singleton) values(true);

-- Only the server inspecting a sealed original can certify its dimensions and
-- duration. A small still frame stays private until that item is published.
create table mybrain_private.gallery_assets (
    id uuid primary key references public.mybrain_media(id),
    width integer not null check(width > 0),
    height integer not null check(height > 0),
    duration double precision check(duration > 0 and duration <= 30),
    poster text check(length(poster) <= 524288)
);
alter table mybrain_private.gallery enable row level security;
alter table mybrain_private.gallery_assets enable row level security;
revoke all on mybrain_private.gallery, mybrain_private.gallery_assets from public, anon, authenticated, service_role;

create function public.mybrain_prepare_gallery_asset(p_id uuid, p_sha256 text, p_width integer, p_height integer,
    p_duration double precision, p_poster text) returns void
language plpgsql security definer set search_path = '' as $$
begin
    perform pg_advisory_xact_lock(hashtextextended('mybrain-media-references',0));
    if not exists(select from public.mybrain_media where id=p_id and sha256=p_sha256
        and state='ready' and removal_state='active'
        and (content_type like 'video/%') = (p_duration is not null)
        and (content_type like 'video/%' or content_type='image/gif') = (p_poster is not null)) then
        raise check_violation using message='Invalid gallery media';
    end if;
    insert into mybrain_private.gallery_assets values(p_id,p_width,p_height,p_duration,p_poster)
        on conflict(id) do nothing;
end;
$$;

create function public.mybrain_edit_gallery() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
    if not exists(select from public.mybrain_editors where user_id=auth.uid()) then
        raise insufficient_privilege using message='Editorial access required';
    end if;
    return (select jsonb_build_object('revision',revision,'draft',draft,'unpublished',draft is distinct from live,
        'uploads', (select coalesce(jsonb_agg(jsonb_build_object('id',m.id,'type',m.content_type,
            'prepared',a.id is not null) order by m.created_at desc,m.id),'[]')
            from public.mybrain_media m left join mybrain_private.gallery_assets a using(id)
            where m.state='ready' and m.removal_state='active'))
        from mybrain_private.gallery);
end;
$$;

create function public.mybrain_save_gallery(p_revision bigint, p_items jsonb, p_publish boolean) returns bigint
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
        revision=g.revision+1;
    return g.revision+1;
end;
$$;

create function public.mybrain_public_gallery() returns jsonb
language sql stable security definer set search_path = '' as $$
    select jsonb_build_object('items',live) from mybrain_private.gallery;
$$;
create function public.mybrain_gallery_poster(p_id uuid) returns text
language sql stable security definer set search_path = '' as $$
    select a.poster from mybrain_private.gallery_assets a, mybrain_private.gallery g
    where a.id=p_id and g.live @> jsonb_build_array(jsonb_build_object('id',p_id));
$$;

create or replace function public.mybrain_public_media(p_id uuid)
returns table(object_key text, content_type text, size_bytes bigint, sha256 text)
language sql stable security definer set search_path = '' as $$
    select m.object_key, m.content_type, m.size_bytes, m.sha256
    from public.mybrain_media m where m.id=p_id and m.state='ready' and m.removal_state='active'
        and (exists (select from public.mybrain_publication_media pm
            join public.mybrain_publications p on p.id=pm.post_id where pm.media_id=m.id and p.state='published')
        or exists(select from mybrain_private.gallery where live @> jsonb_build_array(jsonb_build_object('id',p_id))));
$$;

-- Both inventory and the locked delete claim call this guard.
alter function mybrain_private.media_removal_reason(public.mybrain_media) rename to non_gallery_removal_reason;
create function mybrain_private.media_removal_reason(m public.mybrain_media) returns text
language sql stable set search_path = '' as $$
    select case when live @> jsonb_build_array(jsonb_build_object('id',m.id)) then 'Used by the published gallery'
        when draft @> jsonb_build_array(jsonb_build_object('id',m.id)) then 'Used by the gallery draft'
        else mybrain_private.non_gallery_removal_reason(m) end from mybrain_private.gallery;
$$;
create function mybrain_private.forget_gallery_asset() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
    delete from mybrain_private.gallery_assets where id=new.id;
    return new;
end;
$$;
create trigger mybrain_forget_gallery_asset after update of removal_state on public.mybrain_media
    for each row when (new.removal_state='deleted') execute function mybrain_private.forget_gallery_asset();

revoke all on function public.mybrain_prepare_gallery_asset(uuid,text,integer,integer,double precision,text),
    public.mybrain_edit_gallery(), public.mybrain_save_gallery(bigint,jsonb,boolean),
    public.mybrain_public_gallery(), public.mybrain_gallery_poster(uuid),
    mybrain_private.media_removal_reason(public.mybrain_media), mybrain_private.forget_gallery_asset()
    from public,anon,authenticated,service_role;
grant execute on function public.mybrain_prepare_gallery_asset(uuid,text,integer,integer,double precision,text) to service_role;
grant execute on function public.mybrain_edit_gallery(), public.mybrain_save_gallery(bigint,jsonb,boolean) to authenticated;
grant execute on function public.mybrain_public_gallery(), public.mybrain_gallery_poster(uuid) to anon,authenticated;
commit;
