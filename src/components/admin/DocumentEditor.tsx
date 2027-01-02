import { useEffect, useRef, useState, type FocusEvent, type KeyboardEvent } from 'react';
import { BlockNoteSchema, defaultBlockSpecs } from '@blocknote/core';
import { createReactBlockSpec, FormattingToolbarController, useCreateBlockNote } from '@blocknote/react';
import { BlockNoteView } from '@blocknote/mantine';
import { embedUrl, imageTypes, sharedMediaPath, videoTypes } from '../../lib/documents';
import { sharedUploadHint, sharedVideoTypes } from '../../lib/shared-upload';
import { importLegacyDocument } from '../../lib/import-legacy-document';
import { Action, Field } from '../../lib/shared-cms/react';
import SharedMediaLibrary, { type SharedMediaClient, type SharedUpload } from './SharedMediaLibrary';
import '@blocknote/core/fonts/inter.css';
import '@blocknote/mantine/style.css';

const createEmbed = createReactBlockSpec({
    type: 'embed', propSchema: { url: { default: '' } }, content: 'none',
}, {
    render: ({ block }) => <div className="editor-embed" contentEditable={false}>
        <strong>{embedUrl(block.props.url)?.includes('spotify') ? 'Spotify' : 'VideoPress'} embed</strong>
        <span>{block.props.url}</span>
    </div>,
});

const nativeVideo = defaultBlockSpecs.video;
const renderVideo: NonNullable<typeof nativeVideo.implementation.render> = function (block, editor) {
    if (!sharedMediaPath.test(block.props.url)) return nativeVideo.implementation.render!.call(this, block, editor);
    const dom = document.createElement('div');
    dom.className = 'editor-embed';
    dom.contentEditable = 'false';
    const label = document.createElement('span');
    label.textContent = `${block.props.name || 'Shared video'} · Play in Preview`;
    dom.append(label);
    return { dom };
};
const video = {
    ...nativeVideo,
    implementation: { ...nativeVideo.implementation, render: renderVideo },
};

const schema = BlockNoteSchema.create({ blockSpecs: {
    paragraph: defaultBlockSpecs.paragraph, heading: defaultBlockSpecs.heading,
    bulletListItem: defaultBlockSpecs.bulletListItem, numberedListItem: defaultBlockSpecs.numberedListItem,
    checkListItem: defaultBlockSpecs.checkListItem, quote: defaultBlockSpecs.quote,
    image: defaultBlockSpecs.image, video, divider: defaultBlockSpecs.divider, embed: createEmbed(),
} });

// Keep the stock toolbar's horizontal scrolling inside the viewport. Otherwise
// focusing an off-screen button pans the page and detaches its popup reference.
const formattingToolbarOptions = {
    elementProps: { style: { maxWidth: 'calc(100vw - 10px)', zIndex: 40 } },
    useFloatingOptions: { strategy: 'fixed' as const },
};

function revealLinkReference(trigger: HTMLElement | null) {
    const toolbar = trigger?.closest<HTMLElement>('.bn-formatting-toolbar');
    if (!trigger || !toolbar) return;
    // Reveal only the stock shortcut's reference, without moving focus/selection
    // or scrolling outer ancestors. BlockNote still handles the original key.
    const button = trigger.getBoundingClientRect(), strip = toolbar.getBoundingClientRect();
    const left = button.left < strip.left + 3 ? button.left - strip.left - 3 : Math.max(0, button.right - strip.right + 3);
    if (left) toolbar.scrollBy({ left, behavior: 'instant' });
}

function revealLinkTrigger(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== 'k' || !(event.ctrlKey || event.metaKey) || event.altKey
        || !(event.target instanceof Element) || !event.target.closest('.bn-editor[contenteditable="true"]')) return;
    revealLinkReference(event.currentTarget.querySelector('.bn-formatting-toolbar [data-test="createLink"]'));
}

function revealFocusedLink(event: FocusEvent<HTMLDivElement>) {
    if (!(event.target instanceof HTMLInputElement)) return;
    const dialog = event.target.closest('.bn-form-popover[role="dialog"]');
    const trigger = event.currentTarget.querySelector<HTMLElement>('.bn-formatting-toolbar [data-test="createLink"]');
    // Shift+Tab can return after Tab revealed an earlier toolbar button.
    if (dialog && trigger?.getAttribute('aria-controls') === dialog.id) revealLinkReference(trigger);
}

interface Props {
    initialContent: unknown;
    legacyHtml: string | null;
    disabled: boolean;
    onChange: (document: unknown) => void;
    uploadFile: (file: File) => Promise<string>;
    resolveFileUrl: (url: string) => Promise<string>;
    onError: (message: string) => void;
    sharedMedia: SharedMediaClient | null;
    sharedBusy: boolean;
    uploadShared: SharedUpload;
}

