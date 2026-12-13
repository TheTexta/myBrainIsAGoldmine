begin;

-- Existing records have incomplete publication/derivative history. Never infer
-- that an unreferenced old upload is safe to destroy.
alter table public.mybrain_media
    add column revision bigint not null default 0 check (revision >= 0),
    add column ownership_verified boolean not null default false,
    add column storage_scope text check(storage_scope is null or storage_scope ~ '^[a-f0-9]{64}$'),
    add column ever_public boolean not null default true,
    add column removal_state text not null default 'active' check (removal_state in ('active','deleting','deleted')),
    add column upload_expires_at timestamptz,
    add column delete_operation uuid,
    add column removal_started_at timestamptz,
    add column deleted_at timestamptz,
    add column deleted_by uuid;

create table mybrain_private.media_jobs (
    id uuid primary key,
    media_id uuid not null references public.mybrain_media(id),
    started_at timestamptz not null default now(),
    finished_at timestamptz
);
create index mybrain_media_jobs_running on mybrain_private.media_jobs(media_id) where finished_at is null;
alter table mybrain_private.media_jobs enable row level security;
revoke all on mybrain_private.media_jobs from public, anon, authenticated, service_role;
create table mybrain_private.media_removal_control (
    singleton boolean primary key default true check(singleton),
    enabled boolean not null default false
);
insert into mybrain_private.media_removal_control(singleton) values(true);
alter table mybrain_private.media_removal_control enable row level security;
revoke all on mybrain_private.media_removal_control from public,anon,authenticated,service_role;

create function mybrain_private.media_reference(document jsonb, id uuid) returns boolean
language plpgsql immutable set search_path = '' as $$
declare value text := lower(document::text); code integer;
begin
    -- Include nested images, links and same-origin absolute URLs, not just image
    -- props, including percent-encoded UUID characters accepted by URL routing.
    foreach code in array array[45,48,49,50,51,52,53,54,55,56,57,65,66,67,68,69,70,97,98,99,100,101,102] loop
        value := replace(value,'%'||to_hex(code),lower(chr(code)));
    end loop;
    return coalesce(strpos(value,id::text)>0,false);
end;
$$;
create function mybrain_private.media_lock() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
    perform pg_advisory_xact_lock(hashtextextended('mybrain-media-references',0));
    return null;
end;
$$;
create trigger mybrain_drafts_media_lock before insert or update or delete on public.mybrain_drafts
    for each statement execute function mybrain_private.media_lock();
create trigger mybrain_publications_media_lock before insert or update or delete on public.mybrain_publications
    for each statement execute function mybrain_private.media_lock();

create function mybrain_private.guard_media_references() returns trigger
language plpgsql security definer set search_path = '' as $$
declare m public.mybrain_media; new_document jsonb; old_document jsonb; is_public boolean := false;
begin
    if tg_op <> 'DELETE' then new_document := new.document; end if;
    if tg_op <> 'INSERT' then old_document := old.document; end if;
    if tg_table_name = 'mybrain_publications' and tg_op <> 'DELETE' then is_public := new.state = 'published'; end if;
    for m in select * from public.mybrain_media
        where mybrain_private.media_reference(new_document,id) or mybrain_private.media_reference(old_document,id)
        order by id for update loop
        if mybrain_private.media_reference(new_document,m.id) and m.removal_state <> 'active' then
            raise serialization_failure using message = 'Referenced media is being removed or was deleted';
        end if;
        update public.mybrain_media set revision = revision + 1,
            ever_public = ever_public or (is_public and mybrain_private.media_reference(new_document,m.id)) where id=m.id;
    end loop;
    if tg_op = 'DELETE' then return old; end if;
    return new;
end;
$$;
create trigger mybrain_draft_media_guard before insert or update or delete on public.mybrain_drafts
    for each row execute function mybrain_private.guard_media_references();
create trigger mybrain_publication_media_guard before insert or update or delete on public.mybrain_publications
    for each row execute function mybrain_private.guard_media_references();

