import authClient from '@repo/auth/auth-client';
import { authQueryOptions, authSessionQueryOptions } from '@repo/auth/tanstack/queries';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useRouter } from '@tanstack/react-router';
import { useState } from 'react';
import { toast } from 'sonner';

import { readEnrolledGalleryUrl, useGalleryStore } from '~/lib/galleryStore';
import { lockRecoveryTabs } from '~/lib/recoverySession';
import { $adminStopImpersonation } from '~/server/admin.fns';

/** The administrator id when the current session acts as someone else (decision 46). */
export function useActingAs() {
    const { data } = useQuery(authSessionQueryOptions());
    const session = data?.session as { impersonatedBy?: unknown } | undefined;
    const by = session?.impersonatedBy;
    return {
        user: data?.user ?? null,
        actingFor: typeof by === 'string' && by.length > 0 ? by : null
    };
}

/**
 * Sign out and stop acting as someone, shared by the account menu, the acting banner and the
 * Gallery device. Both lock open draft-recovery tabs and clear cached data before leaving.
 * Sign-out shows no failure message (decision 74): on failure the local session is dropped anyway.
 */
export function useSignOut() {
    const queryClient = useQueryClient();
    const router = useRouter();
    const navigate = useNavigate();
    const [pending, setPending] = useState(false);

    async function stopActing() {
        setPending(true);
        try {
            await $adminStopImpersonation();
            lockRecoveryTabs();
            await queryClient.cancelQueries();
            queryClient.clear();
            await router.invalidate();
            if (typeof window !== 'undefined') {
                window.location.assign('/admin/users');
                return;
            }
            await navigate({ to: '/admin/users' });
        } catch (e) {
            toast.error(e instanceof Error ? e.message : 'Could not stop acting as this person');
            setPending(false);
        }
    }

    async function signOut() {
        setPending(true);
        await authClient.signOut({
            fetchOptions: {
                onSuccess: async () => {
                    lockRecoveryTabs();
                    await queryClient.cancelQueries();
                    queryClient.clear();
                    const { wallId, isEnrolledDevice } = useGalleryStore.getState();
                    const destination =
                        readEnrolledGalleryUrl() ??
                        (isEnrolledDevice && wallId
                            ? `/gallery?w=${encodeURIComponent(wallId)}`
                            : '/');
                    if (typeof window !== 'undefined') {
                        window.location.assign(destination);
                        return;
                    }
                    await router.invalidate();
                    await navigate({ to: '/' });
                },
                onError: async () => {
                    queryClient.setQueryData(authQueryOptions().queryKey, null);
                    queryClient.removeQueries({ queryKey: ['projects'] });
                    await router.invalidate();
                    setPending(false);
                }
            }
        });
    }

    return { pending, signOut, stopActing };
}