export default function DocumentEditor({ initialContent, legacyHtml, disabled, onChange, uploadFile, resolveFileUrl, onError, sharedMedia, sharedBusy, uploadShared }: Props) {
    const [embed, setEmbed] = useState('');
    const [libraryOpen, setLibraryOpen] = useState(false);
    const tools = useRef<HTMLDetailsElement>(null);
    const [theme, setTheme] = useState<'light' | 'dark'>('light');
    useEffect(() => {
        const root = tools.current?.closest<HTMLElement>('.cms');
        if (!root) return;
        const system = window.matchMedia('(prefers-color-scheme: dark)');
        const update = () => {
            const choice = root.dataset.cmsTheme;
            setTheme(choice === 'light' || choice === 'dark' ? choice : system.matches ? 'dark' : 'light');
        };
        const observer = new MutationObserver(update);
        observer.observe(root, { attributeFilter: ['data-cms-theme'] });
        system.addEventListener('change', update);
        update();
        return () => { observer.disconnect(); system.removeEventListener('change', update); };
    }, []);
    const [importing, setImporting] = useState(Boolean(legacyHtml && !initialContent));
    const editor = useCreateBlockNote({ schema,
        domAttributes: { editor: { 'aria-label': 'Entry content' } },
        initialContent: initialContent ? initialContent as typeof schema.PartialBlock[] : undefined,
        uploadFile, resolveFileUrl,
    });

    useEffect(() => {
        if (!legacyHtml || initialContent) return;
        let cancelled = false;
        const importOriginal = async () => {
            const blocks = importLegacyDocument(legacyHtml, window.location.origin, (html) => editor.tryParseHTMLToBlocks(html));
            if (cancelled) return;
            editor.replaceBlocks(editor.document, blocks);
            onChange(editor.document);
            setImporting(false);
        };
        void importOriginal().catch(() => { if (!cancelled) { onError('The original could not be imported. Reload this entry to try again; the live version is unchanged.'); setImporting(false); } });
        return () => { cancelled = true; };
        // Each entry mounts its own editor; imported content is initialized once.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [editor]);

    async function insertUpload(input: HTMLInputElement, type: 'image' | 'video') {
        const file = input.files?.[0];
        input.value = '';
        if (!file) return;
        if (!file.type.startsWith(`${type}/`)) { onError(`Choose ${type === 'video' ? 'a video' : 'an image'} file.`); return; }
        try {
            const url = await uploadFile(file);
            insertMedia(type, url, file.name);
        } catch (failure) { onError(failure instanceof Error ? failure.message : 'The upload failed. Try again.'); }
    }

    function insertMedia(type: 'image' | 'video', url: string, name: string) {
        editor.insertBlocks([{ type, props: { url, name } }], editor.document.at(-1)!, 'after');
        onChange(editor.document);
    }

    return <>
        <details className="editor-tools" ref={tools}>
        <summary>Images, videos and embeds</summary>
        <p className="admin-copy">{sharedMedia ? sharedUploadHint : 'Images up to 20 MiB. Videos up to 100 MiB: MP4 (H.264) or WebM (VP8 or VP9).'}</p>
        <div className="upload-fields">
        {(['image', 'video'] as const).map(type => <Field key={type} label={`Upload ${type}`}>
            <input id={`${type}-upload`} type="file" accept={(type === 'image' ? imageTypes : sharedMedia ? sharedVideoTypes : videoTypes).join(',')} disabled={disabled || importing || sharedBusy}
                onChange={event => void insertUpload(event.currentTarget, type)} />
        </Field>)}
        </div>
        {sharedMedia && <details className="shared-media-tools" onToggle={event => setLibraryOpen(event.currentTarget.open)}>
            <summary>Shared media library</summary>
            {libraryOpen && <SharedMediaLibrary client={sharedMedia} disabled={disabled || importing || sharedBusy} upload={uploadShared}
                onInsert={asset => insertMedia(asset.kind === 'video' ? 'video' : 'image', `/dextery-media/${asset.id}`, asset.filename)} />}
        </details>}
        <form className="embed-form" onSubmit={(event) => {
            event.preventDefault();
            const url = embedUrl(embed);
            if (!url) { onError('Use a Spotify track, album, playlist, episode, or VideoPress embed URL.'); return; }
            editor.insertBlocks([{ type: 'embed', props: { url } }], editor.getTextCursorPosition().block, 'after');
            setEmbed(''); onChange(editor.document); editor.focus();
        }}>
            <Field label="Music or video URL"><input id="embed-url" type="url" value={embed} disabled={disabled || importing} onChange={(event) => setEmbed(event.target.value)} placeholder="Spotify or VideoPress" /></Field>
            <Action type="submit" disabled={disabled || importing || !embed}>Insert embed</Action>
        </form>
        </details>
        {importing && <p className="admin-copy" role="status">Importing the original writing…</p>}
        <div className="writing-surface" onKeyDownCapture={revealLinkTrigger} onFocusCapture={revealFocusedLink}>
            <BlockNoteView editor={editor} theme={theme} editable={!importing && !disabled} onChange={() => onChange(editor.document)} formattingToolbar={false}>
                <FormattingToolbarController floatingUIOptions={formattingToolbarOptions} />
            </BlockNoteView>
        </div>
    </>;
}
