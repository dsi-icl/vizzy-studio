'use client';
import { useEffect, useState } from 'react';

const pad = (n: number) => String(n).padStart(2, '0');

/** The local time as HH:MM:SS. It reserves its width until the first tick, so nothing shifts. */
export function Clock() {
    const [now, setNow] = useState<Date | null>(null);

    useEffect(() => {
        const tick = () => setNow(new Date());
        const interval = setInterval(tick, 1000);
        tick();
        return () => clearInterval(interval);
    }, []);

    return (
        <time className="font-mono tabular-nums" dateTime={now?.toISOString()}>
            {now ? (
                [now.getHours(), now.getMinutes(), now.getSeconds()].map(pad).join(':')
            ) : (
                <span className="invisible">00:00:00</span>
            )}
        </time>
    );
}
