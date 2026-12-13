import { PlusIcon, XIcon } from '@phosphor-icons/react';
import type { Collaborator, CollaboratorRole } from '@repo/db/schema';
import { Badge } from '@repo/ui/components/badge';
import { Button } from '@repo/ui/components/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@repo/ui/components/dialog';
import { Input } from '@repo/ui/components/input';
import {
    Select,
    SelectContent,
    SelectGroup,
    SelectItem,
    SelectLabel,
    SelectTrigger,
    SelectValue
} from '@repo/ui/components/select';
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow
} from '@repo/ui/components/table';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';

import type { StaffRow } from '~/lib/projectLibrary';
import { $adminUpdateProjectCollaborators } from '~/server/admin.fns';
import { adminProjectsQueryOptions } from '~/server/admin.queries';

export function Collaborators({
    project,
    closeEditor
}: {
    project: Pick<StaffRow, 'id' | 'name'> & { createdBy: string; collaborators: Collaborator[] };
    closeEditor: () => void;
}) {
    const editingProject = project;
    const queryClient = useQueryClient();
    const [collaborators, setCollaborators] = useState(project.collaborators);
    const [email, setEmail] = useState('');
    const [role, setRole] = useState<CollaboratorRole>('viewer');
    const roleItems = [
        { label: 'Viewer', value: 'viewer' },
        { label: 'Editor', value: 'editor' },
        { label: 'Owner', value: 'owner' }
    ];

    const ownerCount = useMemo(
        () => collaborators.filter((entry) => entry.role === 'owner').length,
        [collaborators]
    );
    const mutation = useMutation({
        mutationFn: async (nextCollaborators: Collaborator[]) => {
            if (!editingProject) return;
            await $adminUpdateProjectCollaborators({
                data: {
                    projectId: editingProject.id,
                    collaborators: nextCollaborators
                }
            });
        },
        onSuccess: async () => {
            await queryClient.invalidateQueries({ queryKey: adminProjectsQueryOptions().queryKey });
            await queryClient.invalidateQueries({ queryKey: ['staffLibrary'] });
            toast.success('Collaborators updated');
        },
        onError: (error) => {
            setCollaborators(project.collaborators);
            toast.error(error.message);
        }
    });

    const persist = (nextCollaborators: Collaborator[]) => {
        if (mutation.isPending) return;
        setCollaborators(nextCollaborators);
        mutation.mutate(nextCollaborators);
    };

    const addCollaborator = () => {
        const trimmed = email.trim().toLowerCase();
        if (!trimmed) return;
        if (collaborators.some((entry) => entry.email === trimmed)) return;
        persist([...collaborators, { email: trimmed, role }]);
        setEmail('');
    };

    const removeCollaborator = (emailToRemove: string) => {
        const target = collaborators.find((entry) => entry.email === emailToRemove);
        if (!target) return;
        if (target.role === 'owner' && ownerCount <= 1) return;
        persist(collaborators.filter((entry) => entry.email !== emailToRemove));
    };

    const changeRole = (emailToChange: string, newRole: CollaboratorRole) => {
        const target = collaborators.find((entry) => entry.email === emailToChange);
        if (!target) return;
        if (target.role === 'owner' && newRole !== 'owner' && ownerCount <= 1) return;
        persist(
            collaborators.map((entry) =>
                entry.email === emailToChange ? { ...entry, role: newRole } : entry
            )
        );
    };

    return (
        <Dialog
            open={Boolean(editingProject)}
            onOpenChange={(open) => {
                if (!open) closeEditor();
            }}
        >
            <DialogContent className="max-h-[90vh] w-full max-w-2xl overflow-auto p-6">
                <div className="flex justify-between">
                    <DialogTitle>Collaborator Access</DialogTitle>
                    <Button size="sm" variant="ghost" onClick={closeEditor}>
                        Done
                    </Button>
                </div>
                <DialogDescription className="flex items-center gap-2">
                    <span className="font-medium text-foreground">
                        {editingProject?.name ?? 'Project'}
                    </span>
                    <Badge variant="outline">{editingProject?.createdBy ?? ''}</Badge>
                </DialogDescription>

                <div className="mt-2 grid gap-4">
                    <div className="rounded-xl border bg-muted/20 p-3">
                        <div className="flex items-center gap-2">
                            <Input
                                type="email"
                                value={email}
                                onChange={(e) => setEmail(e.target.value)}
                                onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                        e.preventDefault();
                                        addCollaborator();
                                    }
                                }}
                                placeholder="collaborator@example.com"
                                className="flex-1"
                            />
                            <Select
                                items={roleItems}
                                value={role}
                                onValueChange={(value) => setRole(value as CollaboratorRole)}
                            >
                                <SelectTrigger className="w-full max-w-48">
                                    <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                    <SelectGroup>
                                        <SelectLabel>Permission</SelectLabel>
                                        {roleItems.map((item) => (
                                            <SelectItem key={item.value} value={item.value}>
                                                {item.label}
                                            </SelectItem>
                                        ))}
                                    </SelectGroup>
                                </SelectContent>
                            </Select>
                            <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={addCollaborator}
                            >
                                <PlusIcon />
                                Add
                            </Button>
                        </div>
                    </div>

                    <div className="overflow-hidden rounded-2xl border">
                        <Table>
                            <TableHeader>
                                <TableRow>
                                    <TableHead>Email</TableHead>
                                    <TableHead>Role</TableHead>
                                    <TableHead className="w-12" />
                                </TableRow>
                            </TableHeader>
                            <TableBody>
                                {collaborators.map((entry) => (
                                    <TableRow key={entry.email}>
                                        <TableCell>{entry.email}</TableCell>
                                        <TableCell>
                                            <Select
                                                items={roleItems}
                                                value={entry.role}
                                                onValueChange={(value) =>
                                                    changeRole(
                                                        entry.email,
                                                        value as CollaboratorRole
                                                    )
                                                }
                                                disabled={entry.role === 'owner' && ownerCount <= 1}
                                            >
                                                <SelectTrigger className="w-full max-w-48">
                                                    <SelectValue />
                                                </SelectTrigger>
                                                <SelectContent>
                                                    <SelectGroup>
                                                        <SelectLabel>Permission</SelectLabel>
                                                        {roleItems.map((item) => (
                                                            <SelectItem
                                                                key={item.value}
                                                                value={item.value}
                                                            >
                                                                {item.label}
                                                            </SelectItem>
                                                        ))}
                                                    </SelectGroup>
                                                </SelectContent>
                                            </Select>
                                        </TableCell>
                                        <TableCell>
                                            {!(entry.role === 'owner' && ownerCount <= 1) && (
                                                <button
                                                    type="button"
                                                    onClick={() => removeCollaborator(entry.email)}
                                                    className="rounded-full p-1 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                                                >
                                                    <XIcon className="size-3" />
                                                </button>
                                            )}
                                        </TableCell>
                                    </TableRow>
                                ))}
                            </TableBody>
                        </Table>
                    </div>
                </div>
            </DialogContent>
        </Dialog>
    );
}
