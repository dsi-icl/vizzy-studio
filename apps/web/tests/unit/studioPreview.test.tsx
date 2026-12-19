import { describe, expect, it } from 'bun:test';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';

import { StudioPreview } from '../../src/components/StudioPreview';

const render = (waiting?: string) =>
    renderToStaticMarkup(
        <QueryClientProvider client={new QueryClient()}>
            <StudioPreview
                project="p"
                entry="element/Probe"
                toolbar={{ status: 'Preview failed', hide: () => {} }}
                waiting={waiting}
            />
        </QueryClientProvider>
    );

describe('StudioPreview without a build', () => {
    it('says why there is nothing to show', () => {
        expect(render('The preview could not be built: Compiler down')).toContain(
            'The preview could not be built: Compiler down'
        );
    });

    it('says it is building while the first build runs', () => {
        expect(render()).toContain('Building the preview…');
    });
});