create function mybrain_private.media_removal_reason(m public.mybrain_media) returns text
language plpgsql stable set search_path = '' as $$
begin
    if m.removal_state = 'deleted' then return 'Permanently removed; audit retained'; end if;
    if m.removal_state <> 'active' then return 'Removal incomplete or uncertain; operator review required'; end if;
    if not m.ownership_verified then return 'Ownership and historical derivative information are incomplete'; end if;
    if m.ever_public then return 'Previously published; native derivatives cannot be verified or purged here'; end if;
    if m.state <> 'ready' then return 'Upload is pending or incomplete'; end if;
    if m.upload_expires_at is null or m.upload_expires_at >= now() then return 'An upload capability may still write this file'; end if;
    if m.upload_key <> ('incoming/' || m.id::text)
        or m.object_key <> ('originals/' || m.id::text || (case m.content_type
            when 'image/jpeg' then '.jpg' when 'image/png' then '.png' when 'image/gif' then '.gif' when 'image/webp' then '.webp' else '' end))
        or m.sha256 is null or m.storage_scope is null then return 'Recorded storage ownership is incomplete'; end if;
    if exists (select 1 from mybrain_private.media_jobs where media_id=m.id and finished_at is null) then
        return 'An upload job is running or has an uncertain outcome';
    end if;
    if exists (select 1 from public.mybrain_drafts where mybrain_private.media_reference(document,m.id))
        or exists (select 1 from public.mybrain_publications where mybrain_private.media_reference(document,m.id))
        or exists (select 1 from public.mybrain_publication_media where media_id=m.id) then
        return 'Used by a saved draft or publication';
    end if;
    -- The current editor has no revision history table. Preserve all files if a
    -- privileged/malformed document prevents complete inspection.
    if exists (select 1 from public.mybrain_drafts where document is not null
        and not mybrain_private.valid_document(document))
        or exists (select 1 from public.mybrain_publications where document is not null
        and not mybrain_private.valid_document(document)) then
        return 'Saved reference information is incomplete or ambiguous';
    end if;
    if not exists(select 1 from mybrain_private.media_removal_control where enabled) then
        return 'Removal disabled pending verified rollout and storage configuration';
    end if;
    return null;
end;
$$;

create function public.mybrain_media_inventory() returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
    if auth.uid() is null or not exists (select 1 from public.mybrain_editors where user_id=auth.uid()) then
        raise insufficient_privilege using message='Editorial access required';
    end if;
    perform pg_advisory_xact_lock(hashtextextended('mybrain-media-references',0));
    return coalesce((select jsonb_agg(to_jsonb(m) || jsonb_build_object(
        'blockedReason',mybrain_private.media_removal_reason(m),
        'uses', (select coalesce(jsonb_agg(jsonb_build_object('id',id,'title',title,'source',source)),'[]') from (
            select id,title,'Saved draft' as source from public.mybrain_drafts where mybrain_private.media_reference(document,m.id)
            union all select id,title,'Publication' from public.mybrain_publications where mybrain_private.media_reference(document,m.id)
        ) uses)) order by m.created_at desc,m.id) from public.mybrain_media m),'[]');
end;
$$;

