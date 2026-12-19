import { afterAll, expect, setSystemTime, spyOn, test } from 'bun:test';

import { DateDisplay } from '@repo/ui/components/date-display';
import { Window } from 'happy-dom';
import { act } from 'react';
import { hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';

// A document to hydrate into. The other test files in this process run without one, so restore
// the globals that were there afterwards.
const window = new Window({ url: 'http://localhost/' });
const globals = {
    window,
    document: window.document,
    Element: window.Element,
    HTMLElement: window.HTMLElement,
    IS_REACT_ACT_ENVIRONMENT: true
};
const scope = globalThis as Record<string, unknown>;
const before = Object.keys(globals).map(
    (name) => [name, Object.getOwnPropertyDescriptor(scope, name)] as const
);
Object.assign(globalThis, globals);
afterAll(async () => {
    setSystemTime();
    for (const [name, descriptor] of before)
        if (descriptor) Object.defineProperty(scope, name, descriptor);
        else delete scope[name];
    await window.happyDOM.close();
});

const updated = Date.UTC(2026, 11, 18, 20, 18);
const DateTimeFormat = Intl.DateTimeFormat;
const dateAndTime: Intl.DateTimeFormatOptions = {
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit'
};

/**
 * Runs `work` as a process with this default locale and time zone. Bun takes its defaults from
 * its own ICU data rather than the environment, so this stands in the default formatting of dates.
 */
async function as<T>(locale: string, timeZone: string, work: () => T | Promise<T>): Promise<T> {
    const toLocaleString = spyOn(Date.prototype, 'toLocaleString').mockImplementation(function (
        this: Date,
        locales?: Intl.LocalesArgument,
        options?: Intl.DateTimeFormatOptions
    ) {
        return new DateTimeFormat(locales ?? locale, {
            timeZone,
            ...(options ?? dateAndTime)
        }).format(this);
    });
    try {
        return await work();
    } finally {
        toLocaleString.mockRestore();
    }
}

test('a date shows the same text before and after hydration, without a hydration warning', async () => {
    setSystemTime(new Date(updated + 16 * 60 * 60 * 1000));
    const markup = await as('en-US', 'America/Los_Angeles', () =>
        renderToString(<DateDisplay value={updated} />)
    );
    const container = window.document.createElement('div');
    container.innerHTML = markup;
    window.document.body.appendChild(container);
    const served = container.textContent;
    expect(served).toBe('about 16 hours ago');

    // The browser reads the clock a minute after the server, within the same bucket.
    setSystemTime(new Date(updated + 16 * 60 * 60 * 1000 + 60 * 1000));
    const errors: unknown[] = [];
    const consoleError = spyOn(console, 'error').mockImplementation((...args) => {
        errors.push(args);
    });
    try {
        await as('en-GB', 'Europe/London', () =>
            act(async () => {
                hydrateRoot(container as unknown as Element, <DateDisplay value={updated} />, {
                    onRecoverableError: (error) => errors.push(error)
                });
            })
        );
    } finally {
        consoleError.mockRestore();
    }

    expect(errors).toEqual([]);
    expect(container.textContent).toBe(served);
    // The reader's own locale and time zone, once the page runs in their browser.
    expect(container.querySelector('time')?.getAttribute('title')).toBe('18/12/2026, 20:18:00');
});
