import { EnvelopeSimpleIcon, PlusIcon, XIcon } from '@phosphor-icons/react';
import { authQueryOptions } from '@repo/auth/tanstack/queries';
import {
    stageLayoutKey,
    type Collaborator,
    type CollaboratorRole,
    type StageLayout
} from '@repo/db/schema';
import { Badge } from '@repo/ui/components/badge';
import { Button } from '@repo/ui/components/button';
import { ConfirmDialog } from '@repo/ui/components/confirm-dialog';
import {
    Dialog,
    DialogBody,
    DialogContent,
    DialogFooter,
    DialogHeader,
    DialogTitle
} from '@repo/ui/components/dialog';
import { ErrorNotice } from '@repo/ui/components/feedback';
import { Field, fieldDescription } from '@repo/ui/components/field';
import { Input } from '@repo/ui/components/input';
import { PageHead, SectionHead } from '@repo/ui/components/page-head';
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue
} from '@repo/ui/components/select';
import { TipButton } from '@repo/ui/components/tip-button';
import { WallGlyph } from '@repo/ui/components/wall-glyph';
import { useMutation, useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
import { createFileRoute, Link, useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { toast } from 'sonner';

import { PublishDialog, useMayPublish } from '~/components/PublishDialog';
import { editLink } from '~/components/StudioShell';
import { WallPresetPicker } from '~/components/WallPresetPicker';
import { isAdmin } from '~/lib/authz';
import { canEditIn, formatLabel, projectRoleOf } from '~/lib/projectRole';
import { $archiveProject, $createStage, $updateProject, $updateStage } from '~/server/projects.fns';
import { projectQueryOptions } from '~/server/projects.queries';

export const Route = createFileRoute('/_auth/quarry/projects/$projectId/settings')({
    loader: async ({ context, params }) => {
        const project = await context.queryClient.ensureQueryData(
            projectQueryOptions(params.projectId)
        );
        return { projectName: project?.name ?? 'Project' };
    },
    head: ({ loaderData }) => ({
        meta: [{ title: `Settings · ${loaderData?.projectName ?? 'Project'} · Vizzy Studio` }]
    }),
    component: Settings
});

type Project = ReturnType<typeof useProject>;
function useProject(projectId: string) {
    return useSuspenseQuery(projectQueryOptions(projectId)).data;
}

/** S04 settings: formats, people (decision 78: Make owner, last owner kept) and archiving. */
function Settings() {
    const { projectId } = Route.useParams();
    const project = useProject(projectId);
    const { data: user } = useSuspenseQuery(authQueryOptions());
    const owner = isAdmin(user?.role) || projectRoleOf(project, user) === 'owner';
    return (
        <div className="mx-auto flex w-full max-w-4xl flex-col gap-10 px-gutter py-8 max-lg:px-6 max-md:px-4">
            <PageHead title="Settings" />
            <Formats project={project} editor={canEditIn(project, user)} />
            <People project={project} owner={owner} self={user?.email ?? ''} />
            {isAdmin(user?.role) && (
                <section aria-labelledby="controller-page">
                    <SectionHead id="controller-page" title="Controller page" />
                    <p className="mb-3 text-text-2">
                        The page phones and the controller open for this project, instead of the
                        default controller.
                    </p>
                    <Button
                        variant="outline"
                        nativeButton={false}
                        render={
                            <Link
                                to="/quarry/projects/$projectId/controller"
                                params={{ projectId }}
                            />
                        }
                    >
                        Edit controller page
                    </Button>
                </section>
            )}
            {owner && <Archive project={project} />}
        </div>
    );
}

function Formats({ project, editor }: { project: Project; editor: boolean }) {
    const mayPublish = useMayPublish();
    const [publishing, setPublishing] = useState<string>();
    const [changing, setChanging] = useState<Project['stages'][number] | 'new'>();
    const stages = project.stages.filter((s) => !s.archivedAt).sort((a, b) => a.order - b.order);
    return (
        <section id="formats" aria-labelledby="formats-head" className="scroll-mt-4">
            <SectionHead
                id="formats-head"
                title="Formats"
                aside="Each format has its own release."
            />
            <ul className="divide-y divide-line border-y border-line">
                {stages.map((stage) => (
                    <li key={stage.id} className="flex flex-wrap items-center gap-x-6 gap-y-2 py-3">
                        <span className="flex w-16 shrink-0 justify-center">
                            <WallGlyph
                                wall={stage.layout}
                                size={3}
                                label={`${formatLabel(stage.layout)} screens`}
                            />
                        </span>
                        <span className="flex min-w-36 flex-col">
                            <span className="font-medium">{stage.name}</span>
                            <span className="font-mono text-text-2">
                                {formatLabel(stage.layout)}
                            </span>
                        </span>
                        <span className="min-w-36 flex-1 text-text-2">
                            {stage.publishedCommitId
                                ? 'Released · in the Gallery'
                                : 'No release yet'}
                        </span>
                        <span className="flex flex-wrap items-center gap-2">
                            {editor && (
                                <Button variant="ghost" onClick={() => setChanging(stage)}>
                                    Change…
                                </Button>
                            )}
                            {editor && !project.customRenderUrl && (
                                <Button
                                    variant="ghost"
                                    nativeButton={false}
                                    render={
                                        <Link
                                            {...editLink(project.id, 'slides', {
                                                format: stage.id
                                            })}
                                        />
                                    }
                                >
                                    Open in editor
                                </Button>
                            )}
                            {mayPublish && (
                                <Button variant="outline" onClick={() => setPublishing(stage.id)}>
                                    Publish…
                                </Button>
                            )}
                        </span>
                    </li>
                ))}
            </ul>
            {editor && (
                <Button variant="ghost" className="mt-2" onClick={() => setChanging('new')}>
                    <PlusIcon /> Add format…
                </Button>
            )}
            {publishing && (
                <PublishDialog
                    projectId={project.id}
                    stageId={publishing}
                    branch=""
                    onClose={() => setPublishing(undefined)}
                />
            )}
            {changing && (
                <FormatDialog
                    project={project}
                    stage={changing === 'new' ? undefined : changing}
                    onClose={() => setChanging(undefined)}
                />
            )}
        </section>
    );
}

/** Add a format, or rename one and change its wall (with a warning: slides keep positions). */
function FormatDialog({
    project,
    stage,
    onClose
}: {
    project: Project;
    stage?: Project['stages'][number];
    onClose: () => void;
}) {
    const queryClient = useQueryClient();
    const [name, setName] = useState(stage?.name ?? '');
    const [layout, setLayout] = useState<StageLayout | null>(stage?.layout ?? null);
    const taken = new Set(
        project.stages
            .filter((s) => !s.archivedAt && s.id !== stage?.id)
            .map((s) => stageLayoutKey(s.layout))
    );
    const clash = !!layout && taken.has(stageLayoutKey(layout));
    const resized = !!stage && !!layout && stageLayoutKey(layout) !== stageLayoutKey(stage.layout);
    const save = useMutation({
        mutationFn: async () => {
            if (!layout) return;
            if (stage)
                await $updateStage({
                    data: {
                        projectId: project.id,
                        stageId: stage.id,
                        name: name.trim() !== stage.name ? name.trim() : undefined,
                        layout: resized ? layout : undefined
                    }
                });
            else await $createStage({ data: { projectId: project.id, name: name.trim(), layout } });
        },
        onSuccess: () => {
            toast.success(stage ? 'Format saved' : 'Format added. Its slides start empty.');
            void queryClient.invalidateQueries({ queryKey: ['projects'] });
            onClose();
        },
        onError: (e) => toast.error(e.message)
    });
    return (
        <Dialog open onOpenChange={(open) => !open && onClose()}>
            <DialogContent size="md">
                <DialogHeader>
                    <DialogTitle>{stage ? 'Change ' + stage.name : 'Add a format'}</DialogTitle>
                </DialogHeader>
                <DialogBody>
                    <form
                        id="format-form"
                        className="flex flex-col gap-4"
                        onSubmit={(event) => {
                            event.preventDefault();
                            save.mutate();
                        }}
                    >
                        <Field
                            id="format-name"
                            label="Name"
                            help="People see it in the format switch, for example the wall’s room."
                        >
                            <Input
                                id="format-name"
                                aria-describedby={fieldDescription('format-name')}
                                value={name}
                                onChange={(e) => setName(e.target.value)}
                            />
                        </Field>
                        <WallPresetPicker
                            idPrefix="format-wall"
                            label="Wall"
                            value={layout}
                            takenLayoutKeys={taken}
                            onChange={(next, preset) => {
                                setLayout(next);
                                if (!name.trim() && preset) setName(preset.name);
                            }}
                        />
                        {clash && (
                            <p role="alert" className="text-err">
                                Another format already uses this wall.
                            </p>
                        )}
                        {resized && (
                            <ErrorNotice
                                tone="warn"
                                title="Slides keep their positions"
                                body="Anything beyond the new wall’s edge is out of view until you move it. The release stays as it is until you publish again."
                            />
                        )}
                    </form>
                </DialogBody>
                <DialogFooter>
                    <Button variant="outline" onClick={onClose}>
                        Cancel
                    </Button>
                    <Button
                        type="submit"
                        form="format-form"
                        disabled={!name.trim() || !layout || clash || save.isPending}
                    >
                        {stage ? 'Save' : 'Add format'}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}

const ROLES = [
    { label: 'Viewer', value: 'viewer' },
    { label: 'Editor', value: 'editor' }
];
const OWNER_ROLES = [...ROLES, { label: 'Owner', value: 'owner' }];

function People({ project, owner, self }: { project: Project; owner: boolean; self: string }) {
    const queryClient = useQueryClient();
    const [email, setEmail] = useState('');
    const [role, setRole] = useState<CollaboratorRole>('viewer');
    const [promoting, setPromoting] = useState<Collaborator>();
    const people = project.collaborators;
    const owners = people.filter((c) => c.role === 'owner').length;
    const save = useMutation({
        mutationFn: (collaborators: Collaborator[]) =>
            $updateProject({ data: { id: project.id, collaborators } }),
        onSuccess: () => {
            void queryClient.invalidateQueries({ queryKey: ['projects'] });
            setPromoting(undefined);
        },
        onError: (e) => toast.error(e.message)
    });
    const address = email.trim().toLowerCase();
    const known = people.some((c) => c.email === address);
    const add = () => {
        if (!address || known) return;
        save.mutate([...people, { email: address, role }], {
            onSuccess: () => {
                toast.success(address + ' added');
                setEmail('');
            }
        });
    };
    const change = (target: string, next: CollaboratorRole) =>
        save.mutate(people.map((c) => (c.email === target ? { ...c, role: next } : c)));
    const remove = (target: string) => save.mutate(people.filter((c) => c.email !== target));
    return (
        <section aria-labelledby="people">
            <SectionHead
                id="people"
                title="People"
                aside={`${people.length} ${people.length === 1 ? 'person' : 'people'}`}
            />
            {owner && (
                <form
                    className="mb-3 flex flex-wrap items-start gap-2"
                    onSubmit={(event) => {
                        event.preventDefault();
                        add();
                    }}
                >
                    <div className="relative min-w-60 flex-1">
                        <EnvelopeSimpleIcon
                            aria-hidden
                            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-text-3"
                        />
                        <Input
                            type="email"
                            aria-label="Email address"
                            placeholder="Email address"
                            className="pl-9"
                            value={email}
                            onChange={(e) => setEmail(e.target.value)}
                            aria-invalid={known || undefined}
                        />
                        {known && (
                            <p role="alert" className="mt-1 text-err">
                                Already in this project.
                            </p>
                        )}
                    </div>
                    <Select
                        items={ROLES}
                        value={role}
                        onValueChange={(value) => setRole(value as CollaboratorRole)}
                    >
                        <SelectTrigger className="w-36" aria-label="Role for the new person">
                            <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                            {ROLES.map((r) => (
                                <SelectItem key={r.value} value={r.value}>
                                    {r.label}
                                </SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                    <Button
                        type="submit"
                        variant="outline"
                        disabled={!address || known || save.isPending}
                    >
                        Add
                    </Button>
                </form>
            )}
            <ul className="divide-y divide-line border-y border-line">
                {people.map((c) => {
                    const lastOwner = c.role === 'owner' && owners <= 1;
                    const items = c.role === 'owner' ? OWNER_ROLES : ROLES;
                    return (
                        <li key={c.email} className="flex flex-wrap items-center gap-3 py-3">
                            <span className="min-w-0 flex-1">
                                <span className="flex items-center gap-2">
                                    <span className="truncate">{c.email}</span>
                                    {c.role === 'owner' && <Badge variant="outline">Owner</Badge>}
                                    {c.email === self && <span className="text-text-2">You</span>}
                                </span>
                            </span>
                            {owner ? (
                                <>
                                    {c.role !== 'owner' && (
                                        <Button variant="ghost" onClick={() => setPromoting(c)}>
                                            Make owner
                                        </Button>
                                    )}
                                    <Select
                                        items={items}
                                        value={c.role}
                                        disabled={lastOwner || save.isPending}
                                        onValueChange={(value) =>
                                            change(c.email, value as CollaboratorRole)
                                        }
                                    >
                                        <SelectTrigger
                                            className="w-36"
                                            aria-label={'Role of ' + c.email}
                                            title={
                                                lastOwner ? 'A project needs an owner' : undefined
                                            }
                                        >
                                            <SelectValue />
                                        </SelectTrigger>
                                        <SelectContent>
                                            {items.map((r) => (
                                                <SelectItem key={r.value} value={r.value}>
                                                    {r.label}
                                                </SelectItem>
                                            ))}
                                        </SelectContent>
                                    </Select>
                                    <TipButton
                                        tip={
                                            lastOwner
                                                ? 'A project needs an owner. Make someone else owner first.'
                                                : 'Remove ' + c.email
                                        }
                                        aria-label={'Remove ' + c.email}
                                        aria-disabled={lastOwner || undefined}
                                        onClick={() => !lastOwner && remove(c.email)}
                                        className={lastOwner ? 'opacity-40' : undefined}
                                    >
                                        <XIcon />
                                    </TipButton>
                                </>
                            ) : (
                                <span className="text-text-2">
                                    {OWNER_ROLES.find((r) => r.value === c.role)?.label}
                                </span>
                            )}
                        </li>
                    );
                })}
            </ul>
            <p className="mt-3 text-text-2">
                Viewers look. Editors edit, save versions and manage branches. Owners also manage
                people and archive the project.
                {!owner && ' Only an owner changes who is here.'}
            </p>
            <ConfirmDialog
                open={!!promoting}
                onOpenChange={(open) => !open && setPromoting(undefined)}
                title={'Make ' + (promoting?.email ?? '') + ' owner'}
                description="They can then manage people and make others owner. You stay an owner until someone removes you."
                confirmLabel="Make owner"
                pending={save.isPending}
                onConfirm={() => promoting && change(promoting.email, 'owner')}
            />
        </section>
    );
}

function Archive({ project }: { project: Project }) {
    const navigate = useNavigate();
    const queryClient = useQueryClient();
    const [open, setOpen] = useState(false);
    const archive = useMutation({
        mutationFn: () => $archiveProject({ data: { id: project.id } }),
        onSuccess: () => {
            toast.success(project.name + ' is archived');
            void queryClient.invalidateQueries({ queryKey: ['projects'] });
            void navigate({ to: '/quarry' });
        },
        onError: (e) => toast.error(e.message)
    });
    return (
        <section aria-labelledby="archive">
            <SectionHead id="archive" title="Archive" />
            <p className="mb-3 text-text-2">
                Archiving takes the project out of the Gallery and your library. Owners can restore
                it from Projects.
            </p>
            <Button variant="outline" onClick={() => setOpen(true)}>
                Archive project…
            </Button>
            <ConfirmDialog
                open={open}
                onOpenChange={setOpen}
                danger
                title={'Archive ' + project.name + '?'}
                description="It leaves the Gallery and walls stop showing it. Its versions, media and people stay, and an owner can restore it from Projects."
                confirmLabel="Archive project"
                pending={archive.isPending}
                onConfirm={() => archive.mutate()}
            />
        </section>
    );
}
