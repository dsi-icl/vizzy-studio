import type { TaskEvent } from '@dsi-icl/vizzy-sdk';
export default function summary({ store }: TaskEvent) {
    const votes = store.collection<number>('pulse').get('total')?.value ?? 0;
    console.info('Latest tally', votes);
    return { votes };
}