create or replace function public.mybrain_reserve_media(p_id uuid, p_size bigint, p_type text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v public.mybrain_media; extension text;
begin
    if auth.uid() is null or not exists (select 1 from public.mybrain_editors where user_id=auth.uid()) then
        raise insufficient_privilege using message='Editorial access required';
    end if;
    extension := case p_type when 'image/jpeg' then 'jpg' when 'image/png' then 'png' when 'image/gif' then 'gif' when 'image/webp' then 'webp' end;
    if extension is null then raise check_violation using message='Unsupported image type'; end if;
    insert into public.mybrain_media(id,upload_key,object_key,content_type,size_bytes,revision,ownership_verified,ever_public,upload_expires_at)
        values(p_id,'incoming/'||p_id::text,'originals/'||p_id::text||'.'||extension,p_type,p_size,1,false,false,now()+interval '11 minutes')
        returning * into v;
    return to_jsonb(v);
end;
$$;

create function public.mybrain_attest_media_ownership(p_id uuid,p_storage_scope text) returns void
language plpgsql security definer set search_path = '' as $$
begin
    perform pg_advisory_xact_lock(hashtextextended('mybrain-media-references',0));
    update public.mybrain_media set ownership_verified=true,storage_scope=p_storage_scope,revision=revision+1
        where id=p_id and revision=1 and state='pending' and removal_state='active' and not ownership_verified and not ever_public
        and p_storage_scope ~ '^[a-f0-9]{64}$';
    if not found then raise serialization_failure using message='Reservation changed'; end if;
end;
$$;
create function public.mybrain_media_upload_lease(p_id uuid,p_expires_at timestamptz) returns void
language plpgsql security definer set search_path = '' as $$
begin
    if auth.uid() is null or not exists (select 1 from public.mybrain_editors where user_id=auth.uid()) then
        raise insufficient_privilege using message='Editorial access required';
    end if;
    perform pg_advisory_xact_lock(hashtextextended('mybrain-media-references',0));
    update public.mybrain_media set upload_expires_at=greatest(upload_expires_at,p_expires_at),revision=revision+1
        where id=p_id and removal_state='active' and p_expires_at is not null;
    if not found then raise serialization_failure using message='Media changed'; end if;
end;
$$;
create function public.mybrain_begin_media_job(p_id uuid,p_job uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
    if auth.uid() is null or not exists (select 1 from public.mybrain_editors where user_id=auth.uid()) then
        raise insufficient_privilege using message='Editorial access required';
    end if;
    perform pg_advisory_xact_lock(hashtextextended('mybrain-media-references',0));
    update public.mybrain_media set revision=revision+1 where id=p_id and removal_state='active';
    if not found then raise serialization_failure using message='Media changed'; end if;
    insert into mybrain_private.media_jobs(id,media_id) values(p_job,p_id);
end;
$$;
-- Only the byte-verifying server can finish a job or attest object removal.
create function public.mybrain_finish_media_job(p_id uuid,p_job uuid,p_sha256 text) returns void
language plpgsql security definer set search_path = '' as $$
begin
    perform pg_advisory_xact_lock(hashtextextended('mybrain-media-references',0));
    if not exists(select 1 from mybrain_private.media_jobs where id=p_job and media_id=p_id and finished_at is null) then
        raise serialization_failure using message='Upload job changed';
    end if;
    update public.mybrain_media set state='ready',sha256=p_sha256,revision=revision+1 where id=p_id and removal_state='active';
    if not found then raise serialization_failure using message='Media changed'; end if;
    update mybrain_private.media_jobs set finished_at=now() where id=p_job;
end;
$$;
create function public.mybrain_claim_media_delete(p_id uuid,p_expected_revision bigint,p_operation uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare m public.mybrain_media;
begin
    if auth.uid() is null or not exists (select 1 from public.mybrain_editors where user_id=auth.uid()) then
        raise insufficient_privilege using message='Editorial access required';
    end if;
    perform pg_advisory_xact_lock(hashtextextended('mybrain-media-references',0));
    select * into strict m from public.mybrain_media where id=p_id for update;
    if p_expected_revision is null or p_operation is null or m.revision<>p_expected_revision
        or mybrain_private.media_removal_reason(m) is not null then
        raise serialization_failure using message='Media is changed, used, protected or uncertain';
    end if;
    update public.mybrain_media set removal_state='deleting',revision=revision+1,delete_operation=p_operation,
        removal_started_at=now(),deleted_by=auth.uid() where id=p_id returning * into m;
    return to_jsonb(m);
end;
$$;
create function public.mybrain_finish_media_delete(p_id uuid,p_operation uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
    perform pg_advisory_xact_lock(hashtextextended('mybrain-media-references',0));
    update public.mybrain_media set removal_state='deleted',revision=revision+1,deleted_at=now()
        where id=p_id and removal_state='deleting' and delete_operation=p_operation;
    if not found then raise serialization_failure using message='Removal changed'; end if;
end;
$$;

revoke all on function mybrain_private.media_reference(jsonb,uuid),mybrain_private.media_lock(),
    mybrain_private.guard_media_references(),mybrain_private.media_removal_reason(public.mybrain_media)
    from public,anon,authenticated,service_role;
revoke all on function public.mybrain_media_inventory(),public.mybrain_reserve_media(uuid,bigint,text),
    public.mybrain_media_upload_lease(uuid,timestamptz),public.mybrain_begin_media_job(uuid,uuid),
    public.mybrain_attest_media_ownership(uuid,text),
    public.mybrain_finish_media_job(uuid,uuid,text),public.mybrain_claim_media_delete(uuid,bigint,uuid),
    public.mybrain_finish_media_delete(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.mybrain_media_inventory(),public.mybrain_reserve_media(uuid,bigint,text),
    public.mybrain_media_upload_lease(uuid,timestamptz),public.mybrain_begin_media_job(uuid,uuid),
    public.mybrain_claim_media_delete(uuid,bigint,uuid) to authenticated;
grant execute on function public.mybrain_attest_media_ownership(uuid,text),
    public.mybrain_finish_media_job(uuid,uuid,text),public.mybrain_finish_media_delete(uuid,uuid) to service_role;

commit;
