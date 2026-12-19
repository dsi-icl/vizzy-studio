import { describe, expect, test } from 'bun:test';

import { publishRequestMail, publishRequestRecipients } from '../../src/lib/publishRequests';

describe('ask to publish', () => {
    test('goes to operators, administrators and trusted publishers only', () => {
        const people = [
            { email: 'admin@x.test', role: 'admin' },
            { email: 'operator@x.test', role: 'operator' },
            { email: 'trusted@x.test', role: 'user', trustedPublisher: true },
            { email: 'editor@x.test', role: 'user' },
            { email: 'banned@x.test', role: 'admin', banned: true },
            { email: 'asker@x.test', role: 'user', trustedPublisher: true }
        ];
        expect(publishRequestRecipients(people, 'asker@x.test')).toEqual([
            'admin@x.test',
            'operator@x.test',
            'trusted@x.test'
        ]);
    });

    test('names the person, the version and links to the versions page', () => {
        const mail = publishRequestMail(
            {
                projectId: 'p1',
                projectName: 'Tides <b>',
                format: '2 × 2',
                version: 'Version 3',
                from: { email: 'e@x.test', name: 'Demo editor' }
            },
            'http://localhost:3685'
        );
        expect(mail.subject).toBe('Demo editor asks you to publish Tides <b>');
        expect(mail.html).toContain('Version 3 of <strong>Tides &lt;b&gt;</strong>');
        expect(mail.html).toContain('http://localhost:3685/quarry/projects/p1/versions');
    });
});
