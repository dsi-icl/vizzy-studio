import { expect, test } from 'bun:test';

import { Window } from 'happy-dom';
import { renderToStaticMarkup } from 'react-dom/server';

import {
    answeredRequest,
    BindAnnouncer,
    bindOutcomeAnnouncement,
    BindPendingBar,
    bindStartAnnouncement
} from './BindPendingBar';

function parse(html: string) {
    const window = new Window();
    window.document.body.innerHTML = html;
    return window.document;
}

test('the ticking countdown is not inside a live region (takeover countdown announcements)', () => {
    const document = parse(
        renderToStaticMarkup(
            <BindPendingBar
                label="Asking the room on Lobby"
                clock={{ deadline: Date.now() + 20_000, window: 20_000 }}
                onCancel={() => {}}
            />
        )
    );
    const timer = document.querySelector('[role="timer"]');
    expect(timer).not.toBeNull();
    expect(timer!.getAttribute('aria-live')).toBe('off');
    let node = timer!.parentElement;
    while (node) {
        expect(['status', 'alert', 'log']).not.toContain(node.getAttribute('role'));
        expect(node.getAttribute('aria-live') ?? 'off').toBe('off');
        node = node.parentElement;
    }
});

test('the start and the outcome are announced once each (takeover countdown announcements)', () => {
    expect(bindStartAnnouncement('Lobby', 'room', 20_000)).toBe(
        'Waiting up to 20 s for the room on Lobby'
    );
    expect(bindStartAnnouncement('Lobby', 'operator', 30 * 60_000)).toBe(
        'Waiting up to 30 minutes for an operator to approve Lobby'
    );
    expect(bindOutcomeAnnouncement('approved', 'room')).toBe('The room said yes. You are live.');
    expect(bindOutcomeAnnouncement('denied', 'room')).toBe('The room declined.');
    expect(bindOutcomeAnnouncement('timeout', 'room')).toBe(
        'Nobody in the room answered within 20 seconds.'
    );
    expect(bindOutcomeAnnouncement('cancelled', 'room')).toBe('Request cancelled.');

    const document = parse(renderToStaticMarkup(<BindAnnouncer message="The room declined." />));
    const region = document.querySelector('[aria-live="polite"]');
    expect(region?.textContent).toBe('The room declined.');
});

test('an answer the wall binding overtook still says how its request ended (GAL-47)', () => {
    const asked: { requestId: string; approver?: 'room' } = {
        requestId: 'bind-1',
        approver: 'room'
    };
    // The binding arrived first and closed the bar: the answer belongs to the closed request.
    expect(answeredRequest('bind-1', null, asked)).toBe(asked);
    expect(answeredRequest('bind-1', asked, null)).toBe(asked);
    // A newer request keeps the bar; an older or unknown answer is not heard over it.
    expect(answeredRequest('bind-1', { requestId: 'bind-2' }, asked)).toBeNull();
    expect(answeredRequest('bind-3', null, asked)).toBeNull();
});
