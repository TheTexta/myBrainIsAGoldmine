begin;

-- Keep hidden publication identities after removing their working content. In
-- particular, a missing legacy identity must never restore the archived entry.
alter table public.mybrain_publications drop constraint mybrain_publications_id_fkey;

-- Content-free audit/identity reservation. No title, document, media or user FK:
-- removing an Auth account must not free a deleted post's stable identity.
create table mybrain_private.deleted_posts (
    id uuid primary key references public.mybrain_publications(id),
    revision bigint not null check (revision > 0),
    deleted_at timestamptz not null default now(),
    deleted_by uuid not null
);
alter table mybrain_private.deleted_posts enable row level security;
revoke all on mybrain_private.deleted_posts from public, anon, authenticated, service_role;

create or replace function public.mybrain_save_draft(p_id uuid, p_expected_revision bigint, p_title text, p_document jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v public.mybrain_drafts;
begin
    if auth.uid() is null or not exists (select 1 from public.mybrain_editors where user_id = auth.uid()) then
        raise insufficient_privilege using message = 'Editorial access required';
    end if;
    if p_id is null or p_expected_revision is null or p_expected_revision < 0
        or p_title is null or length(btrim(p_title)) not between 1 and 200
        or not mybrain_private.valid_document(p_document) then
        raise check_violation using message = 'Invalid draft';
    end if;
    -- Same lock as deletion, including creation/retry with expected revision 0.
    perform pg_advisory_xact_lock(hashtextextended(p_id::text, 0));
    if exists (select 1 from mybrain_private.deleted_posts where id = p_id) then
        raise serialization_failure using message = 'Entry permanently deleted; this identity cannot be reused';
    end if;
    select * into v from public.mybrain_drafts where id = p_id for update;
    if not found then
        if p_expected_revision <> 0 then raise serialization_failure using message = 'Draft changed; reload before saving'; end if;
        insert into public.mybrain_drafts(id, position, title, document, revision)
            values (p_id, -(extract(epoch from clock_timestamp()) * 1000)::bigint, btrim(p_title), p_document, 1)
            returning * into v;
    else
        if v.revision <> p_expected_revision then raise serialization_failure using message = 'Draft changed; reload before saving'; end if;
        update public.mybrain_drafts set title = btrim(p_title), document = p_document,
            revision = revision + 1, updated_at = now() where id = p_id returning * into v;
    end if;
    return to_jsonb(v);
end;
$$;

create function public.mybrain_delete_post(p_id uuid, p_expected_revision bigint, p_confirmation_title text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v public.mybrain_drafts;
begin
    if auth.uid() is null or not exists (select 1 from public.mybrain_editors where user_id = auth.uid()) then
        raise insufficient_privilege using message = 'Editorial access required';
    end if;
    if p_id is null or p_expected_revision is null or p_expected_revision < 0 or p_confirmation_title is null then
        raise check_violation using message = 'Invalid deletion';
    end if;
    perform pg_advisory_xact_lock(hashtextextended(p_id::text, 0));
    -- Publish/hide also lock this row; a concurrent publication cannot bypass
    -- hide-first, and saves/deletes cannot race to recreate a removed draft.
    select * into strict v from public.mybrain_drafts where id = p_id for update;
    if v.revision <> p_expected_revision or v.title is distinct from p_confirmation_title then
        raise serialization_failure using message = 'Draft changed; reload before deleting';
    end if;
    if exists (select 1 from public.mybrain_publications where id = p_id and state <> 'hidden') then
        raise check_violation using message = 'Unpublish the entry before deleting';
    end if;
    insert into public.mybrain_publications(id, legacy_key, group_index, position, state)
        values (v.id, v.legacy_key, v.group_index, v.position, 'hidden')
        on conflict (id) do update set state = 'hidden', title = null, document = null;
    delete from public.mybrain_publication_media where post_id = p_id;
    insert into mybrain_private.deleted_posts(id, revision, deleted_by)
        values (p_id, v.revision + 1, auth.uid());
    -- There is no saved revision-history table: the draft is the only working
    -- content. Retain publication timestamps, audit identity and every media row.
    delete from public.mybrain_drafts where id = p_id;
    return jsonb_build_object('id', p_id, 'deleted', true);
end;
$$;

revoke all on function public.mybrain_save_draft(uuid,bigint,text,jsonb),
    public.mybrain_delete_post(uuid,bigint,text) from public, anon, authenticated;
revoke all on function public.mybrain_delete_post(uuid,bigint,text) from service_role;
grant execute on function public.mybrain_save_draft(uuid,bigint,text,jsonb),
    public.mybrain_delete_post(uuid,bigint,text) to authenticated;

commit;
