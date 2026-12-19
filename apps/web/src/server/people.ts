import { accountRole, type AccountRole } from '@repo/db/permissions';
import type { Document, Filter, FindOptions } from 'mongodb';

/**
 * The operators' person lookup for the trusted-publisher grant (decision 97). People stays
 * administrators only; this finds a person by name or email and says only what the grant needs.
 */
export const PEOPLE_QUERY_MIN = 2;
export const PEOPLE_RESULT_LIMIT = 20;

export type PersonForGrant = {
    id: string;
    name: string;
    email: string;
    role: AccountRole | null;
    trustedPublisher: boolean;
};

/** The accounts collection, or a stand-in with the same `find`. */
export type PeopleSource = {
    find(filter: Filter<Document>, options: FindOptions): { toArray(): Promise<Document[]> };
};

export class PeopleRefused extends Error {}

/** Operators and administrators only: the grant is theirs (decisions 40 and 48). */
export function mayFindPeople(actor: { role?: unknown } | null | undefined) {
    const role = actor?.role;
    return role === 'operator' || role === 'admin';
}

/** One person, field by field: nothing else on the account can reach the operator. */
export function personForGrant(record: Document): PersonForGrant {
    const id =
        typeof record.id === 'string' && record.id.trim() ? record.id.trim() : String(record._id);
    return {
        id,
        name: typeof record.name === 'string' ? record.name : '',
        email: typeof record.email === 'string' ? record.email : '',
        role: accountRole(record.role),
        trustedPublisher: record.trustedPublisher === true
    };
}

export async function findPeople(
    actor: { role?: unknown } | null | undefined,
    query: string,
    people: PeopleSource
): Promise<PersonForGrant[]> {
    if (!mayFindPeople(actor)) throw new PeopleRefused('Forbidden');
    const term = query.trim();
    if (term.length < PEOPLE_QUERY_MIN)
        throw new PeopleRefused(`Type at least ${PEOPLE_QUERY_MIN} characters.`);
    const pattern = new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    const records = await people
        .find(
            { $or: [{ name: pattern }, { email: pattern }] },
            {
                projection: { _id: 1, id: 1, name: 1, email: 1, role: 1, trustedPublisher: 1 },
                sort: { name: 1, email: 1 },
                limit: PEOPLE_RESULT_LIMIT
            }
        )
        .toArray();
    return records.slice(0, PEOPLE_RESULT_LIMIT).map(personForGrant);
}
