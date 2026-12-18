import { EyeIcon } from '@phosphor-icons/react';
import { Button } from '@repo/ui/components/button';

import { useActingAs, useSignOut } from '~/lib/signOut';

/**
 * Shown above every screen while an administrator acts as someone else (decision 46): one
 * neutral, inverted line naming the person, with one verb to stop.
 */
export function ActingBanner() {
    const { user, actingFor } = useActingAs();
    const { pending, stopActing } = useSignOut();
    if (!user || !actingFor) return null;
    const name = user.name?.trim() || user.email;
    return (
        <output className="relative z-[120] flex shrink-0 items-center gap-3 bg-text px-4 py-1.5 text-background">
            <EyeIcon className="size-4 shrink-0" aria-hidden />
            <span className="min-w-0 flex-1 truncate">
                You are acting as {name}. Your own account is recorded.
            </span>
            <Button
                variant="outline"
                size="sm"
                disabled={pending}
                onClick={() => void stopActing()}
                className="border-background/45 text-background hover:border-background hover:bg-background/10"
            >
                {pending ? 'Stopping…' : `Stop acting as ${name.split(/\s+/)[0]}`}
            </Button>
        </output>
    );
}
