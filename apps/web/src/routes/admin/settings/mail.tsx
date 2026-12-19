import { createFileRoute } from '@tanstack/react-router';

import { SettingsGroup } from '~/components/operations/Settings';
import { adminConfigQueryOptions } from '~/server/admin.queries';

export const Route = createFileRoute('/admin/settings/mail')({
    loader: ({ context }) => context.queryClient.ensureQueryData(adminConfigQueryOptions()),
    component: () => <SettingsGroup group="mail" />,
    head: () => ({ meta: [{ title: 'Mail settings · Operations · Vizzy Studio' }] })
});
