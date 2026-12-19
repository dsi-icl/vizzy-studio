import { useAuthSuspense } from '@repo/auth/tanstack/hooks';
import { authQueryOptions } from '@repo/auth/tanstack/queries';
import { selectAssetVariantSrc } from '@repo/ui/lib/assetVariants';
import { useSuspenseQuery } from '@tanstack/react-query';
import { createFileRoute, useNavigate, redirect, useRouter } from '@tanstack/react-router';
import { useCallback, useMemo } from 'react';

import { LandingRoom, type RoomCover } from '~/components/landing/LandingRoom';
import { publishedProjectsQueryOptions } from '~/server/projects.queries';

export const Route = createFileRoute('/')({
    beforeLoad: async ({ context, search }) => {
        // A kiosk opened at `/?w=` with no session goes straight to that wall's Gallery.
        const { w } = search as { w?: string };
        if (w) {
            const user = await context.queryClient.ensureQueryData(authQueryOptions());
            if (!user) {
                throw redirect({ to: '/gallery', search: { w } });
            }
        }
    },
    component: HomePage,
    loader: async ({ context }) => {
        const viewer = await context.queryClient.ensureQueryData(authQueryOptions());
        void context.queryClient.ensureQueryData(
            publishedProjectsQueryOptions(viewer?.email ?? null)
        );
    },
    head: () => ({
        meta: [{ title: 'Vizzy Studio · Data Observatory' }]
    })
});

// Each cover panel spans about a quarter of the wall.
const PANEL_WIDTH = 800;

function HomePage() {
    const { user } = useAuthSuspense();
    const { data: projects } = useSuspenseQuery(publishedProjectsQueryOptions(user?.email ?? null));
    const navigate = useNavigate();
    const router = useRouter();

    // One cover per published presentation, with its title; a project without hero images shows
    // one of the kit's panoramas under its title.
    const covers = useMemo<RoomCover[]>(
        () =>
            projects.map((p) => {
                const images = Array.isArray(p.heroImages) ? p.heroImages : [];
                const meta = new Map(
                    (
                        (p as { heroImageMeta?: Array<{ src: string; sizes?: number[] }> })
                            .heroImageMeta ?? []
                    ).map((entry) => [entry.src, entry])
                );
                return {
                    title: p.name,
                    images: images.map((src) =>
                        selectAssetVariantSrc({
                            src,
                            sizes: meta.get(src)?.sizes,
                            targetWidth: PANEL_WIDTH
                        })
                    )
                };
            }),
        [projects]
    );

    // The Gallery's route and data start loading when a tap begins, so the switch under the black
    // is quick; the navigation itself waits for the black (decision 80).
    const prepare = useCallback(() => {
        void router.preloadRoute({ to: '/gallery' }).catch(() => undefined);
    }, [router]);
    const open = useCallback(() => navigate({ to: '/gallery' }), [navigate]);

    return <LandingRoom covers={covers} onOpen={open} onPrepare={prepare} />;
}
