import { DownloadSimpleIcon, ImageIcon, XIcon } from '@phosphor-icons/react';
import type { Collaborator, ProjectVisibility, StageLayout } from '@repo/db/schema';
import { Button } from '@repo/ui/components/button';
import {
    Dialog,
    DialogBody,
    DialogClose,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle
} from '@repo/ui/components/dialog';
import { Field, fieldDescription } from '@repo/ui/components/field';
import { Input } from '@repo/ui/components/input';
import { SectionHead } from '@repo/ui/components/page-head';
import { ProjectImage } from '@repo/ui/components/project-image';
import { RadioGroup, RadioGroupItem } from '@repo/ui/components/radio-group';
import { Switch } from '@repo/ui/components/switch';
import { TagInput } from '@repo/ui/components/tag-input';
import { Textarea } from '@repo/ui/components/textarea';
import { useForm } from '@tanstack/react-form';
import { useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';

import { AssetLibrary } from '~/components/AssetLibrary';
import { AssetPreviewPortal, downloadAsset, isVideoAsset } from '~/components/AssetPreviewOverlay';
import { WallPresetPicker } from '~/components/WallPresetPicker';
import { assetPickerFilename } from '~/lib/mediaUtils';
import { z } from '~/lib/zod';
import {
    projectAssetsQueryOptions,
    projectTagSuggestionsQueryOptions
} from '~/server/projects.queries';

interface CreateProjectInput {
    name: string;
    authorOrganisation: string;
    description: string;
    tags: string[];
    visibility: ProjectVisibility;
    heroImages: string[];
    customControlUrl?: string;
    customRenderUrl?: string;
    customRenderCompat: boolean;
    customRenderProxy: boolean;
    collaborators: Collaborator[];
    /** Creation only: the wall format the project starts with. */
    layout?: StageLayout;
}

interface ProjectFormProps {
    projectId?: string;
    defaultValues?: Partial<CreateProjectInput>;
    onSubmit: (data: CreateProjectInput) => void;
    isSubmitting?: boolean;
    submitLabel?: string;
    autoSave?: boolean;
    autoSaveDelayMs?: number;
    /** Extra actions beside the submit button (creation: Cancel). */
    actions?: ReactNode;
}

function isValidHttpUrl(value: string): boolean {
    try {
        const parsed = new URL(value);
        return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
        return false;
    }
}

function isOptionalHttpUrl(value: string): boolean {
    const trimmed = value.trim();
    if (!trimmed) return true;
    return isValidHttpUrl(trimmed);
}

const httpUrl = z
    .string()
    .refine(isOptionalHttpUrl, 'Enter an address starting with http:// or https://.');

function errorOf(errors: ReadonlyArray<unknown>) {
    const text = errors
        .map((e) => (e as { message?: string } | undefined)?.message)
        .filter(Boolean)
        .join(', ');
    return text || undefined;
}

/**
 * A project's details (S02 creation, S04 overview): name, organisation, description, tags, Gallery
 * listing, Gallery images and custom addresses. On S04 it saves itself 1.2 s after a change and
 * says so ("Saving…", "Saved just now"); on S02 the submit button creates the project.
 */
export function ProjectForm({
    projectId,
    defaultValues,
    onSubmit,
    isSubmitting,
    submitLabel = 'Create project',
    autoSave = false,
    autoSaveDelayMs = 1200,
    actions
}: ProjectFormProps) {
    const [assetPickerOpen, setAssetPickerOpen] = useState(false);
    const [heroSelectionDraft, setHeroSelectionDraft] = useState<string[] | null>(null);
    const [heroPreview, setHeroPreview] = useState<{
        src: string;
        name: string;
        isVideo: boolean;
        blurhash?: string;
    } | null>(null);
    const [savedAt, setSavedAt] = useState<number | null>(null);
    const formRef = useRef<HTMLFormElement>(null);
    const wasSubmitting = useRef(false);
    const autoSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const lastSubmittedSignatureRef = useRef('');
    const { data: tagSuggestions = [] } = useQuery(projectTagSuggestionsQueryOptions());
    const { data: projectAssets = [] } = useQuery({
        ...projectAssetsQueryOptions(projectId || ''),
        enabled: Boolean(projectId)
    });

    useEffect(() => {
        if (wasSubmitting.current && !isSubmitting) setSavedAt(Date.now());
        wasSubmitting.current = !!isSubmitting;
    }, [isSubmitting]);

    const [start, setStart] = useState<'blank' | 'git'>('blank');
    const form = useForm({
        defaultValues: {
            name: '',
            authorOrganisation: '',
            description: '',
            tags: [] as string[],
            visibility: 'public' as ProjectVisibility,
            heroImages: [] as string[],
            customControlUrl: '',
            customRenderUrl: '',
            customRenderCompat: false,
            customRenderProxy: false,
            collaborators: [] as Collaborator[],
            layout: null as StageLayout | null,
            ...defaultValues
        },
        onSubmit: () => {
            onSubmit(getPayload());
        }
    });

    const getPayload = useCallback(
        (): CreateProjectInput => ({
            name: form.getFieldValue('name'),
            authorOrganisation: form.getFieldValue('authorOrganisation'),
            description: form.getFieldValue('description'),
            tags: form.getFieldValue('tags'),
            visibility: form.getFieldValue('visibility'),
            heroImages: form.getFieldValue('heroImages'),
            customControlUrl: form.getFieldValue('customControlUrl') || undefined,
            customRenderUrl: form.getFieldValue('customRenderUrl') || undefined,
            customRenderCompat: form.getFieldValue('customRenderCompat'),
            customRenderProxy: form.getFieldValue('customRenderProxy'),
            collaborators: form.getFieldValue('collaborators'),
            ...(projectId ? {} : { layout: form.getFieldValue('layout') ?? undefined })
        }),
        [form, projectId]
    );

    const submitNow = useCallback(() => {
        const payload = getPayload();
        const signature = JSON.stringify(payload);
        if (signature === lastSubmittedSignatureRef.current) return;
        lastSubmittedSignatureRef.current = signature;
        onSubmit(payload);
    }, [getPayload, onSubmit]);

    const flushAutoSave = useCallback(() => {
        if (autoSaveTimerRef.current) {
            clearTimeout(autoSaveTimerRef.current);
            autoSaveTimerRef.current = null;
        }
    }, []);

    const scheduleAutoSave = useCallback(() => {
        if (!autoSave) return;
        flushAutoSave();
        autoSaveTimerRef.current = setTimeout(() => {
            if (isSubmitting) return;
            submitNow();
        }, autoSaveDelayMs);
    }, [autoSave, autoSaveDelayMs, flushAutoSave, isSubmitting, submitNow]);

    useEffect(() => {
        lastSubmittedSignatureRef.current = JSON.stringify(getPayload());
    }, [getPayload]);

    useEffect(() => {
        return () => {
            flushAutoSave();
        };
    }, [flushAutoSave]);

    const normalizeHero = useCallback((value: string) => value.replace(/^\/api\/assets\//, ''), []);
    const toAssetSrc = useCallback((value: string) => {
        const trimmed = value.trim();
        if (!trimmed) return '';
        return trimmed.startsWith('/api/assets/') ? trimmed : `/api/assets/${trimmed}`;
    }, []);
    const findAssetByUrl = useCallback(
        (value: string) => {
            const normalized = normalizeHero(value);
            return projectAssets.find((asset) => normalizeHero(asset.url) === normalized);
        },
        [normalizeHero, projectAssets]
    );
    const getNormalizedHeroSelection = useCallback(
        () => form.getFieldValue('heroImages').map(normalizeHero),
        [form, normalizeHero]
    );

    const removeImage = (index: number) => {
        form.setFieldValue(
            'heroImages',
            form.getFieldValue('heroImages').filter((_, i) => i !== index)
        );
        scheduleAutoSave();
    };

    const toggleHeroImage = (assetUrl: string) => {
        const normalized = normalizeHero(assetUrl);
        const current = heroSelectionDraft ?? getNormalizedHeroSelection();
        const exists = current.includes(normalized);
        const next = exists ? current.filter((u) => u !== normalized) : [...current, normalized];
        setHeroSelectionDraft(next);
        form.setFieldValue('heroImages', next);
        scheduleAutoSave();
    };

    const text = (
        name: 'name' | 'authorOrganisation' | 'customControlUrl',
        label: string,
        opts: {
            placeholder?: string;
            help?: string;
            optional?: boolean;
            validator: z.ZodType<string, string>;
        }
    ) => (
        <form.Field name={name} validators={{ onChange: opts.validator }}>
            {(field) => {
                const error = errorOf(field.state.meta.errors);
                return (
                    <Field
                        id={field.name}
                        label={label}
                        optional={opts.optional}
                        help={opts.help}
                        error={error}
                    >
                        <Input
                            id={field.name}
                            value={field.state.value}
                            aria-required={!opts.optional}
                            aria-invalid={!!error}
                            aria-describedby={fieldDescription(field.name)}
                            onBlur={field.handleBlur}
                            onChange={(e) => {
                                field.handleChange(e.target.value);
                                scheduleAutoSave();
                            }}
                            placeholder={opts.placeholder}
                        />
                    </Field>
                );
            }}
        </form.Field>
    );

    return (
        <form
            ref={formRef}
            noValidate
            onSubmit={(e) => {
                e.preventDefault();
                e.stopPropagation();
                flushAutoSave();
                void form.handleSubmit().then(() => {
                    if (form.state.isValid) return;
                    // Errors show beside their fields: take the person to the first one.
                    requestAnimationFrame(() =>
                        formRef.current
                            ?.querySelector<HTMLElement>('[aria-invalid="true"]')
                            ?.focus()
                    );
                });
            }}
            className="flex flex-col gap-10"
        >
            <section aria-labelledby="project-details" className="flex flex-col gap-4">
                <SectionHead
                    id="project-details"
                    title="Details"
                    aside={
                        !autoSave ? (
                            'Fields not marked Optional are required.'
                        ) : (
                            <output aria-live="polite">
                                {isSubmitting ? 'Saving…' : savedAt ? 'Saved just now' : ''}
                            </output>
                        )
                    }
                />
                <div className="grid gap-4 md:grid-cols-2">
                    {text('name', 'Name', {
                        placeholder: 'Ocean heat content, 1955–2025',
                        // Prototype S02: a name and a format are all a new project needs.
                        help: projectId ? undefined : 'Everything else can wait.',
                        validator: z.string().min(1, 'Give the project a name.')
                    })}
                    {text('authorOrganisation', 'Organisation', {
                        placeholder: 'Department of Physics',
                        optional: true,
                        validator: z.string()
                    })}
                </div>
                {!projectId && (
                    <div className="flex flex-col gap-2">
                        <span id="project-start" className="font-medium">
                            Start from
                        </span>
                        {/* Templates wait for the decision on which layers become code templates. */}
                        <RadioGroup
                            aria-labelledby="project-start"
                            value={start}
                            onValueChange={(value) => setStart(value === 'git' ? 'git' : 'blank')}
                        >
                            <label className="flex items-center gap-3">
                                <RadioGroupItem value="blank" />
                                Blank
                            </label>
                            <label className="flex items-center gap-3">
                                <RadioGroupItem value="git" />
                                Push from your computer
                            </label>
                        </RadioGroup>
                        {start === 'git' && (
                            <p className="text-text-2">
                                Create the project, then push your code to its Git address. Versions
                                shows the commands.
                            </p>
                        )}
                    </div>
                )}
                <form.Field name="description">
                    {(field) => {
                        const error = errorOf(field.state.meta.errors);
                        return (
                            <Field id={field.name} label="Description" optional error={error}>
                                <Textarea
                                    id={field.name}
                                    value={field.state.value}
                                    aria-invalid={!!error}
                                    aria-describedby={fieldDescription(field.name)}
                                    onBlur={field.handleBlur}
                                    onChange={(e) => {
                                        field.handleChange(e.target.value);
                                        scheduleAutoSave();
                                    }}
                                    placeholder="What people see, and why it matters"
                                    rows={4}
                                />
                            </Field>
                        );
                    }}
                </form.Field>
                <form.Field name="tags">
                    {(field) => (
                        <Field
                            id="project-tags"
                            label="Tags"
                            optional
                            help="The Gallery shows the first three on each card."
                        >
                            <TagInput
                                value={field.state.value}
                                onValueChange={(next) => {
                                    field.handleChange(next);
                                    scheduleAutoSave();
                                }}
                                placeholder="Type a tag and press Enter"
                                suggestions={tagSuggestions}
                            />
                        </Field>
                    )}
                </form.Field>
                {!projectId && (
                    // Decision 104: a new project starts from one of the facility's wall formats.
                    <form.Field
                        name="layout"
                        validators={{
                            onChange: ({ value }) =>
                                value ? undefined : { message: 'Choose a wall format.' }
                        }}
                    >
                        {(field) => {
                            const error = errorOf(field.state.meta.errors);
                            return (
                                <div className="flex flex-col gap-1.5">
                                    <WallPresetPicker
                                        idPrefix="project-wall"
                                        label="Wall format"
                                        value={field.state.value}
                                        onChange={(layout) => field.handleChange(layout)}
                                        invalid={
                                            error ? fieldDescription('project-wall') : undefined
                                        }
                                    />
                                    {error && (
                                        <p
                                            id={fieldDescription('project-wall')}
                                            role="alert"
                                            className="font-medium text-err"
                                        >
                                            {error}
                                        </p>
                                    )}
                                </div>
                            );
                        }}
                    </form.Field>
                )}
            </section>

            <section aria-labelledby="project-listing" className="flex flex-col gap-3">
                <SectionHead id="project-listing" title="Gallery listing" />
                <form.Field name="visibility">
                    {(field) => (
                        <RadioGroup
                            aria-labelledby="project-listing"
                            value={field.state.value}
                            onValueChange={(value) => {
                                field.handleChange(value === 'public' ? 'public' : 'private');
                                scheduleAutoSave();
                            }}
                        >
                            <label className="flex items-start gap-3">
                                <RadioGroupItem value="public" className="mt-0.5" />
                                <span>
                                    <span className="block font-medium">Listed</span>
                                    <span className="block text-text-2">
                                        Anyone can find it in the Gallery once a release is
                                        published.
                                    </span>
                                </span>
                            </label>
                            <label className="flex items-start gap-3">
                                <RadioGroupItem value="private" className="mt-0.5" />
                                <span>
                                    <span className="block font-medium">Not listed</span>
                                    <span className="block text-text-2">
                                        Only the people on this project can open it.
                                    </span>
                                </span>
                            </label>
                        </RadioGroup>
                    )}
                </form.Field>
            </section>

            {projectId ? (
                <section aria-labelledby="project-images" className="flex flex-col gap-3">
                    <SectionHead
                        id="project-images"
                        title="Gallery images"
                        aside="Shown on the Gallery card, in this order"
                    />
                    <form.Field name="heroImages">
                        {(field) =>
                            field.state.value.length > 0 ? (
                                <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                                    {field.state.value.map((url, i) => {
                                        const asset = findAssetByUrl(url);
                                        const src = toAssetSrc(asset?.url ?? url);
                                        const name = asset?.name ?? normalizeHero(url);
                                        return (
                                            <li key={url} className="reveal-host relative">
                                                <button
                                                    type="button"
                                                    className="block w-full overflow-hidden rounded-stage focus-visible:outline-2 focus-visible:outline-accent"
                                                    aria-label={`Preview Gallery image ${i + 1}, ${name}`}
                                                    onClick={() =>
                                                        setHeroPreview({
                                                            src,
                                                            name,
                                                            isVideo: asset
                                                                ? isVideoAsset({
                                                                      name: asset.name,
                                                                      mimeType:
                                                                          asset.mimeType ??
                                                                          undefined
                                                                  })
                                                                : false,
                                                            blurhash: asset?.blurhash ?? undefined
                                                        })
                                                    }
                                                >
                                                    <ProjectImage
                                                        src={url}
                                                        alt=""
                                                        className="aspect-video w-full"
                                                        imgClassName="object-cover"
                                                    />
                                                </button>
                                                <span className="absolute top-1.5 left-1.5 rounded-ctl bg-scrim px-1.5 font-mono text-on-stage">
                                                    {i + 1}
                                                </span>
                                                <span className="reveal absolute top-1.5 right-1.5 flex gap-1">
                                                    <Button
                                                        type="button"
                                                        variant="secondary"
                                                        size="icon-sm"
                                                        aria-label={`Download original of ${name}`}
                                                        title="Download original"
                                                        onClick={() => downloadAsset(src, name)}
                                                    >
                                                        <DownloadSimpleIcon />
                                                    </Button>
                                                    <Button
                                                        type="button"
                                                        variant="secondary"
                                                        size="icon-sm"
                                                        aria-label={`Remove ${name} from the Gallery images`}
                                                        title="Remove"
                                                        onClick={() => removeImage(i)}
                                                    >
                                                        <XIcon />
                                                    </Button>
                                                </span>
                                            </li>
                                        );
                                    })}
                                </ul>
                            ) : (
                                <p className="text-text-2">
                                    No images yet. The Gallery shows a colour view made from the
                                    title.
                                </p>
                            )
                        }
                    </form.Field>
                    <div>
                        <Button
                            type="button"
                            variant="outline"
                            onClick={() => setAssetPickerOpen(true)}
                        >
                            <ImageIcon />
                            Choose from media
                        </Button>
                    </div>
                </section>
            ) : null}

            <section aria-labelledby="project-urls" className="flex flex-col gap-4">
                <SectionHead id="project-urls" title="Custom addresses" />
                {text('customControlUrl', 'Custom controller address', {
                    optional: true,
                    placeholder: 'https://',
                    help: 'Opens on phones and the controller instead of the default controller.',
                    validator: httpUrl
                })}
                <form.Field name="customRenderUrl" validators={{ onChange: httpUrl }}>
                    {(field) => {
                        const error = errorOf(field.state.meta.errors);
                        const valid = isValidHttpUrl(field.state.value.trim());
                        return (
                            <div className="flex flex-col gap-3">
                                <Field
                                    id={field.name}
                                    label="Custom wall address"
                                    optional
                                    help="The wall shows this page instead of slides. The slide editor is then unavailable."
                                    error={error}
                                >
                                    <Input
                                        id={field.name}
                                        value={field.state.value}
                                        placeholder="https://"
                                        aria-invalid={!!error}
                                        aria-describedby={fieldDescription(field.name)}
                                        onBlur={field.handleBlur}
                                        onChange={(e) => {
                                            field.handleChange(e.target.value);
                                            scheduleAutoSave();
                                        }}
                                    />
                                </Field>
                                {valid ? (
                                    <div className="flex flex-col gap-2 pl-1">
                                        <form.Field name="customRenderProxy">
                                            {(proxy) => (
                                                <label className="flex items-center gap-3">
                                                    <Switch
                                                        checked={proxy.state.value}
                                                        onCheckedChange={(checked) => {
                                                            proxy.handleChange(checked);
                                                            scheduleAutoSave();
                                                        }}
                                                    />
                                                    Load the page through Vizzy (proxy)
                                                </label>
                                            )}
                                        </form.Field>
                                        <form.Field name="customRenderCompat">
                                            {(compat) => (
                                                <label className="flex items-center gap-3">
                                                    <Switch
                                                        checked={compat.state.value}
                                                        onCheckedChange={(checked) => {
                                                            compat.handleChange(checked);
                                                            scheduleAutoSave();
                                                        }}
                                                    />
                                                    Compatibility mode for older pages
                                                </label>
                                            )}
                                        </form.Field>
                                    </div>
                                ) : null}
                            </div>
                        );
                    }}
                </form.Field>
            </section>

            <Dialog
                open={assetPickerOpen}
                onOpenChange={(nextOpen) => {
                    setAssetPickerOpen(nextOpen);
                    if (nextOpen) setHeroSelectionDraft(getNormalizedHeroSelection());
                    else setHeroSelectionDraft(null);
                }}
            >
                <DialogContent size="lg" className="w-250">
                    <DialogHeader>
                        <DialogTitle>Choose Gallery images</DialogTitle>
                    </DialogHeader>
                    <DialogBody>
                        <DialogDescription>
                            Click images to add or remove them. They appear in the order you click
                            them.
                        </DialogDescription>
                        {projectId ? (
                            <div className="h-[60vh] overflow-hidden rounded-box border border-line">
                                <AssetLibrary
                                    projectId={projectId}
                                    mode="picker"
                                    pickerFilter="image"
                                    selectedAssetUrls={
                                        heroSelectionDraft ?? getNormalizedHeroSelection()
                                    }
                                    includeSelectedSoftDeletedInPicker={true}
                                    onSelectAsset={(asset) =>
                                        toggleHeroImage(assetPickerFilename(asset))
                                    }
                                />
                            </div>
                        ) : null}
                    </DialogBody>
                    <DialogFooter>
                        <DialogClose render={<Button type="button">Done</Button>} />
                    </DialogFooter>
                </DialogContent>
            </Dialog>
            <AssetPreviewPortal preview={heroPreview} onClose={() => setHeroPreview(null)} />

            {!autoSave && (
                <div className="flex flex-wrap items-center gap-3">
                    <Button type="submit" disabled={isSubmitting}>
                        {isSubmitting ? 'Creating…' : submitLabel}
                    </Button>
                    {actions}
                </div>
            )}
        </form>
    );
}
