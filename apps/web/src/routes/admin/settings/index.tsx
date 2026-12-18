import { createFileRoute } from '@tanstack/react-router';

import { SettingsGroup } from '~/components/operations/Settings';
import { adminConfigQueryOptions } from '~/server/admin.queries';

export const Route = createFileRoute('/admin/settings/')({
    loader: ({ context }) => context.queryClient.ensureQueryData(adminConfigQueryOptions()),
    component: () => <SettingsGroup group="platform" />,
    head: () => ({ meta: [{ title: 'Platform settings · Operations · Vizzy Studio' }] })
});
