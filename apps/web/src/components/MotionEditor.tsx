import { Button } from '@repo/ui/components/button';
import { Input } from '@repo/ui/components/input';
import { useState } from 'react';

import { entrance, motionSchema, poseAt, type Motion } from '~/lib/motion';

export function MotionEditor({
    track,
    disabled,
    change
}: {
    track?: Motion;
    disabled: boolean;
    change: (motion?: Motion) => void;
}) {
    const [ms, seek] = useState(0);
    const [error, warn] = useState('');
    const frames = track?.frames ?? [];
    const end = frames.at(-1)?.at ?? 0;
    const pose = track ? poseAt(track, ms) : null;
    const commit = (value: Motion) => {
        if (!motionSchema.safeParse(value).success) {
            warn('Use increasing times up to one hour and opacity from 0 to 1.');
            return false;
        }
        warn('');
        change(value);
        return true;
    };
    return (
        <details className="rounded border p-2 text-xs">
            <summary className="cursor-pointer">
                Animation{track ? ' · ' + frames.length + ' keyframes' : ''}
            </summary>
            <fieldset disabled={disabled} className="mt-2 space-y-2">
                {!track ? (
                    <Button size="sm" type="button" onClick={() => commit(entrance)}>
                        Add entrance
                    </Button>
                ) : (
                    <>
                        <p>
                            Time from slide start in ms. Offsets in wall pixels, rotation in
                            degrees.
                        </p>
                        <div className="flex gap-2">
                            <label>
                                <input
                                    type="checkbox"
                                    checked={track.repeat}
                                    onChange={() => commit({ ...track, repeat: !track.repeat })}
                                />{' '}
                                Loop
                            </label>
                            <label>
                                <input
                                    type="checkbox"
                                    checked={track.easing === 'smooth'}
                                    onChange={() =>
                                        commit({
                                            ...track,
                                            easing: track.easing === 'smooth' ? 'linear' : 'smooth'
                                        })
                                    }
                                />{' '}
                                Ease in and out
                            </label>
                        </div>
                        {frames.map((frame, i) => (
                            <fieldset
                                key={frame.at}
                                className="grid grid-cols-2 gap-1 rounded border p-1"
                            >
                                <legend>Keyframe {i + 1}</legend>
                                {(['at', 'dx', 'dy', 'turn', 'opacity'] as const).map(
                                    (field, j) => (
                                        <label key={field}>
                                            {['Time', 'X', 'Y', 'Rotation', 'Opacity'][j]}
                                            <Input
                                                key={String(frame[field])}
                                                className="h-7"
                                                type="number"
                                                step={field === 'opacity' ? 0.05 : 1}
                                                disabled={i === 0 && field === 'at'}
                                                defaultValue={frame[field]}
                                                onKeyDown={(e) => {
                                                    if (e.key === 'Enter') e.currentTarget.blur();
                                                }}
                                                onBlur={(e) => {
                                                    const value = e.currentTarget.valueAsNumber;
                                                    if (
                                                        value !== frame[field] &&
                                                        !commit({
                                                            ...track,
                                                            frames: frames.map((f, n) =>
                                                                i === n
                                                                    ? { ...f, [field]: value }
                                                                    : f
                                                            )
                                                        })
                                                    )
                                                        e.currentTarget.value = String(
                                                            frame[field]
                                                        );
                                                }}
                                            />
                                        </label>
                                    )
                                )}
                                {i > 0 && frames.length > 2 && (
                                    <button
                                        type="button"
                                        onClick={() =>
                                            commit({
                                                ...track,
                                                frames: frames.filter((_, n) => n !== i)
                                            })
                                        }
                                    >
                                        Delete point
                                    </button>
                                )}
                            </fieldset>
                        ))}
                        {error && <p role="alert">{error}</p>}
                        <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={frames.length >= 32 || end >= 3600000}
                            onClick={() =>
                                commit({
                                    ...track,
                                    frames: [
                                        ...frames,
                                        {
                                            ...frames[frames.length - 1],
                                            at: Math.min(3600000, end + 1000)
                                        }
                                    ]
                                })
                            }
                        >
                            Add keyframe
                        </Button>
                        {pose && (
                            <div>
                                <div className="grid h-16 place-items-center overflow-hidden rounded bg-muted">
                                    <div
                                        className="rounded bg-primary px-2 py-1 text-primary-foreground"
                                        style={{
                                            opacity: pose.opacity,
                                            transform:
                                                'translate(' +
                                                pose.dx / 10 +
                                                'px,' +
                                                pose.dy / 10 +
                                                'px) rotate(' +
                                                pose.turn +
                                                'deg)'
                                        }}
                                    >
                                        Aa
                                    </div>
                                </div>
                                <label>
                                    Sample at {Math.min(ms, end)} ms · 1/10 scale
                                    <input
                                        className="w-full"
                                        type="range"
                                        min="0"
                                        max={end}
                                        value={Math.min(ms, end)}
                                        onChange={(e) => seek(e.target.valueAsNumber)}
                                    />
                                </label>
                            </div>
                        )}
                        <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            onClick={() => {
                                seek(0);
                                change(undefined);
                            }}
                        >
                            Remove animation
                        </Button>
                    </>
                )}
            </fieldset>
        </details>
    );
}
