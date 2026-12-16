import type { BackendEvent } from '@dsi-icl/vizzy-sdk';

export default function pulse(previous: { votes?: number }, event: BackendEvent) {
    const store = event.store.collection<number>('pulse');
    const saved = store.get('total');
    const added = event.commands.filter((command) => command.input === 'vote').length;
    const votes = (saved?.value ?? previous.votes ?? 0) + added;
    if (added) {
        store.set('total', votes, saved?.version ?? null);
        console.info('Votes recorded', added);
    }
    return { votes, public: { votes, slide: event.slide ?? 'Welcome' } };
}
