import { describe, expect, test } from 'bun:test';

import type { Document } from 'mongodb';

import {
    PEOPLE_QUERY_MIN,
    PEOPLE_RESULT_LIMIT,
    PeopleRefused,
    findPeople,
    type PeopleSource
} from './people';

const operator = { role: 'operator' };
const refused = (search: Promise<unknown>) =>
    search.then(
        () => false,
        (error: unknown) => error instanceof PeopleRefused
    );

/** The accounts collection: it returns what it holds, whatever the query asks for. */
function accounts(records: Document[]) {
    const calls: Array<{ filter: Document; options: Document }> = [];
    const source: PeopleSource = {
        find: (filter, options) => {
            calls.push({ filter, options });
            return { toArray: async () => records };
        }
    };
    return { source, calls };
}

// Decision 97: operators find a person for the trusted-publisher grant; People stays admin-only.
describe('the operators’ person lookup', () => {
    test('users, unknown roles and the signed-out are refused; operators and admins search', async () => {
        const { source, calls } = accounts([]);
        for (const actor of [{ role: 'user' }, { role: 'superuser' }, {}, null])
            expect(await refused(findPeople(actor, 'ada', source))).toBe(true);
        expect(calls).toHaveLength(0);
        for (const actor of [operator, { role: 'admin' }])
            expect(await findPeople(actor, 'ada', source)).toEqual([]);
    });

    test(`it needs at least ${PEOPLE_QUERY_MIN} characters`, async () => {
        const { source, calls } = accounts([]);
        for (const query of ['', ' ', 'a', ' a '])
            expect(await refused(findPeople(operator, query, source))).toBe(true);
        expect(calls).toHaveLength(0);
        await findPeople(operator, 'ad', source);
        expect(calls).toHaveLength(1);
    });

    test('it finds by name or email, taking the text literally', async () => {
        const { source, calls } = accounts([]);
        await findPeople(operator, 'a.b+', source);
        const [{ filter }] = calls;
        const [byName, byEmail] = filter.$or as Array<Record<string, RegExp>>;
        expect(byName!.name!.test('A.B+ Lovelace')).toBe(true);
        expect(byName!.name!.test('axb')).toBe(false);
        expect(byEmail!.email!.test('a.b+@example.org')).toBe(true);
    });

    test('a person carries exactly id, name, email, role and the grant', async () => {
        const { source, calls } = accounts([
            {
                _id: 'mongo-id',
                id: 'person-1',
                name: 'Ada',
                email: 'ada@example.org',
                role: 'user',
                trustedPublisher: true,
                banned: false,
                banReason: 'none',
                emailVerified: true,
                image: 'https://example.org/ada.png',
                sessions: [{ token: 'secret' }],
                lastSeen: new Date(),
                createdAt: new Date()
            },
            { _id: 'mongo-2', email: 'bo@example.org' }
        ]);
        const people = await findPeople(operator, 'example', source);
        expect(people).toEqual([
            {
                id: 'person-1',
                name: 'Ada',
                email: 'ada@example.org',
                role: 'user',
                trustedPublisher: true
            },
            {
                id: 'mongo-2',
                name: '',
                email: 'bo@example.org',
                role: 'user',
                trustedPublisher: false
            }
        ]);
        for (const person of people)
            expect(Object.keys(person).sort()).toEqual(
                ['email', 'id', 'name', 'role', 'trustedPublisher'].sort()
            );
        // The query itself reads only those fields.
        expect(Object.keys(calls[0]!.options.projection).sort()).toEqual(
            ['_id', 'email', 'id', 'name', 'role', 'trustedPublisher'].sort()
        );
    });

    test(`it returns at most ${PEOPLE_RESULT_LIMIT} people`, async () => {
        const many = Array.from({ length: PEOPLE_RESULT_LIMIT + 5 }, (_, i) => ({
            _id: 'p' + i,
            email: `p${i}@example.org`
        }));
        const { source, calls } = accounts(many);
        expect(await findPeople(operator, 'example', source)).toHaveLength(PEOPLE_RESULT_LIMIT);
        expect(calls[0]!.options.limit).toBe(PEOPLE_RESULT_LIMIT);
        expect(PEOPLE_RESULT_LIMIT).toBe(20);
        expect(PEOPLE_QUERY_MIN).toBe(2);
    });
});
