begin;

alter table public.mybrain_publications add column shared_media jsonb not null default '{}'::jsonb
    check (jsonb_typeof(shared_media) = 'object' and (state = 'published' or shared_media = '{}'::jsonb));

create table public.mybrain_shared_post_operations (
    id uuid primary key,
    post_id uuid not null,
    asset_ids uuid[] not null check (cardinality(asset_ids) > 0),
    state text not null default 'preparing' check (state in ('preparing', 'live', 'retired')),
    created_at timestamptz not null default now()
);
create unique index mybrain_shared_post_one_live on public.mybrain_shared_post_operations(post_id) where state = 'live';
create index mybrain_shared_post_cleanup on public.mybrain_shared_post_operations(state, created_at) where state <> 'live';
alter table public.mybrain_shared_post_operations enable row level security;
revoke all on public.mybrain_shared_post_operations from public, anon, authenticated;
grant select, insert, update, delete on public.mybrain_shared_post_operations to service_role;

create or replace function mybrain_private.valid_document(document jsonb) returns boolean
language plpgsql immutable set search_path = '' as $$
declare stack jsonb[]; current_item jsonb; block jsonb; inline_item jsonb; linked_text jsonb;
    prop record; depth integer; block_count integer := 0;
begin
    if document is null or jsonb_typeof(document) <> 'array' or jsonb_array_length(document) = 0
        or octet_length(document::text) > 1048576 then return false; end if;
    stack := array[jsonb_build_object('nodes', document, 'depth', 0)];
    while cardinality(stack) > 0 loop
        current_item := stack[cardinality(stack)];
        stack := stack[1:cardinality(stack)-1];
        depth := (current_item->>'depth')::integer;
        if depth > 12 or jsonb_array_length(current_item->'nodes') > 5000 then return false; end if;
        for block in select value from jsonb_array_elements(current_item->'nodes') loop
            block_count := block_count + 1;
            if block_count > 5000 or jsonb_typeof(block) <> 'object'
                or block->>'type' is null or block->>'type' not in
                ('paragraph','heading','bulletListItem','numberedListItem','checkListItem','quote','image','video','embed','divider') then return false; end if;
            if block->>'type' = 'video' and coalesce(block #>> '{props,url}', '') !~
                '^/(media|dextery-media)/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$' then return false; end if;
            if block ? 'id' and (jsonb_typeof(block->'id') <> 'string' or mybrain_private.js_length(block->>'id') > 100) then return false; end if;
            if block ? 'props' then
                if jsonb_typeof(block->'props') <> 'object' then return false; end if;
                for prop in select key, value from jsonb_each(block->'props') loop
                    if mybrain_private.js_length(prop.key) > 64 or jsonb_typeof(prop.value) not in ('string','number','boolean') then return false; end if;
                    if jsonb_typeof(prop.value) = 'string' and mybrain_private.js_length(prop.value #>> '{}') > 4096 then return false; end if;
                    if jsonb_typeof(prop.value) = 'number' and abs((prop.value #>> '{}')::numeric) > 1.7976931348623157e308 then return false; end if;
                end loop;
            end if;
            if block ? 'content' then
                if jsonb_typeof(block->'content') <> 'array' or jsonb_array_length(block->'content') > 5000 then return false; end if;
                for inline_item in select value from jsonb_array_elements(block->'content') loop
                    if inline_item->>'type' = 'text' then
                        if not mybrain_private.valid_text(inline_item) then return false; end if;
                    elsif inline_item->>'type' = 'link' then
                        if jsonb_typeof(inline_item->'href') is distinct from 'string' or mybrain_private.js_length(inline_item->>'href') > 2048
                            or jsonb_typeof(inline_item->'content') is distinct from 'array' then return false; end if;
                        if jsonb_array_length(inline_item->'content') > 1000 then return false; end if;
                        for linked_text in select value from jsonb_array_elements(inline_item->'content') loop
                            if not mybrain_private.valid_text(linked_text) then return false; end if;
                        end loop;
                    else return false;
                    end if;
                end loop;
            end if;
            if block ? 'children' then
                if jsonb_typeof(block->'children') <> 'array' then return false; end if;
                stack := array_append(stack, jsonb_build_object('nodes', block->'children', 'depth', depth + 1));
            end if;
        end loop;
    end loop;
    return true;
end;
$$;

create function mybrain_private.commit_post(
    p_id uuid, p_expected_revision bigint, p_action text, p_operation uuid, p_sources jsonb, p_trusted boolean
) returns jsonb language plpgsql set search_path = '' as $$
declare v public.mybrain_drafts; ref record; media_ids uuid[] := '{}'; shared_ids uuid[] := '{}';
    media_id uuid; planned uuid[]; shared_paths text[] := '{}';
begin
    if p_id is null or p_expected_revision is null or p_expected_revision < 0 then
        raise check_violation using message = 'Invalid revision';
    end if;
    select * into strict v from public.mybrain_drafts where id = p_id for update;
    if v.revision <> p_expected_revision then raise serialization_failure using message = 'Draft changed; reload before publishing'; end if;
    if p_action is null or p_action not in ('publish', 'hide') or jsonb_typeof(p_sources) is distinct from 'object' then
        raise check_violation using message = 'Invalid action';
    end if;
    if not p_trusted and exists (select 1 from public.mybrain_publications where id = p_id and shared_media <> '{}'::jsonb) then
        raise insufficient_privilege using message = 'Manage shared media through the site editor';
    end if;
    if p_action = 'publish' then
        if not mybrain_private.valid_document(v.document) then raise check_violation using message = 'Import and save a valid document before publishing'; end if;
        for ref in
            with recursive blocks(node) as (
                select value from jsonb_array_elements(v.document)
                union all
                select child.value from blocks cross join lateral jsonb_array_elements(node->'children') child
            )
            select distinct node->>'type' as kind, node #>> '{props,url}' as url from blocks
                where node->>'type' in ('image','video')
                  and (node #>> '{props,url}' like '/media/%' or node #>> '{props,url}' like '/dextery-media/%')
        loop
            if ref.url ~ '^/dextery-media/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$' then
                if not p_trusted or not (p_sources ? ref.url) or ref.url = any(shared_paths)
                    or jsonb_typeof(p_sources #> array[ref.url,'playbackUrl']) is distinct from 'string' then
                    raise check_violation using message = 'Shared media is not ready to publish';
                end if;
                shared_paths := array_append(shared_paths, ref.url);
                shared_ids := array_append(shared_ids, substring(ref.url from 16)::uuid);
                continue;
            end if;
            if ref.url !~ '^/media/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$' then
                raise check_violation using message = 'Invalid media reference';
            end if;
            media_id := substring(ref.url from 8)::uuid;
            if not exists (select 1 from public.mybrain_media m where m.id = media_id and m.state = 'ready'
                and m.removal_state = 'active' and split_part(m.content_type,'/',1) = ref.kind) then
                raise check_violation using message = 'Upload a matching file before publishing';
            end if;
            media_ids := array_append(media_ids, media_id);
        end loop;
    end if;
    if (select count(*) from jsonb_object_keys(p_sources)) <> cardinality(shared_paths)
        or (p_operation is null) <> (cardinality(shared_paths) = 0) then
        raise check_violation using message = 'Shared sources do not match saved draft';
    end if;
    if p_operation is not null then
        select asset_ids into planned from public.mybrain_shared_post_operations
            where id = p_operation and post_id = p_id and state = 'preparing' for update;
        if not found or not (planned @> shared_ids and planned <@ shared_ids) then
            raise serialization_failure using message = 'Shared media publication expired';
        end if;
    end if;
    if p_trusted then
        update public.mybrain_shared_post_operations set state = 'retired' where post_id = p_id and state = 'live';
        update public.mybrain_shared_post_operations set state = 'live' where id = p_operation;
    end if;
    update public.mybrain_drafts set revision = revision + 1, updated_at = now() where id = p_id;
    insert into public.mybrain_publications(id, legacy_key, group_index, position, state, title, document, published_at, shared_media)
        values (v.id, v.legacy_key, v.group_index, v.position,
            case when p_action = 'publish' then 'published' else 'hidden' end,
            case when p_action = 'publish' then v.title end,
            case when p_action = 'publish' then v.document end, now(), p_sources)
        on conflict (id) do update set state = excluded.state, title = excluded.title,
            document = excluded.document, published_at = excluded.published_at, shared_media = excluded.shared_media;
    delete from public.mybrain_publication_media where post_id = p_id;
    insert into public.mybrain_publication_media(post_id, media_id)
        select p_id, unnest(media_ids) on conflict do nothing;
    return jsonb_build_object('revision', v.revision + 1, 'state', case when p_action = 'publish' then 'published' else 'hidden' end);
end;
$$;
revoke all on function mybrain_private.commit_post(uuid,bigint,text,uuid,jsonb,boolean) from public, anon, authenticated, service_role;

create or replace function public.mybrain_publish(p_id uuid, p_expected_revision bigint, p_action text)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
    if auth.uid() is null or not exists (select 1 from public.mybrain_editors where user_id = auth.uid()) then
        raise insufficient_privilege using message = 'Editorial access required';
    end if;
    return mybrain_private.commit_post(p_id, p_expected_revision, p_action, null, '{}'::jsonb, false);
end;
$$;

create function public.mybrain_commit_shared_post(p_id uuid, p_expected_revision bigint, p_action text, p_operation uuid, p_sources jsonb)
returns jsonb language sql security definer set search_path = '' as $$
    select mybrain_private.commit_post(p_id, p_expected_revision, p_action, p_operation, p_sources, true)
$$;
revoke all on function public.mybrain_commit_shared_post(uuid,bigint,text,uuid,jsonb) from public, anon, authenticated;
grant execute on function public.mybrain_commit_shared_post(uuid,bigint,text,uuid,jsonb) to service_role;

commit;
